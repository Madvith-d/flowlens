"""Repositories for Ask FlowLens records (index, chunks, chats, messages)."""

from sqlalchemy import func, or_, select, update

from app.models.rag import AssistantChat, AssistantMessage, RepositoryChunk, RepositoryIndex
from app.repositories.base import BaseRepository


class RepositoryIndexRepository(BaseRepository):
    """Index status records; one row per analysis (unique constraint)."""

    def get_for_analysis(self, analysis_id: str) -> RepositoryIndex | None:
        return (
            self.session.execute(
                select(RepositoryIndex).where(RepositoryIndex.analysis_id == analysis_id)
            ).scalar_one_or_none()
        )

    def create(
        self,
        *,
        project_id: str,
        snapshot_id: str,
        analysis_id: str,
        status: str = "queued",
        content_hash: str = "",
    ) -> RepositoryIndex:
        record = RepositoryIndex(
            project_id=project_id,
            snapshot_id=snapshot_id,
            analysis_id=analysis_id,
            status=status,
            content_hash=content_hash,
        )
        self.session.add(record)
        self.session.flush()
        return record

    def mark(self, record: RepositoryIndex, **fields: object) -> RepositoryIndex:
        for key, value in fields.items():
            setattr(record, key, value)
        record = self.session.merge(record)
        self.session.flush()
        return record

    def reset_running(self) -> int:
        """Startup recovery: rows stuck in RUNNING/QUEUED belong to a previous
        process; mark them failed so they can be retried."""
        result = self.session.execute(
            update(RepositoryIndex)
            .where(RepositoryIndex.status.in_(["queued", "running"]))
            .values(
                status="failed",
                error_message="Indexing was interrupted (service restart). Retry to continue.",
            )
        )
        self.session.commit()
        return int(result.rowcount or 0)


class RepositoryChunkRepository(BaseRepository):
    """Chunk metadata/content rows; vectors live in Qdrant."""

    def add_many(self, chunks: list[RepositoryChunk]) -> None:
        if not chunks:
            return
        # Idempotent: deterministic ids are merged (upsert semantics).
        for chunk in chunks:
            self.session.merge(chunk)
        self.session.flush()

    def list_for_analysis(self, analysis_id: str) -> list[RepositoryChunk]:
        return list(
            self.session.execute(
                select(RepositoryChunk)
                .where(RepositoryChunk.analysis_id == analysis_id)
                .order_by(RepositoryChunk.file_path, RepositoryChunk.start_line)
            ).scalars()
        )

    def get(self, chunk_id: str) -> RepositoryChunk | None:
        return self.session.get(RepositoryChunk, chunk_id)

    def existing_hashes(self, analysis_id: str, model: str) -> set[str]:
        """Chunk content hashes already indexed with the given model."""
        rows = self.session.execute(
            select(RepositoryChunk.id, RepositoryChunk.content_hash).where(
                RepositoryChunk.analysis_id == analysis_id
            )
        ).all()
        # Chunks do not store the model; callers combine hash + index record
        # (embedding_model) to decide reuse. Kept simple: hashes of this
        # analysis's rows.
        _ = model
        return {row[1] for row in rows}

    def count_for_analysis(self, analysis_id: str) -> int:
        return int(
            self.session.execute(
                select(func.count())
                .select_from(RepositoryChunk)
                .where(RepositoryChunk.analysis_id == analysis_id)
            ).scalar_one()
        )

    def delete_for_analysis(self, analysis_id: str) -> None:
        self.session.query(RepositoryChunk).filter(
            RepositoryChunk.analysis_id == analysis_id
        ).delete(synchronize_session=False)
        self.session.flush()

    def keyword_search(
        self,
        analysis_id: str,
        *,
        terms: list[str],
        file_path: str | None = None,
        chunk_type: str | None = None,
        limit: int,
    ) -> list[RepositoryChunk]:
        """Bounded exact/substring matching over chunk metadata and content.

        SQLite-compatible (LIKE); no full-text-search extension required.
        """
        if not terms:
            return []
        query = select(RepositoryChunk).where(RepositoryChunk.analysis_id == analysis_id)
        if file_path:
            query = query.where(RepositoryChunk.file_path == file_path)
        if chunk_type:
            query = query.where(RepositoryChunk.chunk_type == chunk_type)
        or_clauses = []
        for term in terms:
            pattern = f"%{term}%"
            or_clauses.extend(
                [
                    RepositoryChunk.symbol_name.like(pattern),
                    RepositoryChunk.qualified_name.like(pattern),
                    RepositoryChunk.file_path.like(pattern),
                    RepositoryChunk.content.like(pattern),
                ]
            )
        query = query.where(or_(*or_clauses))
        return list(
            self.session.execute(
                query.order_by(RepositoryChunk.file_path, RepositoryChunk.start_line).limit(limit)
            ).scalars()
        )


class AssistantChatRepository(BaseRepository):
    """Conversations scoped to (user, project, analysis)."""

    def create(self, *, user_id: str, project_id: str, analysis_id: str, title: str) -> AssistantChat:
        chat = AssistantChat(
            user_id=user_id,
            project_id=project_id,
            analysis_id=analysis_id,
            title=title,
        )
        self.session.add(chat)
        self.session.flush()
        return chat

    def get(self, chat_id: str) -> AssistantChat | None:
        return self.session.get(AssistantChat, chat_id)

    def get_owned(self, chat_id: str, user_id: str) -> AssistantChat | None:
        chat = self.get(chat_id)
        if chat is None or chat.user_id != user_id:
            return None
        return chat

    def list_for_user_analysis(
        self, user_id: str, analysis_id: str, *, page: int, per_page: int
    ) -> tuple[list[AssistantChat], int]:
        base = select(AssistantChat).where(
            AssistantChat.user_id == user_id, AssistantChat.analysis_id == analysis_id
        )
        total = int(
            self.session.execute(select(func.count()).select_from(base.subquery())).scalar_one()
        )
        rows = list(
            self.session.execute(
                base.order_by(AssistantChat.updated_at.desc(), AssistantChat.created_at.desc())
                .offset((page - 1) * per_page)
                .limit(per_page)
            ).scalars()
        )
        return rows, total

    def update_title(self, chat: AssistantChat, title: str) -> AssistantChat:
        chat.title = title[:255]
        chat = self.session.merge(chat)
        self.session.flush()
        return chat

    def delete(self, chat: AssistantChat) -> None:
        self.session.delete(chat)
        self.session.flush()


class AssistantMessageRepository(BaseRepository):
    """Messages of one chat, ordered by creation time."""

    def add(self, message: AssistantMessage) -> AssistantMessage:
        self.session.add(message)
        self.session.flush()
        return message

    def list_for_chat(self, chat_id: str, *, limit: int | None = None) -> list[AssistantMessage]:
        query = (
            select(AssistantMessage)
            .where(AssistantMessage.chat_id == chat_id)
            .order_by(AssistantMessage.created_at, AssistantMessage.id)
        )
        if limit:
            query = query.limit(limit)
        return list(self.session.execute(query).scalars())

    def latest(self, chat_id: str, role: str) -> AssistantMessage | None:
        rows = list(
            self.session.execute(
                select(AssistantMessage)
                .where(AssistantMessage.chat_id == chat_id, AssistantMessage.role == role)
                .order_by(AssistantMessage.created_at.desc(), AssistantMessage.id.desc())
                .limit(1)
            ).scalars()
        )
        return rows[0] if rows else None
