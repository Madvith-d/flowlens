"""Repository indexing pipeline: snapshot → chunks → embeddings → Qdrant.

Runs entirely inside a worker thread with its own database sessions; never
holds a long-lived transaction across provider calls. Progress is persisted
per file so interrupted runs resume incrementally and re-indexing the same
analysis is idempotent (deterministic chunk ids overwrite, not duplicate).
"""

import logging
import time
from datetime import datetime, timezone

from sqlalchemy.orm import sessionmaker

from app.core.config import Settings
from app.models.rag import RepositoryChunk, RepositoryIndex
from app.repositories.rag import RepositoryChunkRepository, RepositoryIndexRepository
from app.services.ai.embeddings import EmbeddingService
from app.services.rag.chunking import Chunker
from app.services.rag.repository_reader import RepositoryReader
from app.services.rag.vector_store.base import VectorStore
from app.services.rag.vector_store.models import VectorPoint

logger = logging.getLogger("flowlens.rag.indexing")

_PROGRESS_COMMIT_EVERY = 10  # files between progress commits


class IndexingPipeline:
    """Indexes one analysis snapshot; invoked by the indexing service."""

    def __init__(
        self,
        settings: Settings,
        session_factory: sessionmaker,
        reader: RepositoryReader,
        chunker: Chunker,
        embeddings: EmbeddingService,
        vector_store: VectorStore,
    ) -> None:
        self._settings = settings
        self._session_factory = session_factory
        self._reader = reader
        self._chunker = chunker
        self._embeddings = embeddings
        self._vector_store = vector_store

    def run(
        self,
        *,
        record: RepositoryIndex,
        project_id: str,
        snapshot_id: str,
        analysis_id: str,
        force_rebuild: bool,
    ) -> RepositoryIndex:
        """Execute the pipeline; raises on failure (caller marks failed)."""
        session = self._session_factory()
        index_repo = RepositoryIndexRepository(session)
        chunk_repo = RepositoryChunkRepository(session)
        try:
            record = index_repo.mark(
                record,
                status="running",
                started_at=datetime.now(timezone.utc),
                error_message=None,
            )
            session.commit()

            discovered = self._reader.discover(snapshot_id)
            record = index_repo.mark(record, total_files=len(discovered))
            session.commit()

            if not discovered:
                record = index_repo.mark(
                    record,
                    status="ready",
                    processed_files=0,
                    total_chunks=0,
                    embedded_chunks=0,
                    failed_chunks=0,
                    embedding_model=self._embeddings.model_name,
                    finished_at=datetime.now(timezone.utc),
                )
                session.commit()
                return record

            # Controlled rebuild when the embedding model changed.
            current_model = self._embeddings.model_name
            if force_rebuild or (record.embedding_model and record.embedding_model != current_model):
                self._vector_store.delete_for_analysis(project_id, analysis_id)
                chunk_repo.delete_for_analysis(analysis_id)
                record = index_repo.mark(
                    record,
                    embedding_model=current_model,
                    embedding_dimension=0,
                    processed_files=0,
                    total_chunks=0,
                    embedded_chunks=0,
                    failed_chunks=0,
                )
                session.commit()

            deadline = time.monotonic() + self._settings.rag_index_max_wall_seconds
            seen_chunk_ids: set[str] = set()
            processed = 0
            total_chunks = 0
            embedded = 0
            failed = 0
            collection_ready = False

            for file_info in discovered:
                if time.monotonic() > deadline:
                    raise TimeoutError("Indexing time budget exceeded.")
                try:
                    text = self._reader.read_text(snapshot_id, file_info.rel_path)
                    chunks = self._chunker.chunk_file(analysis_id, file_info.rel_path, text)
                except Exception as exc:
                    logger.warning(
                        "chunking failed for file",
                        extra={"context": {"file_path": file_info.rel_path, "error": str(exc)}},
                    )
                    failed += 1
                    processed += 1
                    continue

                new_chunks = []
                reused_count = 0
                for chunk in chunks:
                    seen_chunk_ids.add(chunk.id)
                    existing = chunk_repo.get(chunk.id)
                    can_reuse = (
                        existing is not None
                        and existing.content_hash == chunk.content_hash
                        and record.embedding_model == current_model
                        and record.embedding_dimension > 0
                    )
                    if can_reuse:
                        reused_count += 1
                        continue
                    new_chunks.append(chunk)
                    chunk_repo.add_many(
                        [
                            RepositoryChunk(
                                id=chunk.id,
                                analysis_id=analysis_id,
                                project_id=project_id,
                                snapshot_id=snapshot_id,
                                file_path=chunk.file_path,
                                symbol_id=chunk.symbol_id,
                                symbol_name=chunk.symbol_name,
                                qualified_name=chunk.qualified_name,
                                symbol_type=chunk.symbol_type,
                                chunk_type=chunk.chunk_type,
                                start_line=chunk.start_line,
                                end_line=chunk.end_line,
                                content=chunk.content,
                                content_hash=chunk.content_hash,
                                vector_point_id=chunk.id,
                            )
                        ]
                    )

                # Embed + upsert this file's new chunks.
                if new_chunks:
                    try:
                        vectors, dimension = self._embeddings.embed_many(
                            [chunk.content for chunk in new_chunks]
                        )
                        if not collection_ready:
                            self._vector_store.ensure_collection(dimension)
                            record = index_repo.mark(
                                record,
                                embedding_model=current_model,
                                embedding_dimension=dimension,
                            )
                            collection_ready = True
                        self._vector_store.upsert(
                            [
                                VectorPoint(
                                    id=chunk.id,
                                    vector=vector,
                                    payload=_payload(
                                        project_id, snapshot_id, analysis_id, chunk
                                    ),
                                )
                                for chunk, vector in zip(new_chunks, vectors, strict=True)
                            ]
                        )
                        embedded += len(new_chunks)
                    except Exception as exc:
                        logger.warning(
                            "embedding batch failed",
                            extra={
                                "context": {
                                    "file_path": file_info.rel_path,
                                    "chunks": len(new_chunks),
                                    "error": str(exc),
                                }
                            },
                        )
                        failed += len(new_chunks)
                embedded += reused_count
                total_chunks += len(chunks)
                processed += 1
                if processed % _PROGRESS_COMMIT_EVERY == 0:
                    record = index_repo.mark(
                        record,
                        processed_files=processed,
                        total_chunks=total_chunks,
                        embedded_chunks=embedded,
                        failed_chunks=failed,
                    )
                    session.commit()

            # Delete stale chunk rows/points not seen in this run.
            stale = _stale_chunk_ids(chunk_repo, analysis_id, seen_chunk_ids)
            if stale:
                try:
                    self._vector_store.delete_points(stale)
                except Exception as exc:
                    logger.warning(
                        "stale point cleanup incomplete",
                        extra={"context": {"analysis_id": analysis_id, "error": str(exc)}},
                    )
                for stale_id in stale:
                    row = chunk_repo.get(stale_id)
                    if row is not None:
                        session.delete(row)
                session.flush()

            # An index with zero embedded chunks is not usable: persist a
            # failed status so users can retry (partial failures stay ready
            # with their failed_chunks count recorded).
            final_error = None
            final_status = "ready"
            if total_chunks and embedded == 0 and failed:
                final_status = "failed"
                final_error = (
                    "Indexing failed: no chunks could be embedded. Check the "
                    "AI provider configuration and retry."
                )
            record = index_repo.mark(
                record,
                status=final_status,
                processed_files=processed,
                total_chunks=total_chunks,
                embedded_chunks=embedded,
                failed_chunks=failed,
                embedding_model=current_model,
                error_message=final_error,
                finished_at=datetime.now(timezone.utc),
            )
            session.commit()
            logger.info(
                "repository index ready",
                extra={
                    "context": {
                        "analysis_id": analysis_id,
                        "files": processed,
                        "chunks": total_chunks,
                        "embedded": embedded,
                        "failed": failed,
                    }
                },
            )
            return record
        finally:
            session.close()


def _stale_chunk_ids(chunk_repo: RepositoryChunkRepository, analysis_id: str, seen: set[str]) -> list[str]:
    rows = chunk_repo.list_for_analysis(analysis_id)
    return [row.id for row in rows if row.id not in seen]


def _payload(project_id: str, snapshot_id: str, analysis_id: str, chunk) -> dict:
    return {
        "chunk_id": chunk.id,
        "project_id": project_id,
        "snapshot_id": snapshot_id,
        "analysis_id": analysis_id,
        "file_path": chunk.file_path,
        "symbol_id": chunk.symbol_id,
        "symbol_name": chunk.symbol_name,
        "qualified_name": chunk.qualified_name,
        "symbol_type": chunk.symbol_type,
        "chunk_type": chunk.chunk_type,
        "start_line": chunk.start_line,
        "end_line": chunk.end_line,
    }
