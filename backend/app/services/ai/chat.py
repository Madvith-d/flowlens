"""App-facing chat façade: one place mapping provider errors to ApiErrors."""

import logging

from app.core.config import Settings
from app.services.ai.base import ChatMessage, ChatResult, ChatStream, ToolDefinition
from app.services.ai.exceptions import (
    ProviderAuthError,
    ProviderError,
    ProviderResponseError,
    ProviderTransientError,
    provider_not_configured_error,
    provider_unavailable_error,
)
from app.services.ai.mistral_client import MistralClient

logger = logging.getLogger("flowlens.ai.chat")


class ChatService:
    """Bounded chat-completion access for the assistant agent."""

    def __init__(self, client: MistralClient, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    def ensure_configured(self) -> None:
        if not self._client.configured:
            raise provider_not_configured_error()

    def complete(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> ChatResult:
        self.ensure_configured()
        try:
            return self._client.complete(messages, tools, max_tokens=max_tokens)
        except ProviderAuthError:
            raise provider_not_configured_error() from None
        except ProviderTransientError as exc:
            logger.warning("chat completion transient failure", extra={"context": {"error": str(exc)}})
            raise provider_unavailable_error() from None
        except ProviderResponseError as exc:
            logger.warning("chat completion malformed response", extra={"context": {"error": str(exc)}})
            raise provider_unavailable_error() from None
        except ProviderError:
            raise provider_unavailable_error() from None

    def stream(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> ChatStream:
        self.ensure_configured()
        # Errors raised lazily while iterating are handled by the SSE layer.
        return self._client.stream(messages, tools, max_tokens=max_tokens)
