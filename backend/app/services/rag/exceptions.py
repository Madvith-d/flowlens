"""ApiError constants for the Ask FlowLens feature."""

from app.core.errors import ApiError

INDEX_NOT_FOUND = ApiError(
    status_code=404,
    code="INDEX_NOT_FOUND",
    message="Repository index not found.",
)
INDEX_NOT_READY = ApiError(
    status_code=409,
    code="INDEX_NOT_READY",
    message="This analysis has not been indexed yet. Start indexing first.",
)
INDEX_ALREADY_RUNNING = ApiError(
    status_code=409,
    code="INDEX_ALREADY_RUNNING",
    message="Indexing is already in progress for this analysis.",
)
ANALYSIS_NOT_INDEXABLE = ApiError(
    status_code=409,
    code="ANALYSIS_NOT_READY",
    message="Analysis is not complete; index after the analysis finishes.",
)
CHAT_NOT_FOUND = ApiError(
    status_code=404,
    code="CHAT_NOT_FOUND",
    message="Conversation not found.",
)
CHAT_NOT_READY = ApiError(
    status_code=409,
    code="INDEX_NOT_READY",
    message="This conversation requires a completed index for its analysis.",
)
INVALID_ASSISTANT_REQUEST = ApiError(
    status_code=400,
    code="VALIDATION_ERROR",
    message="Invalid assistant request.",
)
