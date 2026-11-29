"""Ask FlowLens conversation service: chats, messages, SSE turn orchestration.

A chat is always scoped to (user, project, analysis); every request
re-validates ownership of all three. Answers require a READY index for
the analysis — retrieval must never run against a partially indexed
snapshot. The tool context is built by the API bundle (session-bound) and
handed over as a factory so this service stays wiring-free.
"""

import json
import logging
from collections.abc import Callable

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.rag import AssistantChat, AssistantMessage
from app.models.user import User
from app.repositories.projects import ProjectRepository, SnapshotRepository
from app.repositories.rag import (
    AssistantChatRepository,
    AssistantMessageRepository,
    RepositoryIndexRepository,
)
from app.services.ai.base import ChatMessage
from app.services.ai.chat import ChatService
from app.services.rag.agent import RepositoryAgent
from app.services.rag.exceptions import CHAT_NOT_FOUND, CHAT_NOT_READY
from app.services.rag.tools.dispatcher import ToolContext

logger = logging.getLogger("flowlens.rag.chat")


class AssistantChatService:
    """Per-request conversation service (built by the API bundle)."""

    def __init__(
        self,
        settings: Settings,
        session: Session,
        chat_repo: AssistantChatRepository,
        message_repo: AssistantMessageRepository,
        index_repo: RepositoryIndexRepository,
        project_repo: ProjectRepository,
        snapshot_repo: SnapshotRepository,
        agent: RepositoryAgent,
        chat_provider: ChatService,
        tool_context_factory: Callable[[User, AssistantChat], ToolContext],
    ) -> None:
        self._settings = settings
        self._session = session
        self._chats = chat_repo
        self._messages = message_repo
        self._indexes = index_repo
        self._projects = project_repo
        self._snapshots = snapshot_repo
        self._agent = agent
        self._chat_provider = chat_provider
        self._tool_context_factory = tool_context_factory

    # ------------------------------------------------------------ validation
    def owned_chat(self, user: User, project_id: str, analysis_id: str, chat_id: str) -> AssistantChat:
        chat = self._chats.get_owned(chat_id, user.id)
        if chat is None or chat.project_id != project_id or chat.analysis_id != analysis_id:
            raise CHAT_NOT_FOUND
        return chat

    def _require_ready(self, user: User, project_id: str, analysis_id: str) -> None:
        if self._projects.get_owned(project_id, user.id) is None:
            raise CHAT_NOT_FOUND
        record = self._indexes.get_for_analysis(analysis_id)
        if record is None or record.status != "ready":
            raise CHAT_NOT_READY

    # ---------------------------------------------------------------- chats
    def create_chat(self, user: User, project_id: str, analysis_id: str, *, title: str | None = None) -> AssistantChat:
        self._require_ready(user, project_id, analysis_id)
        return self._chats.create(
            user_id=user.id,
            project_id=project_id,
            analysis_id=analysis_id,
            title=(title or "New conversation")[:255],
        )

    def list_chats(self, user: User, analysis_id: str, *, page: int, per_page: int):
        return self._chats.list_for_user_analysis(user.id, analysis_id, page=page, per_page=per_page)

    def get_chat(self, user: User, chat_id: str) -> tuple[AssistantChat, list[AssistantMessage]]:
        chat = self._chats.get_owned(chat_id, user.id)
        if chat is None:
            raise CHAT_NOT_FOUND
        return chat, self._messages.list_for_chat(chat.id)

    def delete_chat(self, user: User, chat_id: str) -> None:
        chat = self._chats.get_owned(chat_id, user.id)
        if chat is None:
            raise CHAT_NOT_FOUND
        self._chats.delete(chat)

    def ensure_ready(self, user: User, project_id: str, analysis_id: str) -> None:
        """Public readiness check used by the send-message endpoint."""
        self._require_ready(user, project_id, analysis_id)

    def index_status(self, analysis_id: str):
        return self._indexes.get_for_analysis(analysis_id)

    # -------------------------------------------------------------- sending
    def send_message(self, user: User, chat: AssistantChat, content: str):
        """Persist the user message, run one agent turn, stream events.

        Yields SSE-ready event dicts; the assistant message is persisted
        when the ``done`` event is produced. Provider failures surface as
        ``error`` events without exposing internals.
        """
        content = content.strip()
        if not content:
            return
        self._require_ready(user, chat.project_id, chat.analysis_id)
        self._chat_provider.ensure_configured()

        previous = self._messages.list_for_chat(chat.id)
        self._messages.add(AssistantMessage(chat_id=chat.id, role="user", content=content))
        if not previous:
            # Auto-title the conversation from its first user message.
            self._chats.update_title(chat, _title_from(content))
        self._session.commit()

        bound = self._settings.rag_max_conversation_messages
        history_rows = previous[-bound:]
        history = [
            ChatMessage(role="user" if row.role == "user" else "assistant", content=row.content)
            for row in history_rows
        ]

        ctx = self._tool_context_factory(user, chat)
        final_answer: list[str] = []
        citations: list[dict] = []
        tools_meta: list[dict] = []
        try:
            for event in self._agent.answer(ctx, history, content):
                if event["event"] == "token":
                    final_answer.append(event["data"]["text"])
                elif event["event"] == "citations":
                    citations = event["data"].get("citations", [])
                elif event["event"] == "done":
                    tools_meta = event["data"].get("tool_metadata", [])
                yield event
        except Exception:
            logger.exception("assistant turn failed", extra={"context": {"chat_id": chat.id}})
            yield {
                "event": "error",
                "data": {"message": "The assistant could not complete this answer. Please retry."},
            }
            return
        answer_text = "".join(final_answer).strip()
        if answer_text:
            self._messages.add(
                AssistantMessage(
                    chat_id=chat.id,
                    role="assistant",
                    content=answer_text,
                    citations=json.dumps(citations, separators=(",", ":")),
                    tool_metadata=json.dumps(tools_meta, separators=(",", ":")),
                )
            )
            self._session.commit()


def _title_from(content: str) -> str:
    first_line = content.strip().splitlines()[0] if content.strip() else "New conversation"
    return first_line[:80]
