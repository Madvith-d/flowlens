"""Mistral provider backed by LangChain (``langchain-mistralai``).

ChatMistralAI handles chat completion (tool calling, SSE streaming, and
built-in bounded retries) and MistralAIEmbeddings handles embeddings; this
adapter keeps FlowLens' provider-neutral ``ChatMessage`` /
``ToolDefinition`` / ``ChatResult`` shapes so the agent, retrieval, and
services are unchanged. The API key stays server-side only.

Both LangChain models are injectable so tests run without live calls.
"""

import json
import logging
from collections.abc import Iterator

import httpx

from app.core.config import Settings
from app.services.ai.base import (
    ChatMessage,
    ChatResult,
    ChatStreamEvent,
    ToolCallRequest,
    ToolDefinition,
)

logger = logging.getLogger("flowlens.ai.langchain")


def _map_provider_exception(exc: Exception) -> Exception | None:
    """Translate LangChain/httpx provider exceptions to the shared taxonomy.

    Returns ``None`` for unknown exceptions — those are bugs and propagate.
    """
    from langchain_mistralai.chat_models import (  # noqa: PLC0415
        MistralAIAPIError,
        MistralAIAuthenticationError,
        MistralAIInvalidRequestError,
        MistralAIModelNotFoundError,
        MistralAIPermissionDeniedError,
        MistralAIRateLimitError,
    )
    from app.services.ai.exceptions import (  # noqa: PLC0415
        ProviderAuthError,
        ProviderResponseError,
        ProviderTransientError,
    )

    if isinstance(exc, (MistralAIAuthenticationError, MistralAIPermissionDeniedError)):
        return ProviderAuthError("Provider rejected the configured API key.")
    if isinstance(exc, MistralAIRateLimitError):
        return ProviderTransientError("Provider rate limited the request.")
    if isinstance(exc, MistralAIAPIError):
        return ProviderTransientError("Provider returned a server error.")
    if isinstance(exc, (MistralAIInvalidRequestError, MistralAIModelNotFoundError)):
        return ProviderResponseError(f"Provider rejected the request ({exc.__class__.__name__}).")
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        if status in (401, 403):
            return ProviderAuthError("Provider rejected the configured API key.")
        if status == 429 or status >= 500:
            return ProviderTransientError(f"Provider returned HTTP {status}.")
        return ProviderResponseError(f"Provider returned HTTP {status}.")
    if isinstance(exc, (httpx.TimeoutException, httpx.TransportError)):
        return ProviderTransientError("Provider request failed at the network layer.")
    return None


class LangChainMistralClient:
    """Chat + embeddings provider implementing the Chat/EmbeddingProvider
    protocols on top of LangChain's Mistral integration."""

    def __init__(self, settings: Settings, chat_model=None, embeddings_model=None) -> None:
        self._settings = settings
        # LangChain models are built lazily: MistralAIEmbeddings rejects a
        # missing API key at construction, and the whole feature must stay
        # dormant (not crash app creation) when no key is configured. Every
        # call path checks ``configured`` before touching the models.
        self._chat_model = chat_model
        self._embeddings_model = embeddings_model

    @property
    def configured(self) -> bool:
        return bool(self._settings.mistral_api_key)

    def _chat(self):
        if self._chat_model is None:
            from langchain_mistralai import ChatMistralAI  # noqa: PLC0415

            self._chat_model = ChatMistralAI(
                model=self._settings.mistral_chat_model,
                api_key=self._settings.mistral_api_key or None,
                base_url=self._settings.mistral_base_url,
                max_retries=self._settings.mistral_max_retries,
                timeout=self._settings.mistral_timeout_seconds,
                # Grounded repository answers want determinism.
                temperature=0,
            )
        return self._chat_model

    def _embeddings(self):
        if self._embeddings_model is None:
            if not self._settings.mistral_api_key:
                from app.services.ai.exceptions import ProviderAuthError  # noqa: PLC0415

                raise ProviderAuthError("No Mistral API key configured.")
            from langchain_mistralai import MistralAIEmbeddings  # noqa: PLC0415

            self._embeddings_model = MistralAIEmbeddings(
                model=self._settings.mistral_embedding_model,
                api_key=self._settings.mistral_api_key,
                endpoint=self._settings.mistral_base_url,
                max_retries=self._settings.mistral_max_retries,
                timeout=self._settings.mistral_timeout_seconds,
            )
        return self._embeddings_model

    # ------------------------------------------------------------- messages
    def _lc_messages(self, messages: list[ChatMessage]) -> list:
        from langchain_core.messages import (  # noqa: PLC0415
            AIMessage,
            HumanMessage,
            SystemMessage,
            ToolMessage,
        )

        converted: list = []
        for message in messages:
            if message.role == "system":
                converted.append(SystemMessage(content=message.content or ""))
            elif message.role == "user":
                converted.append(HumanMessage(content=message.content or ""))
            elif message.role == "assistant":
                tool_calls = []
                for call in message.tool_calls:
                    try:
                        args = json.loads(call.arguments_json) if call.arguments_json else {}
                    except json.JSONDecodeError:
                        args = {}
                    if not isinstance(args, dict):
                        args = {}
                    tool_calls.append(
                        {"name": call.name, "args": args, "id": call.id, "type": "tool_call"}
                    )
                converted.append(
                    AIMessage(content=message.content or "", tool_calls=tool_calls)
                )
            elif message.role == "tool":
                converted.append(
                    ToolMessage(
                        content=message.content or "",
                        tool_call_id=message.tool_call_id or "",
                        name=message.name or "tool",
                    )
                )
            else:  # pragma: no cover - roles are constrained upstream
                raise ValueError(f"Unsupported message role: {message.role}")
        return converted

    @staticmethod
    def _tool_payloads(tools: list[ToolDefinition]) -> list[dict]:
        """OpenAI-style tool definitions (LangChain's interchange format)."""
        return [
            {
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.parameters_schema,
                },
            }
            for tool in tools
        ]

    @staticmethod
    def _content_text(content) -> str:
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            return "".join(
                part.get("text", "") if isinstance(part, dict) else str(part) for part in content
            )
        return str(content or "")

    def _result_from(self, ai_message) -> ChatResult:
        tool_calls = [
            ToolCallRequest(
                id=str(call.get("id") or f"call_{index}"),
                name=str(call.get("name") or ""),
                arguments_json=json.dumps(call.get("args") or {}),
            )
            for index, call in enumerate(ai_message.tool_calls or [])
        ]
        usage = getattr(ai_message, "usage_metadata", None) or {}
        return ChatResult(
            message=ChatMessage(
                role="assistant",
                content=self._content_text(ai_message.content) or None,
                tool_calls=tool_calls,
            ),
            prompt_tokens=int(usage.get("input_tokens") or 0),
            completion_tokens=int(usage.get("output_tokens") or 0),
        )

    # ----------------------------------------------------------------- chat
    def complete(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> ChatResult:
        model = self._chat()
        if tools:
            model = model.bind_tools(self._tool_payloads(tools))
        kwargs = {"max_tokens": max_tokens} if max_tokens else {}
        try:
            ai_message = model.invoke(self._lc_messages(messages), **kwargs)
        except Exception as exc:
            mapped = _map_provider_exception(exc)
            if mapped is not None:
                raise mapped from exc
            raise
        return self._result_from(ai_message)

    def stream(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> Iterator[ChatStreamEvent]:
        model = self._chat()
        if tools:
            model = model.bind_tools(self._tool_payloads(tools))
        kwargs = {"max_tokens": max_tokens} if max_tokens else {}
        merged = None
        try:
            for chunk in model.stream(self._lc_messages(messages), **kwargs):
                token = self._content_text(chunk.content)
                if token:
                    yield ChatStreamEvent(token=token)
                merged = chunk if merged is None else merged + chunk
        except Exception as exc:
            mapped = _map_provider_exception(exc)
            if mapped is not None:
                raise mapped from exc
            raise
        if merged is None:
            from app.services.ai.exceptions import ProviderResponseError

            raise ProviderResponseError("Provider stream produced no chunks.")
        yield ChatStreamEvent(result=self._result_from(merged))

    # ----------------------------------------------------------- embeddings
    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        try:
            return [list(vector) for vector in self._embeddings().embed_documents(texts)]
        except Exception as exc:
            mapped = _map_provider_exception(exc)
            if mapped is not None:
                raise mapped from exc
            raise

    def embed_query(self, text: str) -> list[float]:
        try:
            return list(self._embeddings().embed_query(text))
        except Exception as exc:
            mapped = _map_provider_exception(exc)
            if mapped is not None:
                raise mapped from exc
            raise
