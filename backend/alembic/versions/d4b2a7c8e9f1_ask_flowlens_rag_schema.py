"""ask flowlens: repository index, chunks, chats, messages

Revision ID: d4b2a7c8e9f1
Revises: a9c4d1e2b3f5
Create Date: 2026-12-14 12:00:00.000000

Ask FlowLens (RAG assistant) relational schema: one repository index status
record per analysis (unique), searchable chunk metadata/content (vectors stay
in Qdrant, never here), assistant conversations scoped to user + project +
analysis, and their messages with JSON citation/tool metadata.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "d4b2a7c8e9f1"
down_revision: Union[str, None] = "a9c4d1e2b3f5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "repository_indexes",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("project_id", sa.String(length=32), nullable=False),
        sa.Column("snapshot_id", sa.String(length=32), nullable=False),
        sa.Column("analysis_id", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("embedding_model", sa.String(length=128), nullable=False),
        sa.Column("embedding_dimension", sa.Integer(), nullable=False),
        sa.Column("content_hash", sa.String(length=128), nullable=False),
        sa.Column("total_files", sa.Integer(), nullable=False),
        sa.Column("processed_files", sa.Integer(), nullable=False),
        sa.Column("total_chunks", sa.Integer(), nullable=False),
        sa.Column("embedded_chunks", sa.Integer(), nullable=False),
        sa.Column("failed_chunks", sa.Integer(), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["snapshot_id"], ["source_snapshots.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["analysis_id"], ["analysis_runs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("analysis_id", name="uq_repository_indexes_analysis"),
    )
    op.create_index("ix_repository_indexes_project", "repository_indexes", ["project_id"])

    op.create_table(
        "repository_chunks",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("analysis_id", sa.String(length=32), nullable=False),
        sa.Column("project_id", sa.String(length=32), nullable=False),
        sa.Column("snapshot_id", sa.String(length=32), nullable=False),
        sa.Column("file_path", sa.String(length=1024), nullable=False),
        sa.Column("symbol_id", sa.String(length=40), nullable=True),
        sa.Column("symbol_name", sa.String(length=512), nullable=True),
        sa.Column("qualified_name", sa.String(length=1024), nullable=True),
        sa.Column("symbol_type", sa.String(length=16), nullable=True),
        sa.Column("chunk_type", sa.String(length=32), nullable=False),
        sa.Column("start_line", sa.Integer(), nullable=False),
        sa.Column("end_line", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("content_hash", sa.String(length=64), nullable=False),
        sa.Column("vector_point_id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["analysis_id"], ["analysis_runs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_repository_chunks_analysis_id", "repository_chunks", ["analysis_id"])
    op.create_index(
        "ix_repository_chunks_analysis_file", "repository_chunks", ["analysis_id", "file_path"]
    )
    op.create_index(
        "ix_repository_chunks_analysis_hash", "repository_chunks", ["analysis_id", "content_hash"]
    )
    op.create_index(
        "ix_repository_chunks_analysis_symbol", "repository_chunks", ["analysis_id", "symbol_name"]
    )

    op.create_table(
        "assistant_chats",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("user_id", sa.String(length=32), nullable=False),
        sa.Column("project_id", sa.String(length=32), nullable=False),
        sa.Column("analysis_id", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["analysis_id"], ["analysis_runs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_assistant_chats_user_analysis", "assistant_chats", ["user_id", "analysis_id"]
    )
    op.create_index("ix_assistant_chats_analysis_id", "assistant_chats", ["analysis_id"])

    op.create_table(
        "assistant_messages",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("chat_id", sa.String(length=32), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("citations", sa.Text(), nullable=False),
        sa.Column("tool_metadata", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["chat_id"], ["assistant_chats.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_assistant_messages_chat_order", "assistant_messages", ["chat_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_assistant_messages_chat_order", table_name="assistant_messages")
    op.drop_table("assistant_messages")
    op.drop_index("ix_assistant_chats_analysis_id", table_name="assistant_chats")
    op.drop_index("ix_assistant_chats_user_analysis", table_name="assistant_chats")
    op.drop_table("assistant_chats")
    op.drop_index("ix_repository_chunks_analysis_symbol", table_name="repository_chunks")
    op.drop_index("ix_repository_chunks_analysis_hash", table_name="repository_chunks")
    op.drop_index("ix_repository_chunks_analysis_file", table_name="repository_chunks")
    op.drop_index("ix_repository_chunks_analysis_id", table_name="repository_chunks")
    op.drop_table("repository_chunks")
    op.drop_index("ix_repository_indexes_project", table_name="repository_indexes")
    op.drop_table("repository_indexes")
