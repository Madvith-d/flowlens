"""Vector-store interface implemented by the Qdrant adapter (and fakes)."""

from typing import Protocol

from app.services.rag.vector_store.models import CollectionInfo, RetrievedPoint, VectorPoint


class VectorStore(Protocol):
    """Minimal surface used by the indexing pipeline and retrieval engine."""

    def ensure_collection(self, dimension: int) -> None:
        """Create/validate the collection for the configured dimension.

        Raises if an existing collection's dimension is incompatible —
        callers turn that into a controlled rebuild requirement instead of
        silently mixing vectors.
        """
        ...

    def collection_info(self) -> CollectionInfo: ...

    def upsert(self, points: list[VectorPoint]) -> None: ...

    def search(
        self,
        vector: list[float],
        *,
        project_id: str,
        analysis_id: str,
        limit: int,
    ) -> list[RetrievedPoint]:
        """Similarity search; filters are always applied server-side here."""
        ...

    def delete_for_analysis(self, project_id: str, analysis_id: str) -> int:
        """Remove every point of one analysis; returns deleted count."""
        ...

    def delete_points(self, point_ids: list[str]) -> None:
        """Remove specific points (stale chunks after a re-index)."""
        ...

    def health(self) -> bool: ...
