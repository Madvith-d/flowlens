"""Unit tests for the Mistral HTTP adapter (request/response handling).

No live provider: httpx MockTransport scripts responses, including error
cases (invalid credentials, rate limit, timeout, malformed payloads).
"""

import json

import httpx
import pytest

from app.core.config import Settings
from app.services.ai.base import ChatMessage, ToolDefinition
from app.services.ai.exceptions import (
    ProviderAuthError,
    ProviderResponseError,
    ProviderTransientError,
)
from app.services.ai.mistral_client import MistralClient


def make_client(handler) -> MistralClient:
    settings = Settings(mistral_api_key="test-key")
    transport = httpx.MockTransport(handler)
    return MistralClient(settings, http_client=httpx.Client(transport=transport))


def test_chat_completion_request_and_parsing():
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("Authorization")
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {"role": "assistant", "content": "Hello!"},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5},
            },
        )

    client = make_client(handler)
    tools = [
        ToolDefinition(
            name="search_code",
            description="Search the indexed repository.",
            parameters_schema={"type": "object", "properties": {"query": {"type": "string"}}},
        )
    ]
    result = client.complete([ChatMessage(role="user", content="hi")], tools)
    assert captured["url"].endswith("/chat/completions")
    assert captured["auth"] == "Bearer test-key"
    assert captured["body"]["model"] == settings_model(client)
    # Wire format for tools: one function entry per ToolDefinition.
    assert captured["body"]["tools"] == [
        {
            "type": "function",
            "function": {
                "name": "search_code",
                "description": "Search the indexed repository.",
                "parameters": {"type": "object", "properties": {"query": {"type": "string"}}},
            },
        }
    ]
    assert result.message.content == "Hello!"
    assert result.prompt_tokens == 10


def settings_model(client) -> str:
    return client._settings.mistral_chat_model  # noqa: SLF001 - test introspection


def test_tool_call_parsing():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "search_code",
                                        "arguments": '{"query": "auth"}',
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
        )

    client = make_client(handler)
    result = client.complete(
        [ChatMessage(role="user", content="find auth")],
        [ToolDefinition(name="search_code", description="search", parameters_schema={"type": "object"})],
    )
    assert result.message.tool_calls and len(result.message.tool_calls) == 1
    call = result.message.tool_calls[0]
    assert call.id == "call_1"
    assert call.name == "search_code"
    assert json.loads(call.arguments_json) == {"query": "auth"}


def test_invalid_credentials_raises_auth_error():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": "unauthorized"}})

    client = make_client(handler)
    with pytest.raises(ProviderAuthError):
        client.complete([ChatMessage(role="user", content="hi")])


def test_rate_limit_is_transient_and_retried():
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return httpx.Response(429, json={"error": {"message": "rate limited"}})

    settings = Settings(mistral_api_key="k", mistral_max_retries=1, mistral_timeout_seconds=1)
    transport = httpx.MockTransport(handler)
    client = MistralClient(settings, http_client=httpx.Client(transport=transport))
    with pytest.raises(ProviderTransientError):
        client.complete([ChatMessage(role="user", content="hi")])
    assert calls["count"] == 2  # initial + 1 retry


def test_non_retryable_client_error_is_not_retried():
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return httpx.Response(400, json={"error": {"message": "bad request"}})

    client = make_client(handler)
    with pytest.raises(ProviderResponseError):
        client.complete([ChatMessage(role="user", content="hi")])
    assert calls["count"] == 1


def test_malformed_response_raises_response_error():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"unexpected": "shape"})

    client = make_client(handler)
    with pytest.raises(ProviderResponseError):
        client.complete([ChatMessage(role="user", content="hi")])


def test_timeout_is_transient():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.TimeoutException("timed out")

    settings = Settings(mistral_api_key="k", mistral_max_retries=0, mistral_timeout_seconds=1)
    transport = httpx.MockTransport(handler)
    client = MistralClient(settings, http_client=httpx.Client(transport=transport))
    with pytest.raises(ProviderTransientError):
        client.complete([ChatMessage(role="user", content="hi")])


def test_stream_iteration_parses_tokens_and_tool_calls():
    """End-to-end iteration of the real SSE parser over an httpx response —
    pins the streaming path the agent relies on (a regression here only
    fails against the live provider, not against chat fakes).
    """
    captured = {}

    def sse_line(payload: dict) -> str:
        return f"data: {json.dumps(payload)}\n\n"

    body = (
        sse_line(
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {"index": 0, "id": "call_1", "function": {"name": "search_code", "arguments": "{\"qu"}}
                            ]
                        }
                    }
                ]
            }
        )
        + sse_line(
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {"index": 0, "function": {"arguments": "ery\":\"auth\"}"}}
                            ]
                        }
                    }
                ]
            }
        )
        + sse_line({"choices": [{"delta": {"content": "Hello"}}]})
        + sse_line({"choices": [{"delta": {"content": " world"}, "finish_reason": "tool_calls"}]})
        + "data: [DONE]\n\n"
    )

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["body"] = json.loads(request.content)
        return httpx.Response(200, content=body.encode("utf-8"), headers={"content-type": "text/event-stream"})

    client = make_client(handler)
    tools = [ToolDefinition(name="search_code", description="search", parameters_schema={"type": "object"})]
    stream = client.stream(
        [ChatMessage(role="user", content="hi")],
        tools,
    )
    tokens = []
    result = None
    for event in stream:
        if event.token:
            tokens.append(event.token)
        if event.result is not None:
            result = event.result

    assert captured["url"].endswith("/chat/completions")
    assert captured["body"]["stream"] is True
    assert captured["body"]["tools"][0]["function"]["name"] == "search_code"
    assert "".join(tokens) == "Hello world"
    assert result is not None
    assert result.message.content == "Hello world"
    assert len(result.message.tool_calls) == 1
    call = result.message.tool_calls[0]
    assert (call.id, call.name, call.arguments_json) == ("call_1", "search_code", '{"query":"auth"}')


def test_embedding_request_and_dimension_from_response():
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "data": [
                    {"embedding": [0.1, 0.2, 0.3]},
                    {"embedding": [0.4, 0.5, 0.6]},
                ]
            },
        )

    client = make_client(handler)
    vectors = client.embed(["a", "b"])
    assert captured["url"].endswith("/embeddings")
    assert captured["body"]["model"] == "codestral-embed"
    assert len(vectors) == 2
    assert len(vectors[0]) == 3  # dimension read from the response, not assumed


def test_embedding_count_mismatch_raises():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": [{"embedding": [0.1]}]})

    client = make_client(handler)
    with pytest.raises(ProviderResponseError):
        client.embed(["a", "b"])
