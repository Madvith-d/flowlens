"""Provider-neutral vector-store payload and result models."""

from dataclasses import dataclass

# Payload chunk types (also stored relationally on RepositoryChunk.chunk_type).
CHUNK_TYPES = (
    "python_symbol",
    "python_symbol_fragment",
    "python_module_header",
    "markdown_section",
    "config_section",
    "text_section",
)


@dataclass
class VectorPoint:
    """One vector-store point: vector + filterable payload."""

    id: str
    vector: list[float]
    payload: dict


@dataclass
class RetrievedPoint:
    """A similarity-search hit with score and payload."""

    id: str
    score: float
    payload: dict


@dataclass
class CollectionInfo:
    """Status of the configured collection."""

    exists: bool
    vector_dimension: int | None
    point_count: int
    healthy: bool
