"""Ask FlowLens persistence: repository index, chunks, chats, messages.

Scope rules:

* One ``RepositoryIndex`` row per analysis (unique) tracks the indexing
  state machine; embedding model + dimension recorded on it detect
  incompatible re-indexing attempts.
* ``RepositoryChunk`` rows store searchable chunk metadata/content;
  embedding vectors live in Qdrant, keyed by the chunk id, never in
  relational JSON columns.
* ``AssistantChat`` is scoped to one user + project + analysis; messages
  belong to exactly one chat and cascade with it.

All analysis-scoped rows cascade from ``analysis_runs`` so relational
cleanup follows the existing snapshot/analysis lifecycle.
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin
from app.models.user import new_object_id

INDEX_STATES = ("queued", "running", "ready", "failed", "retry")
# Chunk types mirrored by the vector-store payload (see vector_store/models).
CHUNK_TYPES = (
    "python_symbol",
    "python_symbol_fragment",
    "python_module_header",
    "markdown_section",
    "config_section",
    "text_section",
)
MESSAGE_ROLES = ("user", "assistant")


class RepositoryIndex(Base, TimestampMixin):
    """Indexing status record for one analysis run."""

    __tablename__ = "repository_indexes"
    __table_args__ = (
        UniqueConstraint("analysis_id", name="uq_repository_indexes_analysis"),
        Index("ix_repository_indexes_project", "project_id"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_object_id)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    snapshot_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("source_snapshots.id", ondelete="CASCADE"), nullable=False
    )
    analysis_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("analysis_runs.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="queued")
    embedding_model: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    embedding_dimension: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Hash of the indexed content scope (snapshot content hash + model).
    content_hash: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    total_files: Mapped[int] = mapped_column(nullable=False, default=0)
    processed_files: Mapped[int] = mapped_column(nullable=False, default=0)
    total_chunks: Mapped[int] = mapped_column(nullable=False, default=0)
    embedded_chunks: Mapped[int] = mapped_column(nullable=False, default=0)
    failed_chunks: Mapped[int] = mapped_column(nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RepositoryChunk(Base, TimestampMixin):
    """One searchable source chunk; the vector lives in Qdrant.

    ``id`` is deterministic per analysis (content-derived), making indexing
    idempotent: re-running upserts the same ids instead of duplicating points.
    """

    __tablename__ = "repository_chunks"
    __table_args__ = (
        Index("ix_repository_chunks_analysis_file", "analysis_id", "file_path"),
        Index("ix_repository_chunks_analysis_hash", "analysis_id", "content_hash"),
        Index("ix_repository_chunks_analysis_symbol", "analysis_id", "symbol_name"),
    )

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    analysis_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("analysis_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    project_id: Mapped[str] = mapped_column(String(32), nullable=False)
    snapshot_id: Mapped[str] = mapped_column(String(32), nullable=False)
    file_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    symbol_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    symbol_name: Mapped[str | None] = mapped_column(String(512), nullable=True)
    qualified_name: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    symbol_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    chunk_type: Mapped[str] = mapped_column(String(32), nullable=False)
    start_line: Mapped[int] = mapped_column(Integer, nullable=False)
    end_line: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    # Qdrant point id (== chunk id for the default provider).
    vector_point_id: Mapped[str] = mapped_column(String(64), nullable=False)


class AssistantChat(Base, TimestampMixin):
    """One assistant conversation, scoped to user + project + analysis."""

    __tablename__ = "assistant_chats"
    __table_args__ = (
        Index("ix_assistant_chats_user_analysis", "user_id", "analysis_id"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_object_id)
    user_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    analysis_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("analysis_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="New conversation")
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)


class AssistantMessage(Base, TimestampMixin):
    """One user/assistant message inside a chat.

    ``citations`` and ``tool_metadata`` are JSON-serialized Text columns,
    consistent with the existing models' JSON conventions.
    """

    __tablename__ = "assistant_messages"
    __table_args__ = (
        Index("ix_assistant_messages_chat_order", "chat_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_object_id)
    chat_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("assistant_chats.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # JSON array of citation records (file_path, start_line, end_line, ...).
    citations: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    # JSON array of tool activity records (tool name, status, duration).
    tool_metadata: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
