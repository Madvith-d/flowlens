"""Qdrant-backed vector store (official ``qdrant-client``).

Points carry the deterministic relational ``chunk_id`` as their Qdrant
point ID, so re-indexing an analysis is idempotent: upserts overwrite the
same IDs, never duplicating points. Payload indexes on ``project_id``,
``snapshot_id``, ``analysis_id``, ``file_path`` and ``chunk_type`` make
filtered searches and deletions efficient.
"""

import logging
from uuid import NAMESPACE_URL, UUID, uuid5

from qdrant_client import QdrantClient
from qdrant_client.http import models as qdrant

from app.core.config import Settings
from app.services.rag.vector_store.models import CollectionInfo, RetrievedPoint, VectorPoint

logger = logging.getLogger("flowlens.rag.qdrant")

_FILTERABLE_FIELDS = ("project_id", "snapshot_id", "analysis_id", "file_path", "chunk_type")


class QdrantVectorStore:
    """Thin, typed adapter over the Qdrant HTTP API."""

    def __init__(self, settings: Settings, client: QdrantClient | None = None) -> None:
        self._settings = settings
        self._client = client or QdrantClient(
            url=settings.qdrant_url,
            api_key=settings.qdrant_api_key or None,
            timeout=max(5.0, settings.mistral_timeout_seconds),
            check_compatibility=False,
        )

    # ------------------------------------------------------------ collection
    def _payload_indexes(self) -> list[qdrant.PayloadSchemaType]:
        return [qdrant.PayloadSchemaType.KEYWORD] * len(_FILTERABLE_FIELDS)

    def ensure_collection(self, dimension: int) -> None:
        client = self._client
        name = self._settings.qdrant_collection
        existing = None
        for collection in client.get_collections().collections or []:
            if collection.name == name:
                existing = client.get_collection(name)
                break
        if existing is not None:
            vectors_config = existing.config.params.vectors
            current_dim = 0
            if isinstance(vectors_config, qdrant.VectorParams):
                current_dim = int(vectors_config.size)
            elif isinstance(vectors_config, dict) and vectors_config:
                params = next(iter(vectors_config.values()))
                current_dim = int(params.size)
            if current_dim and current_dim != dimension:
                raise ValueError(
                    f"Qdrant collection '{name}' has dimension {current_dim}, "
                    f"but the embedding model produced {dimension}. Rebuild the "
                    "index (delete the collection) before re-indexing."
                )
            return
        client.create_collection(
            collection_name=name,
            vectors_config=qdrant.VectorParams(size=dimension, distance=qdrant.Distance.COSINE),
        )
        for field, schema in zip(_FILTERABLE_FIELDS, self._payload_indexes(), strict=True):
            try:
                client.create_payload_index(
                    collection_name=name,
                    field_name=field,
                    field_schema=schema,
                )
            except Exception:  # pragma: no cover - idempotent if index exists
                logger.warning("payload index creation skipped for %s", field)

    def collection_info(self) -> CollectionInfo:
        name = self._settings.qdrant_collection
        try:
            for collection in self._client.get_collections().collections or []:
                if collection.name != name:
                    continue
                info = self._client.get_collection(name)
                vectors_config = info.config.params.vectors
                dimension = None
                if isinstance(vectors_config, qdrant.VectorParams):
                    dimension = int(vectors_config.size)
                elif isinstance(vectors_config, dict) and vectors_config:
                    dimension = int(next(iter(vectors_config.values())).size)
                return CollectionInfo(
                    exists=True,
                    vector_dimension=dimension,
                    point_count=int(info.points_count or 0),
                    healthy=info.status == qdrant.CollectionStatus.GREEN,
                )
        except Exception:
            logger.warning("qdrant collection info unavailable", exc_info=True)
        return CollectionInfo(exists=False, vector_dimension=None, point_count=0, healthy=False)

    # ---------------------------------------------------------------- points
    def upsert(self, points: list[VectorPoint]) -> None:
        if not points:
            return
        self._client.upsert(
            collection_name=self._settings.qdrant_collection,
            points=[
                qdrant.PointStruct(
                    id=_point_id(point.id),
                    vector=point.vector,
                    payload=point.payload,
                )
                for point in points
            ],
            wait=True,
        )

    def search(
        self,
        vector: list[float],
        *,
        project_id: str,
        analysis_id: str,
        limit: int,
    ) -> list[RetrievedPoint]:
        # Filters are always constructed here from server-side values.
        result = self._client.query_points(
            collection_name=self._settings.qdrant_collection,
            query=vector,
            query_filter=qdrant.Filter(
                must=[
                    qdrant.FieldCondition(key="project_id", match=qdrant.MatchValue(value=project_id)),
                    qdrant.FieldCondition(key="analysis_id", match=qdrant.MatchValue(value=analysis_id)),
                ]
            ),
            limit=limit,
            with_payload=True,
        )
        hits: list[RetrievedPoint] = []
        for point in result.points:
            payload = dict(point.payload or {})
            payload.setdefault("chunk_id", str(point.id))
            hits.append(RetrievedPoint(id=str(point.id), score=float(point.score), payload=payload))
        return hits

    def delete_for_analysis(self, project_id: str, analysis_id: str) -> int:
        info = self.collection_info()
        if not info.exists:
            return 0
        # Count first (best effort), then delete by filter.
        count = self._client.count(
            collection_name=self._settings.qdrant_collection,
            count_filter=qdrant.Filter(
                must=[
                    qdrant.FieldCondition(key="project_id", match=qdrant.MatchValue(value=project_id)),
                    qdrant.FieldCondition(key="analysis_id", match=qdrant.MatchValue(value=analysis_id)),
                ]
            ),
            exact=True,
        ).count
        self._client.delete(
            collection_name=self._settings.qdrant_collection,
            points_selector=qdrant.FilterSelector(
                filter=qdrant.Filter(
                    must=[
                        qdrant.FieldCondition(
                            key="project_id", match=qdrant.MatchValue(value=project_id)
                        ),
                        qdrant.FieldCondition(
                            key="analysis_id", match=qdrant.MatchValue(value=analysis_id)
                        ),
                    ]
                )
            ),
            wait=True,
        )
        return int(count)

    def delete_points(self, point_ids: list[str]) -> None:
        if not point_ids:
            return
        self._client.delete(
            collection_name=self._settings.qdrant_collection,
            points_selector=qdrant.PointIdsList(
                points=[_point_id(point_id) for point_id in point_ids]
            ),
            wait=True,
        )

    def health(self) -> bool:
        try:
            self._client.get_collections()
            return True
        except Exception:
            return False


def _point_id(chunk_id: str) -> str | UUID:
    """Deterministic UUID derived from the relational chunk id.

    Qdrant requires point ids to be unsigned ints or UUIDs; chunk ids are
    40-char content hashes, so they are mapped to a stable UUIDv5. The
    mapping is deterministic, so re-indexing upserts the same point.
    """
    return uuid5(NAMESPACE_URL, chunk_id)
