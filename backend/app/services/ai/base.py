"""Provider-agnostic interfaces and message dataclasses.

These types decouple the assistant agent from any concrete provider SDK.
The LangChain-backed implementation lives in ``langchain_client``; tests
and future providers implement these protocols instead.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal, Protocol

MessageRole = Literal["system", "user", "assistant", "tool"]


@dataclass
class ToolCallRequest:
    """A tool invocation requested by the model."""

    id: str
    name: str
    # Raw JSON string as received from the provider; parsing/validation
    # happens in the dispatcher, never trusted blindly.
    arguments_json: str


@dataclass
class ChatMessage:
    """One message in an assistant conversation (provider-neutral)."""

    role: MessageRole
    content: str | None = None
    tool_calls: list[ToolCallRequest] = field(default_factory=list)
    # For role == "tool": the tool call id this result answers.
    tool_call_id: str | None = None
    # For role == "tool": the tool name (required by some providers).
    name: str | None = None


@dataclass
class ToolDefinition:
    """A registered tool the model may call."""

    name: str
    description: str
    # JSON schema (dict) describing the tool's parameters.
    parameters_schema: dict


@dataclass
class ChatResult:
    """A completed (non-streaming) chat completion round."""

    message: ChatMessage
    # Provider-reported usage; kept for future accounting, not billed here.
    prompt_tokens: int = 0
    completion_tokens: int = 0


@dataclass
class ChatStreamEvent:
    """One streaming delta from a chat completion.

    Exactly one of ``token`` (text delta) or ``done`` is set on a content
    stream; ``result`` carries the fully accumulated message when the
    stream finishes.
    """

    token: str | None = None
    result: ChatResult | None = None


class ChatProvider(Protocol):
    """Interface for chat-completion backends."""

    @property
    def configured(self) -> bool: ...
    """True when a provider API key is present."""

    def complete(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> ChatResult: ...

    def stream(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> "ChatStream": ...


class ChatStream(Protocol):
    """Iterable of :class:`ChatStreamEvent` ending with a ``result`` event."""

    def __iter__(self): ...


class EmbeddingProvider(Protocol):
    """Interface for embedding backends."""

    @property
    def configured(self) -> bool: ...
    """True when a provider API key is present."""

    def embed(self, texts: list[str]) -> list[list[float]]: ...
    """Embed a bounded batch; returns vectors aligned with ``texts``."""

    def embed_query(self, text: str) -> list[float]: ...
    """Embed a single query string with the query-side configuration."""


StreamCallback = Callable[[ChatStreamEvent], None]
