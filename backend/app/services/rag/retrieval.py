"""Hybrid retrieval engine: semantic + keyword + RRF fusion.

Semantic search goes through the vector store with mandatory project and
analysis filters; keyword search is a bounded SQLite-compatible LIKE query
over stored chunk metadata and content. The two rankings are fused with
reciprocal rank fusion — raw embedding similarity is never treated as
guaranteed correctness.
"""

import logging
import re

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.repositories.rag import RepositoryChunkRepository
from app.services.ai.embeddings import EmbeddingService
from app.services.rag.reranking import reciprocal_rank_fusion
from app.services.rag.schemas import EvidenceRecord
from app.services.rag.vector_store.base import VectorStore

logger = logging.getLogger("flowlens.rag.retrieval")

_IDENTIFIER_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def extract_search_terms(query: str, *, max_terms: int = 6) -> list[str]:
    """Extract bounded search terms: identifiers (with snake/camel splits)
    plus remaining words, longest first."""
    raw = _IDENTIFIER_RE.findall(query) or query.split()
    seen: set[str] = set()
    terms: list[str] = []
    for token in raw:
        lowered = token.lower()
        if lowered in {"the", "a", "an", "of", "in", "is", "are", "what", "which", "how", "does", "do", "this", "that", "to", "for", "and", "or", "on", "it"}:
            continue
        if len(lowered) < 2:
            continue
        parts = [lowered]
        # snake_case split
        if "_" in lowered:
            parts.extend(part for part in lowered.split("_") if len(part) >= 3)
        # camelCase split
        camel = re.sub(r"([a-z])([A-Z])", r"\1 \2", token)
        for part in camel.split():
            lowered_part = part.lower()
            if len(lowered_part) >= 3 and lowered_part not in parts:
                parts.append(lowered_part)
        for part in parts:
            if part not in seen:
                seen.add(part)
                terms.append(part)
        if len(terms) >= max_terms:
            break
    return terms


class RetrievalEngine:
    """Analysis-scoped hybrid search over indexed repository chunks."""

    def __init__(
        self,
        settings: Settings,
        session: Session,
        embeddings: EmbeddingService,
        vector_store: VectorStore,
    ) -> None:
        self._settings = settings
        self._chunk_repo = RepositoryChunkRepository(session)
        self._embeddings = embeddings
        self._vector_store = vector_store

    def search(
        self,
        *,
        project_id: str,
        analysis_id: str,
        query: str,
        file_path: str | None = None,
        symbol_type: str | None = None,
        limit: int | None = None,
    ) -> list[EvidenceRecord]:
        limit = limit or self._settings.rag_max_retrieval_results
        records: dict[str, EvidenceRecord] = {}

        # --- semantic ranking (vector store; filters are server-side) ---
        semantic_ranking: list[str] = []
        try:
            vector = self._embeddings.embed_query(query)
            hits = self._vector_store.search(
                vector, project_id=project_id, analysis_id=analysis_id, limit=limit
            )
        except Exception as exc:
            logger.warning(
                "semantic search unavailable",
                extra={"context": {"analysis_id": analysis_id, "error": str(exc)}},
            )
            hits = []
        for hit in hits:
            chunk_id = str(hit.payload.get("chunk_id") or hit.id)
            if chunk_id in records:
                continue
            # Vectors carry metadata only; content is hydrated from the
            # relational chunk rows (the database stays authoritative).
            row = self._chunk_repo.get(chunk_id)
            if row is None or row.analysis_id != analysis_id:
                continue
            records[chunk_id] = self._record_from_row(row, hit.score, "semantic")
            semantic_ranking.append(chunk_id)

        # --- keyword ranking (relational LIKE; bounded) ---
        terms = extract_search_terms(query)
        keyword_rows = self._chunk_repo.keyword_search(
            analysis_id,
            terms=terms,
            file_path=file_path,
            chunk_type=None,
            limit=limit * 2,
        )
        keyword_ranking: list[str] = []
        for row in keyword_rows:
            if row.id in records:
                if "keyword" not in records[row.id].source:
                    records[row.id].source = f"{records[row.id].source}+keyword"
                keyword_ranking.append(row.id)
                continue
            records[row.id] = self._record_from_row(row, 0.0, "keyword")
            keyword_ranking.append(row.id)

        # --- filter and fuse ---
        rankings: dict[str, list[str]] = {}
        if semantic_ranking:
            rankings["semantic"] = semantic_ranking
        if keyword_ranking:
            rankings["keyword"] = keyword_ranking
        if not rankings:
            return []
        fused = reciprocal_rank_fusion(rankings)
        results: list[EvidenceRecord] = []
        for chunk_id, _score in fused:
            record = records[chunk_id]
            if symbol_type and record.symbol_type != symbol_type:
                continue
            if file_path and record.file_path != file_path:
                continue
            results.append(record)
            if len(results) >= limit:
                break
        return results

    # -------------------------------------------------------------- helpers
    def by_chunk_id(self, analysis_id: str, chunk_id: str) -> EvidenceRecord | None:
        row = self._chunk_repo.get(chunk_id)
        if row is None or row.analysis_id != analysis_id:
            return None
        return self._record_from_row(row, 0.0, "keyword")

    def _record_from_row(self, row, score: float, source: str) -> EvidenceRecord:
        return EvidenceRecord(
            chunk_id=row.id,
            file_path=row.file_path,
            start_line=row.start_line,
            end_line=row.end_line,
            content=row.content,
            chunk_type=row.chunk_type,
            symbol_name=row.symbol_name,
            qualified_name=row.qualified_name,
            symbol_id=row.symbol_id,
            symbol_type=row.symbol_type,
            score=float(score),
            source=source,
        )
