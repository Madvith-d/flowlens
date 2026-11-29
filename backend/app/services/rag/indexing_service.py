"""Indexing lifecycle service: state machine, bounded worker, retry, recovery.

States: (absent) → QUEUED → RUNNING → READY | FAILED; FAILED → RETRY →
RUNNING via the retry endpoint. The worker runs on a plain background
thread with its own database sessions — no second job infrastructure —
and duplicate concurrent indexing is prevented by both an in-process
lock and the persisted status. A service restart never leaves an
analysis stuck: ``recover_interrupted`` (wired at startup) resets
QUEUED/RUNNING rows to FAILED so users can retry.
"""

import logging
import threading
import time
from datetime import datetime, timezone

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.models.rag import RepositoryIndex
from app.repositories.rag import RepositoryIndexRepository
from app.services.ai.embeddings import EmbeddingService
from app.services.ingestion.storage import SnapshotStorage
from app.services.rag.chunking import Chunker
from app.services.rag.indexing_pipeline import IndexingPipeline
from app.services.rag.repository_reader import RepositoryReader
from app.services.rag.vector_store.base import VectorStore

logger = logging.getLogger("flowlens.rag.indexing_service")

ACTIVE_STATES = ("queued", "running")


class RagIndexingService:
    """Owns the per-analysis indexing lifecycle for one process."""

    def __init__(
        self,
        settings: Settings,
        session_factory: sessionmaker,
        embeddings: EmbeddingService,
        vector_store: VectorStore,
        storage: SnapshotStorage | None = None,
    ) -> None:
        self._settings = settings
        self._session_factory = session_factory
        self._embeddings = embeddings
        self._vector_store = vector_store
        self._storage = storage or SnapshotStorage(settings)
        self._pipeline = IndexingPipeline(
            settings=settings,
            session_factory=session_factory,
            reader=RepositoryReader(settings, self._storage),
            chunker=Chunker(settings),
            embeddings=embeddings,
            vector_store=vector_store,
        )
        self._lock = threading.Lock()
        self._active: set[str] = set()
        self._threads: list[threading.Thread] = []

    def wait_for_workers(self, timeout: float = 60.0) -> bool:
        """Wait until no indexing worker is running (test/deploy helper)."""
        deadline = time.monotonic() + timeout
        while True:
            with self._lock:
                threads = [thread for thread in self._threads if thread.is_alive()]
            if not threads:
                return True
            if time.monotonic() > deadline:
                return False
            threads[0].join(timeout=max(0.05, deadline - time.monotonic()))

    # ------------------------------------------------------------- status
    def status_for(self, analysis_id: str) -> RepositoryIndex | None:
        session: Session = self._session_factory()
        try:
            record = RepositoryIndexRepository(session).get_for_analysis(analysis_id)
            if record is not None:
                # Detach a plain snapshot of the row for the caller.
                session.expunge(record)
            return record
        finally:
            session.close()

    # --------------------------------------------------------------- start
    def start(
        self,
        *,
        project_id: str,
        snapshot_id: str,
        analysis_id: str,
        force_rebuild: bool = False,
    ) -> tuple[RepositoryIndex, bool]:
        """Start indexing; returns (record, started).

        Idempotent: READY returns the existing record without a new job;
        QUEUED/RUNNING return the record without duplicating work.
        """
        if force_rebuild:
            return self._enqueue(
                project_id, snapshot_id, analysis_id, force_rebuild=True
            )
        session: Session = self._session_factory()
        try:
            repo = RepositoryIndexRepository(session)
            record = repo.get_for_analysis(analysis_id)
            if record is not None and record.status in ACTIVE_STATES:
                session.expunge(record)
                return record, False
            if record is not None and record.status == "ready":
                session.expunge(record)
                return record, False
            if record is None:
                try:
                    record = repo.create(
                        project_id=project_id,
                        snapshot_id=snapshot_id,
                        analysis_id=analysis_id,
                        status="queued",
                    )
                    session.commit()
                except IntegrityError:
                    # A concurrent worker already created the record.
                    session.rollback()
                    record = repo.get_for_analysis(analysis_id)
                    if record is None:
                        raise
            else:
                record = repo.mark(record, status="queued", error_message=None)
            session.expunge(record)
        finally:
            session.close()
        return self._spawn(project_id, snapshot_id, analysis_id, force_rebuild=False), True

    def retry(
        self,
        *,
        project_id: str,
        snapshot_id: str,
        analysis_id: str,
    ) -> tuple[RepositoryIndex, bool]:
        """Retry a failed/interrupted index (or re-index a ready one)."""
        session: Session = self._session_factory()
        try:
            repo = RepositoryIndexRepository(session)
            record = repo.get_for_analysis(analysis_id)
            if record is None:
                return self.start(
                    project_id=project_id,
                    snapshot_id=snapshot_id,
                    analysis_id=analysis_id,
                )
            if record.status in ACTIVE_STATES:
                session.expunge(record)
                return record, False
            session.expunge(record)
        finally:
            session.close()
        return self._enqueue(project_id, snapshot_id, analysis_id, force_rebuild=True)

    def _enqueue(
        self, project_id: str, snapshot_id: str, analysis_id: str, *, force_rebuild: bool
    ) -> tuple[RepositoryIndex, bool]:
        session: Session = self._session_factory()
        try:
            repo = RepositoryIndexRepository(session)
            record = repo.get_for_analysis(analysis_id)
            if record is None:
                try:
                    record = repo.create(
                        project_id=project_id,
                        snapshot_id=snapshot_id,
                        analysis_id=analysis_id,
                        status="queued",
                    )
                    session.commit()
                except IntegrityError:
                    session.rollback()
                    record = repo.get_for_analysis(analysis_id)
                    if record is None:
                        raise
            else:
                record = repo.mark(record, status="queued", error_message=None)
                session.commit()
            session.expunge(record)
        finally:
            session.close()
        return self._spawn(project_id, snapshot_id, analysis_id, force_rebuild), True

    def _spawn(
        self, project_id: str, snapshot_id: str, analysis_id: str, force_rebuild: bool
    ) -> RepositoryIndex:
        with self._lock:
            if analysis_id in self._active:
                return self._queued_record(analysis_id)
            self._active.add(analysis_id)
        thread = threading.Thread(
            target=self._worker,
            args=(project_id, snapshot_id, analysis_id, force_rebuild),
            name=f"flowlens-index-{analysis_id[:12]}",
            daemon=True,
        )
        with self._lock:
            self._threads.append(thread)
        thread.start()
        return self._queued_record(analysis_id)

    def _queued_record(self, analysis_id: str) -> RepositoryIndex:
        session: Session = self._session_factory()
        try:
            repo = RepositoryIndexRepository(session)
            record = repo.get_for_analysis(analysis_id)
            if record is None:
                record = RepositoryIndex(
                    project_id="",
                    snapshot_id="",
                    analysis_id=analysis_id,
                    status="queued",
                )
            else:
                session.expunge(record)
            return record
        finally:
            session.close()

    # -------------------------------------------------------------- worker
    def _worker(self, project_id: str, snapshot_id: str, analysis_id: str, force_rebuild: bool) -> None:
        try:
            self._run_pipeline(project_id, snapshot_id, analysis_id, force_rebuild)
        except Exception as exc:
            logger.exception(
                "indexing worker failed",
                extra={"context": {"analysis_id": analysis_id}},
            )
            self._mark_failed(analysis_id, _safe_error(exc))
        finally:
            with self._lock:
                self._active.discard(analysis_id)

    def _run_pipeline(self, project_id: str, snapshot_id: str, analysis_id: str, force_rebuild: bool) -> None:
        session: Session = self._session_factory()
        try:
            repo = RepositoryIndexRepository(session)
            record = repo.get_for_analysis(analysis_id)
            if record is None:
                try:
                    record = repo.create(
                        project_id=project_id,
                        snapshot_id=snapshot_id,
                        analysis_id=analysis_id,
                        status="queued",
                    )
                    session.commit()
                except IntegrityError:
                    # Another worker/request created the record concurrently.
                    session.rollback()
                    record = repo.get_for_analysis(analysis_id)
                    if record is None:
                        raise
            record = repo.mark(record, status="running", started_at=datetime.now(timezone.utc))
            session.commit()
            session.expunge(record)
        finally:
            session.close()
        self._pipeline.run(
            record=record,
            project_id=project_id,
            snapshot_id=snapshot_id,
            analysis_id=analysis_id,
            force_rebuild=force_rebuild,
        )

    def _mark_failed(self, analysis_id: str, message: str) -> None:
        session: Session = self._session_factory()
        try:
            repo = RepositoryIndexRepository(session)
            record = repo.get_for_analysis(analysis_id)
            if record is not None:
                repo.mark(
                    record,
                    status="failed",
                    error_message=message,
                    finished_at=datetime.now(timezone.utc),
                )
                session.commit()
        except Exception:
            logger.exception("could not persist index failure", extra={"context": {"analysis_id": analysis_id}})
        finally:
            session.close()

    # ------------------------------------------------------- lifecycle hooks
    def recover_interrupted(self) -> int:
        """Startup recovery: reset rows left RUNNING/QUEUED by a restart."""
        session: Session = self._session_factory()
        try:
            return RepositoryIndexRepository(session).reset_running()
        finally:
            session.close()

    def analysis_completion_hook(self):
        """Callable handed to AnalysisService; enqueues indexing on success.

        Only fires when a Mistral API key is configured — an unconfigured
        deployment must not enqueue work that cannot finish, and the
        analysis itself must remain fully usable without the assistant.
        """

        def hook(run, project_id: str, snapshot_id: str) -> None:
            if run.state not in ("completed", "completed_with_warnings"):
                return
            if not self._embeddings.ensure_configured_ok():
                return
            try:
                # Spawn the worker directly: this hook runs inside the
                # analysis request transaction, so no DB write may happen
                # here. The worker creates the index record itself once the
                # request transaction has committed.
                self._spawn(project_id, snapshot_id, run.id, force_rebuild=False)
            except Exception:
                logger.exception(
                    "post-analysis indexing enqueue failed",
                    extra={"context": {"analysis_id": run.id}},
                )

        return hook


def _safe_error(exc: Exception) -> str:
    """User-safe failure message: no stack traces, no secrets."""
    text = str(exc).strip()
    if not text:
        text = exc.__class__.__name__
    return text[:500]
