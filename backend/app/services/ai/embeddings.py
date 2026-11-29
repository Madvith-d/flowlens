"""App-facing embeddings façade with batching and dimension validation."""

import logging

from app.core.config import Settings
from app.services.ai.exceptions import (
    ProviderAuthError,
    ProviderError,
    ProviderResponseError,
    ProviderTransientError,
    provider_not_configured_error,
    provider_unavailable_error,
)
from app.services.ai.mistral_client import MistralClient

logger = logging.getLogger("flowlens.ai.embeddings")


class EmbeddingService:
    """Bounded embedding generation for indexing and queries.

    Dimensions are always read from the provider response — never assumed —
    so an embedding-model change is detectable by comparing against the
    dimension recorded on the repository index.
    """

    def __init__(self, client: MistralClient, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def model_name(self) -> str:
        return self._settings.mistral_embedding_model

    @property
    def configured(self) -> bool:
        """True when a provider API key is present."""
        return bool(self._settings.mistral_api_key)

    def ensure_configured_ok(self) -> bool:
        """Non-raising configuration check for lifecycle hooks."""
        return self.configured

    def ensure_configured(self) -> None:
        if not self.configured:
            raise provider_not_configured_error()

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        """Embed one bounded batch (callers slice to the configured size)."""
        self.ensure_configured()
        try:
            return self._client.embed(texts)
        except ProviderAuthError:
            raise provider_not_configured_error() from None
        except (ProviderTransientError, ProviderResponseError, ProviderError) as exc:
            logger.warning("embedding failure", extra={"context": {"error": str(exc)}})
            raise provider_unavailable_error() from None

    def embed_query(self, text: str) -> list[float]:
        self.ensure_configured()
        try:
            return self._client.embed_query(text)
        except ProviderAuthError:
            raise provider_not_configured_error() from None
        except (ProviderTransientError, ProviderResponseError, ProviderError) as exc:
            logger.warning("query embedding failure", extra={"context": {"error": str(exc)}})
            raise provider_unavailable_error() from None

    def embed_many(self, texts: list[str]) -> tuple[list[list[float]], int]:
        """Embed arbitrary many texts in configured batches.

        Returns the vectors in input order plus the observed dimension.
        Raises on the first failed batch; callers record which chunks were
        already embedded so retry is incremental.
        """
        batch_size = max(1, self._settings.rag_embedding_batch_size)
        vectors: list[list[float]] = []
        dimension = 0
        for start in range(0, len(texts), batch_size):
            batch = texts[start : start + batch_size]
            batch_vectors = self.embed_batch(batch)
            if batch_vectors:
                seen = len(batch_vectors[0])
                if dimension and seen != dimension:
                    raise ProviderResponseError(
                        f"Inconsistent embedding dimension: {dimension} vs {seen}."
                    )
                dimension = seen
            vectors.extend(batch_vectors)
        return vectors, dimension
