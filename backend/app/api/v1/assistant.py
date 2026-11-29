"""Ask FlowLens routes: index lifecycle, conversations, streaming answers.

Every endpoint authenticates, verifies project ownership, and checks that
the analysis belongs to the project — identifiers are never trusted from
the request alone. The message endpoint streams Server-Sent Events with
the documented event contract (status, tool_start, tool_result, token,
citations, done, error).
"""

import json
import logging

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.api.deps import get_assistant_bundle, get_current_user
from app.schemas.serializers import (
    assistant_chat_view,
    assistant_message_view,
    pagination_view,
    repository_index_view,
)
from app.services.rag.exceptions import ANALYSIS_NOT_INDEXABLE
from app.services.rag.indexing_service import ACTIVE_STATES

logger = logging.getLogger("flowlens.assistant_routes")

router = APIRouter(prefix="/api/v1", tags=["assistant"])

TERMINAL_ANALYSIS_STATES = ("completed", "completed_with_warnings")


class CreateChatRequest(BaseModel):
    title: str | None = Field(None, max_length=255)


class SendMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=8000)


def _validate_scope(bundle, user, project_id: str, analysis_id: str):
    """Ownership + membership: project must be owned and the analysis must
    belong to that project. Raises ApiError envelopes otherwise."""
    from app.core.errors import ApiError

    project = bundle.project_repo.get_owned(project_id, user.id)
    if project is None:
        raise ApiError(status_code=404, code="PROJECT_NOT_FOUND", message="Project not found.")
    run = bundle.analysis_repo.get(analysis_id)
    if run is None:
        raise ApiError(
            status_code=404,
            code="ANALYSIS_NOT_FOUND",
            message="Analysis not found.",
        )
    snapshot = bundle.snapshot_repo.get(run.snapshot_id)
    if snapshot is None or snapshot.project_id != project_id:
        raise ApiError(
            status_code=404,
            code="ANALYSIS_NOT_FOUND",
            message="Analysis not found.",
        )
    return run


# --------------------------------------------------------------- index status
@router.get("/projects/{project_id}/analyses/{analysis_id}/assistant/index")
def get_index_status(
    project_id: str,
    analysis_id: str,
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    _validate_scope(bundle, user, project_id, analysis_id)
    record = bundle.indexing.status_for(analysis_id)
    return repository_index_view(record)


@router.post(
    "/projects/{project_id}/analyses/{analysis_id}/assistant/index",
    status_code=202,
)
def start_indexing(
    project_id: str,
    analysis_id: str,
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    """Start indexing for a completed analysis; idempotent.

    Returns the current status — never duplicates a running job.
    """
    run = _validate_scope(bundle, user, project_id, analysis_id)
    if run.state not in TERMINAL_ANALYSIS_STATES:
        raise ANALYSIS_NOT_INDEXABLE
    record = bundle.indexing.status_for(analysis_id)
    if record is not None and record.status in ACTIVE_STATES:
        return repository_index_view(record)
    if record is not None and record.status == "ready":
        return repository_index_view(record)
    record, _started = bundle.indexing.start(
        project_id=project_id,
        snapshot_id=run.snapshot_id,
        analysis_id=analysis_id,
    )
    return repository_index_view(record)


@router.post(
    "/projects/{project_id}/analyses/{analysis_id}/assistant/index/retry",
    status_code=202,
)
def retry_indexing(
    project_id: str,
    analysis_id: str,
    force: bool = Query(False),
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    """Retry a failed/interrupted index, or force a full re-index."""
    run = _validate_scope(bundle, user, project_id, analysis_id)
    if run.state not in TERMINAL_ANALYSIS_STATES:
        raise ANALYSIS_NOT_INDEXABLE
    if force:
        record, _started = bundle.indexing.start(
            project_id=project_id,
            snapshot_id=run.snapshot_id,
            analysis_id=analysis_id,
            force_rebuild=True,
        )
    else:
        record, _started = bundle.indexing.retry(
            project_id=project_id,
            snapshot_id=run.snapshot_id,
            analysis_id=analysis_id,
        )
    return repository_index_view(record)


# -------------------------------------------------------------------- chats
@router.post(
    "/projects/{project_id}/analyses/{analysis_id}/assistant/chats",
    status_code=201,
)
def create_chat(
    project_id: str,
    analysis_id: str,
    payload: CreateChatRequest | None = None,
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    _validate_scope(bundle, user, project_id, analysis_id)
    title = payload.title if payload is not None else None
    chat = bundle.service.create_chat(user, project_id, analysis_id, title=title)
    return assistant_chat_view(chat)


@router.get("/projects/{project_id}/analyses/{analysis_id}/assistant/chats")
def list_chats(
    project_id: str,
    analysis_id: str,
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=100),
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    _validate_scope(bundle, user, project_id, analysis_id)
    chats, total = bundle.service.list_chats(user, analysis_id, page=page, per_page=per_page)
    return {
        "items": [assistant_chat_view(chat) for chat in chats],
        "pagination": pagination_view(page, per_page, total),
    }


@router.get("/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}")
def get_chat(
    project_id: str,
    analysis_id: str,
    chat_id: str,
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    _validate_scope(bundle, user, project_id, analysis_id)
    chat = bundle.service.owned_chat(user, project_id, analysis_id, chat_id)
    _chat, messages = bundle.service.get_chat(user, chat.id)
    return {
        "chat": assistant_chat_view(chat),
        "messages": [assistant_message_view(message) for message in messages],
    }


@router.delete(
    "/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}",
    status_code=204,
)
def delete_chat(
    project_id: str,
    analysis_id: str,
    chat_id: str,
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    _validate_scope(bundle, user, project_id, analysis_id)
    chat = bundle.service.owned_chat(user, project_id, analysis_id, chat_id)
    bundle.service.delete_chat(user, chat.id)


# ----------------------------------------------------------------- messages
@router.post(
    "/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}/messages"
)
def send_message(
    project_id: str,
    analysis_id: str,
    chat_id: str,
    payload: SendMessageRequest,
    user=Depends(get_current_user),
    bundle=Depends(get_assistant_bundle),
):
    """Stream one assistant answer as Server-Sent Events.

    Event types: ``status``, ``tool_start``, ``tool_result``, ``token``,
    ``citations``, ``done``, ``error``. Errors are safe, structured
    messages — internal details never reach the client.
    """
    _validate_scope(bundle, user, project_id, analysis_id)
    chat = bundle.service.owned_chat(user, project_id, analysis_id, chat_id)

    def event_stream():
        try:
            for event in bundle.service.send_message(user, chat, payload.content):
                data = json.dumps(event.get("data", {}), separators=(",", ":"))
                yield f"event: {event['event']}\ndata: {data}\n\n"
        except Exception:
            logger.exception("assistant stream failed", extra={"context": {"chat_id": chat.id}})
            error = json.dumps(
                {"message": "The assistant stream ended unexpectedly. Please retry."},
                separators=(",", ":"),
            )
            yield f"event: error\ndata: {error}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
