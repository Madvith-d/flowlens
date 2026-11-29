"""Shared fakes for Ask FlowLens tests (no live Mistral/Qdrant required)."""

import hashlib
import json
from collections.abc import Iterator

from app.core.config import Settings
from app.services.ai.base import (
    ChatMessage,
    ChatResult,
    ChatStreamEvent,
    ToolCallRequest,
)

FAKE_DIMENSION = 16


def fake_vector(text: str, dimension: int = FAKE_DIMENSION) -> list[float]:
    """Deterministic pseudo-embedding from the text content."""
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    values: list[float] = []
    for index in range(dimension):
        byte = digest[index % len(digest)]
        values.append((byte / 255.0) * 2.0 - 1.0)
    return values


class FakeMistralClient:
    """Scripted stand-in for MistralClient.

    Chat rounds are queued as either tool-call requests or a final answer;
    embeddings are deterministic content-derived vectors.
    """

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings
        self.chat_rounds: list[dict] = []
        self.chat_calls: list[dict] = []  # captured request payloads
        self.embed_calls: list[list[str]] = []
        self.embed_fail: Exception | None = None
        self.dimension = FAKE_DIMENSION

    @property
    def configured(self) -> bool:
        if self.settings is not None:
            return bool(self.settings.mistral_api_key)
        return True

    # ---------------------------------------------------------------- helpers
    def queue_tool_round(self, tool_name: str, arguments: dict, call_id: str = "call_1") -> None:
        self.chat_rounds.append(
            {"tool_calls": [{"id": call_id, "name": tool_name, "arguments": arguments}]}
        )

    def queue_answer(self, text: str) -> None:
        self.chat_rounds.append({"content": text})

    def queue_raw_tool_round(self, tool_name: str, arguments_json: str) -> None:
        self.chat_rounds.append(
            {"tool_calls": [{"id": "call_x", "name": tool_name, "arguments_json": arguments_json}]}
        )

    def _pop_round(self) -> dict:
        if not self.chat_rounds:
            return {"content": "No scripted response."}
        return self.chat_rounds.pop(0)

    def _result_for(self, round_data: dict) -> ChatResult:
        tool_calls = [
            ToolCallRequest(
                id=call.get("id", f"call_{index}"),
                name=call.get("name", ""),
                arguments_json=call.get("arguments_json")
                or json.dumps(call.get("arguments", {})),
            )
            for index, call in enumerate(round_data.get("tool_calls", []))
        ]
        return ChatResult(
            message=ChatMessage(
                role="assistant",
                content=round_data.get("content"),
                tool_calls=tool_calls,
            )
        )

    # ------------------------------------------------------------------ chat
    def complete(self, messages, tools=None, *, max_tokens=None) -> ChatResult:
        self.chat_calls.append({"messages": messages, "tools": tools})
        return self._result_for(self._pop_round())

    def stream(self, messages, tools=None, *, max_tokens=None):
        self.chat_calls.append({"messages": messages, "tools": tools})
        round_data = self._pop_round()

        class _Stream:
            def __init__(self, data: dict, fake: "FakeMistralClient") -> None:
                self._data = data
                self._fake = fake

            def __iter__(self) -> Iterator[ChatStreamEvent]:
                content = self._data.get("content")
                if content:
                    # Stream in two chunks so token handling is exercised.
                    midpoint = max(1, len(content) // 2)
                    yield ChatStreamEvent(token=content[:midpoint])
                    yield ChatStreamEvent(token=content[midpoint:])
                yield ChatStreamEvent(result=self._fake._result_for(self._data))

        return _Stream(round_data, self)

    # ------------------------------------------------------------ embeddings
    def embed(self, texts: list[str]) -> list[list[float]]:
        if self.embed_fail is not None:
            raise self.embed_fail
        self.embed_calls.append(list(texts))
        return [fake_vector(text, self.dimension) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return self.embed([text])[0]


class FakeQdrantStore:
    """Minimal in-memory VectorStore fake (filtered search + delete)."""

    def __init__(self) -> None:
        self.points: dict[str, dict] = {}
        self.dimension: int | None = None
        self.unavailable = False

    def ensure_collection(self, dimension: int) -> None:
        if self.dimension is not None and self.dimension != dimension:
            raise ValueError(
                f"collection dimension {self.dimension} != embedding dimension {dimension}"
            )
        self.dimension = dimension

    def collection_info(self):
        from app.services.rag.vector_store.models import CollectionInfo

        return CollectionInfo(
            exists=self.dimension is not None,
            vector_dimension=self.dimension,
            point_count=len(self.points),
            healthy=True,
        )

    def upsert(self, points) -> None:
        if self.unavailable:
            raise RuntimeError("vector store unavailable")
        for point in points:
            self.points[point.id] = {"vector": point.vector, "payload": point.payload}

    def search(self, vector, *, project_id: str, analysis_id: str, limit: int):
        from app.services.rag.vector_store.models import RetrievedPoint

        if self.unavailable:
            raise RuntimeError("vector store unavailable")
        hits = []
        for point_id, point in self.points.items():
            payload = point["payload"]
            if payload.get("project_id") != project_id:
                continue
            if payload.get("analysis_id") != analysis_id:
                continue
            # Cosine-ish score from the fake vector.
            other = point["vector"]
            score = sum(a * b for a, b in zip(vector, other, strict=False)) / max(
                1, len(vector)
            )
            hits.append((score, point_id, payload))
        hits.sort(key=lambda item: -item[0])
        return [
            RetrievedPoint(id=point_id, score=score, payload=dict(payload))
            for score, point_id, payload in hits[:limit]
        ]

    def delete_for_analysis(self, project_id: str, analysis_id: str) -> int:
        doomed = [
            point_id
            for point_id, point in self.points.items()
            if point["payload"].get("analysis_id") == analysis_id
            and point["payload"].get("project_id") == project_id
        ]
        for point_id in doomed:
            del self.points[point_id]
        return len(doomed)

    def delete_points(self, point_ids: list[str]) -> None:
        for point_id in point_ids:
            self.points.pop(point_id, None)

    def health(self) -> bool:
        return not self.unavailable
