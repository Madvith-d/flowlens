"""Provider error taxonomy shared by all AI adapters.

The distinction matters for retry policy: only ``ProviderTransientError``
is retried (bounded, exponential backoff). Authentication/validation
failures are surfaced as-is and never retried.
"""

from app.core.errors import ApiError


class ProviderError(Exception):
    """Base class for AI provider failures; never carries secrets."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class ProviderTransientError(ProviderError):
    """Retryable: 429/5xx/network/timeout — safe to back off and retry."""


class ProviderAuthError(ProviderError):
    """Not retryable: invalid/missing API key or forbidden access."""


class ProviderResponseError(ProviderError):
    """Not retryable: malformed/unexpected provider payload."""


# --- ApiError mappings for HTTP responses -------------------------------------


def provider_not_configured_error() -> ApiError:
    return ApiError(
        status_code=503,
        code="AI_PROVIDER_NOT_CONFIGURED",
        message="The assistant is not configured. Set MISTRAL_API_KEY on the backend.",
    )


def provider_unavailable_error() -> ApiError:
    return ApiError(
        status_code=502,
        code="AI_PROVIDER_UNAVAILABLE",
        message="The AI provider is temporarily unavailable. Please retry.",
    )


def vector_store_unavailable_error() -> ApiError:
    return ApiError(
        status_code=502,
        code="VECTOR_STORE_UNAVAILABLE",
        message="The vector store is temporarily unavailable. Please retry.",
    )
