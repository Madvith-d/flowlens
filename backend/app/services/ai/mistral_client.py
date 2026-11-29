"""Mistral HTTP client (chat completions + embeddings) over httpx.

Implements the provider interfaces from ``base.py`` against the Mistral
API (``POST /chat/completions``, ``POST /embeddings``). Design rules:

* The API key stays in memory and the ``Authorization`` header only —
  never in logs, exceptions, or response payloads.
* Every request has a timeout; only transient failures (429/5xx/network)
  are retried, with bounded exponential backoff.
* Response parsing is defensive: unexpected shapes raise
  ``ProviderResponseError`` instead of leaking into the agent.

Both endpoints are used through this adapter so a different provider can
be swapped in without touching the agent or indexing pipeline.
"""

import json
import logging
import time
from collections.abc import Iterator
from typing import Any

import httpx

from app.core.config import Settings
from app.services.ai.base import (
    ChatMessage,
    ChatResult,
    ChatStreamEvent,
    ToolCallRequest,
    ToolDefinition,
)
from app.services.ai.exceptions import (
    ProviderAuthError,
    ProviderResponseError,
    ProviderTransientError,
)

logger = logging.getLogger("flowlens.ai.mistral")

_RETRYABLE_STATUS = {408, 409, 429, 500, 502, 503, 504}
_BACKOFF_BASE_SECONDS = 0.5


class MistralChatStream:
    """Iterates a Mistral SSE stream into ``ChatStreamEvent``s.

    Closes the response and the owning client (when this stream owns it)
    when the iterator is exhausted or garbage collected.
    """

    def __init__(
        self,
        response: httpx.Response,
        model: str,
        client: httpx.Client | None = None,
        close_client: bool = False,
    ) -> None:
        self._response = response
        self._model = model
        self._client = client
        self._close_client = close_client

    def _close(self) -> None:
        try:
            self._response.close()
        except Exception:  # pragma: no cover - defensive cleanup
            pass
        if self._close_client and self._client is not None:
            try:
                self._client.close()  # owned transport
            except Exception:  # pragma: no cover - defensive cleanup
                pass

    def __iter__(self) -> Iterator[ChatStreamEvent]:
        content_parts: list[str] = []
        tool_calls: dict[int, dict[str, str]] = {}
        finish_reason: str | None = None
        try:
            for line in self._response.iter_lines():
                if not line or not line.startswith("data:"):
                    continue
                payload = line[len("data:") :].strip()
                if payload == "[DONE]":
                    break
                try:
                    chunk = json.loads(payload)
                except json.JSONDecodeError as exc:
                    raise ProviderResponseError("Malformed stream chunk.") from exc
                if not isinstance(chunk, dict):
                    raise ProviderResponseError("Unexpected stream chunk shape.")
                for choice in chunk.get("choices") or []:
                    if not isinstance(choice, dict):
                        continue
                    if choice.get("finish_reason"):
                        finish_reason = choice["finish_reason"]
                    delta = choice.get("delta") or {}
                    if not isinstance(delta, dict):
                        continue
                    token = delta.get("content")
                    if isinstance(token, str) and token:
                        content_parts.append(token)
                        yield ChatStreamEvent(token=token)
                    for call in delta.get("tool_calls") or []:
                        if not isinstance(call, dict):
                            continue
                        index = int(call.get("index") or 0)
                        slot = tool_calls.setdefault(index, {"id": "", "name": "", "args": ""})
                        fragment = call.get("function") or {}
                        if call.get("id"):
                            slot["id"] = str(call["id"])
                        if fragment.get("name"):
                            slot["name"] = str(fragment["name"])
                        if fragment.get("arguments"):
                            slot["args"] += str(fragment["arguments"])
        finally:
            self._close()
        requests = [
            ToolCallRequest(id=slot["id"] or f"call_{i}", name=slot["name"], arguments_json=slot["args"])
            for i, slot in sorted(tool_calls.items())
        ]
        yield ChatStreamEvent(
            result=ChatResult(
                message=ChatMessage(
                    role="assistant",
                    content="".join(content_parts) or None,
                    tool_calls=requests,
                ),
                prompt_tokens=0,
                completion_tokens=0,
            )
        )
        _ = finish_reason  # unused; kept for debugging clarity


class MistralClient:
    """Chat + embeddings provider backed by the Mistral API."""

    def __init__(self, settings: Settings, http_client: httpx.Client | None = None) -> None:
        self._settings = settings
        self._client = http_client

    # ------------------------------------------------------------------ http
    @property
    def configured(self) -> bool:
        return bool(self._settings.mistral_api_key)

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._settings.mistral_api_key}",
            "Content-Type": "application/json",
        }

    def _request(self, payload: dict[str, Any]) -> httpx.Response:
        """POST a JSON payload with bounded retry for transient failures."""
        url = f"{self._settings.mistral_base_url.rstrip('/')}/chat/completions"
        return self._post(url, payload)

    def _post(self, url: str, payload: dict[str, Any]) -> httpx.Response:
        attempts = self._settings.mistral_max_retries + 1
        last_error: Exception | None = None
        for attempt in range(attempts):
            if attempt:
                time.sleep(_BACKOFF_BASE_SECONDS * (2 ** (attempt - 1)))
            client = self._client or httpx.Client(timeout=self._settings.mistral_timeout_seconds)
            owned = self._client is None
            try:
                response = client.post(url, json=payload, headers=self._headers())
                if response.status_code in _RETRYABLE_STATUS:
                    last_error = ProviderTransientError(
                        f"Provider returned HTTP {response.status_code}.",
                        status_code=response.status_code,
                    )
                    continue
                if response.status_code in (401, 403):
                    raise ProviderAuthError("Provider rejected the configured API key.")
                if response.status_code >= 400:
                    raise ProviderResponseError(
                        f"Provider returned HTTP {response.status_code}.",
                        status_code=response.status_code,
                    )
                return response
            except httpx.TimeoutException as exc:
                last_error = ProviderTransientError("Provider request timed out.")
                _ = exc
            except httpx.TransportError as exc:
                last_error = ProviderTransientError("Provider network error.")
                _ = exc
            finally:
                if owned:
                    client.close()
        raise last_error if last_error else ProviderTransientError("Provider request failed.")

    # ----------------------------------------------------------------- chat
    def complete(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> ChatResult:
        payload: dict[str, Any] = {
            "model": self._settings.mistral_chat_model,
            "messages": [_message_payload(message) for message in messages],
        }
        if tools:
            payload["tools"] = [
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
        if max_tokens:
            payload["max_tokens"] = max_tokens
        response = self._request(payload)
        try:
            body = response.json()
        except ValueError as exc:
            raise ProviderResponseError("Malformed provider response body.") from exc
        return _parse_chat_response(body)

    def stream(
        self,
        messages: list[ChatMessage],
        tools: list[ToolDefinition] | None = None,
        *,
        max_tokens: int | None = None,
    ) -> MistralChatStream:
        payload: dict[str, Any] = {
            "model": self._settings.mistral_chat_model,
            "messages": [_message_payload(message) for message in messages],
            "stream": True,
        }
        if tools:
            payload["tools"] = [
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
        if max_tokens:
            payload["max_tokens"] = max_tokens
        url = f"{self._settings.mistral_base_url.rstrip('/')}/chat/completions"
        owned = self._client is None
        client = self._client or httpx.Client(timeout=self._settings.mistral_timeout_seconds)
        # Streamed responses cannot be retried after the first byte, so a
        # transient failure before headers arrives raises; mid-stream errors
        # surface as ProviderResponseError via the iterator.
        try:
            response = self._post_stream(url, payload, client)
        except Exception:
            if owned:
                client.close()
            raise
        return MistralChatStream(
            response,
            self._settings.mistral_chat_model,
            client=client,
            close_client=owned,
        )

    def _post_stream(self, url: str, payload: dict[str, Any], client: httpx.Client) -> httpx.Response:
        attempts = self._settings.mistral_max_retries + 1
        last_error: Exception | None = None
        for attempt in range(attempts):
            if attempt:
                time.sleep(_BACKOFF_BASE_SECONDS * (2 ** (attempt - 1)))
            try:
                response = client.send(
                    client.build_request("POST", url, json=payload, headers=self._headers()),
                    stream=True,
                )
                if response.status_code in _RETRYABLE_STATUS:
                    response.close()
                    last_error = ProviderTransientError(
                        f"Provider returned HTTP {response.status_code}.",
                        status_code=response.status_code,
                    )
                    continue
                if response.status_code in (401, 403):
                    response.close()
                    raise ProviderAuthError("Provider rejected the configured API key.")
                if response.status_code >= 400:
                    response.close()
                    raise ProviderResponseError(
                        f"Provider returned HTTP {response.status_code}.",
                        status_code=response.status_code,
                    )
                return response
            except httpx.TimeoutException:
                last_error = ProviderTransientError("Provider request timed out.")
            except httpx.TransportError:
                last_error = ProviderTransientError("Provider network error.")
        raise last_error if last_error else ProviderTransientError("Provider request failed.")

    # ----------------------------------------------------------- embeddings
    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        url = f"{self._settings.mistral_base_url.rstrip('/')}/embeddings"
        payload = {
            "model": self._settings.mistral_embedding_model,
            "input": texts,
        }
        attempts = self._settings.mistral_max_retries + 1
        last_error: Exception | None = None
        for attempt in range(attempts):
            if attempt:
                time.sleep(_BACKOFF_BASE_SECONDS * (2 ** (attempt - 1)))
            client = self._client or httpx.Client(timeout=self._settings.mistral_timeout_seconds)
            owned = self._client is None
            try:
                response = client.post(url, json=payload, headers=self._headers())
                if response.status_code in _RETRYABLE_STATUS:
                    last_error = ProviderTransientError(
                        f"Provider returned HTTP {response.status_code}.",
                        status_code=response.status_code,
                    )
                    continue
                if response.status_code in (401, 403):
                    raise ProviderAuthError("Provider rejected the configured API key.")
                if response.status_code >= 400:
                    raise ProviderResponseError(
                        f"Provider returned HTTP {response.status_code}.",
                        status_code=response.status_code,
                    )
                body = response.json()
                return _parse_embedding_response(body, len(texts))
            except httpx.TimeoutException:
                last_error = ProviderTransientError("Provider request timed out.")
            except httpx.TransportError:
                last_error = ProviderTransientError("Provider network error.")
            finally:
                if owned:
                    client.close()
        raise last_error if last_error else ProviderTransientError("Provider request failed.")

    def embed_query(self, text: str) -> list[float]:
        return self.embed([text])[0]


# ------------------------------------------------------------------ parsing


def _message_payload(message: ChatMessage) -> dict[str, Any]:
    if message.role == "tool":
        return {
            "role": "tool",
            "content": message.content or "",
            "tool_call_id": message.tool_call_id or "",
            "name": message.name or "",
        }
    payload: dict[str, Any] = {"role": message.role, "content": message.content or ""}
    if message.role == "assistant" and message.tool_calls:
        payload["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {"name": call.name, "arguments": call.arguments_json},
            }
            for call in message.tool_calls
        ]
    return payload


def _parse_chat_response(body: Any) -> ChatResult:
    if not isinstance(body, dict):
        raise ProviderResponseError("Unexpected provider response shape.")
    choices = body.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise ProviderResponseError("Provider response missing choices.")
    message = choices[0].get("message")
    if not isinstance(message, dict):
        raise ProviderResponseError("Provider response missing message.")
    tool_calls: list[ToolCallRequest] = []
    for call in message.get("tool_calls") or []:
        if not isinstance(call, dict):
            continue
        function = call.get("function") or {}
        if not isinstance(function, dict):
            continue
        tool_calls.append(
            ToolCallRequest(
                id=str(call.get("id") or ""),
                name=str(function.get("name") or ""),
                arguments_json=str(function.get("arguments") or "{}"),
            )
        )
    usage = body.get("usage") or {}
    return ChatResult(
        message=ChatMessage(
            role="assistant",
            content=message.get("content") if isinstance(message.get("content"), str) else None,
            tool_calls=tool_calls,
        ),
        prompt_tokens=int(usage.get("prompt_tokens", 0) or 0),
        completion_tokens=int(usage.get("completion_tokens", 0) or 0),
    )


def _parse_embedding_response(body: Any, expected: int) -> list[list[float]]:
    if not isinstance(body, dict):
        raise ProviderResponseError("Unexpected provider response shape.")
    data = body.get("data")
    if not isinstance(data, list):
        raise ProviderResponseError("Provider embedding response missing data.")
    vectors: list[list[float]] = []
    for item in data:
        if not isinstance(item, dict) or not isinstance(item.get("embedding"), list):
            raise ProviderResponseError("Provider embedding response malformed.")
        vectors.append([float(value) for value in item["embedding"]])
    if len(vectors) != expected:
        raise ProviderResponseError(
            "Provider embedding count mismatch: expected "
            f"{expected}, received {len(vectors)}."
        )
    return vectors
