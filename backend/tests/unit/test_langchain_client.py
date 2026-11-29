"""Unit tests for the LangChain-backed Mistral provider adapter.

Uses real ``langchain_core`` message objects driven by fake chat/embedding
models injected into ``LangChainMistralClient`` — no live provider calls.
"""

import json

import httpx
import pytest
from langchain_core.messages import AIMessage, AIMessageChunk

from app.core.config import Settings
from app.services.ai.base import ChatMessage, ToolDefinition
from app.services.ai.exceptions import ProviderAuthError, ProviderResponseError, ProviderTransientError
from app.services.ai.langchain_client import LangChainMistralClient
from tests.unit.fake_langchain import FakeChatModel, FakeEmbeddingsModel

TOOLS = [
    ToolDefinition(
        name="search_code",
        description="Search the indexed repository.",
        parameters_schema={"type": "object", "properties": {"query": {"type": "string"}}},
    )
]


def make_settings(**overrides) -> Settings:
    base = dict(
        mistral_api_key="test-key",
        mistral_chat_model="mistral-small-latest",
        mistral_embedding_model="codestral-embed",
        mistral_base_url="https://api.mistral.ai/v1",
        mistral_max_retries=2,
        mistral_timeout_seconds=30,
        database_url="sqlite:///:memory:",
    )
    base.update(overrides)
    return Settings(**base)


# ------------------------------------------------------------- construction


def test_default_construction_wires_langchain_models():
    """The production path builds real ChatMistralAI/MistralAIEmbeddings
    with the configured settings (field-name pin; no network calls)."""
    settings = make_settings()
    client = LangChainMistralClient(settings)
    assert client.configured is True
    chat = client._chat()  # noqa: SLF001 - wiring introspection
    assert type(chat).__name__ == "ChatMistralAI"
    assert chat.model == "mistral-small-latest"
    assert chat.max_retries == 2
    assert chat.timeout == 30
    embeddings = client._embeddings()  # noqa: SLF001
    assert type(embeddings).__name__ == "MistralAIEmbeddings"
    assert embeddings.model == "codestral-embed"
    assert client.configured is True


def test_keyless_settings_stay_dormant_without_building_models():
    """Without a key the client must construct (app startup) and simply
    report unconfigured; embeddings access is explicitly refused."""
    client = LangChainMistralClient(make_settings(mistral_api_key=""))
    assert client.configured is False
    assert client._chat_model is None  # noqa: SLF001
    with pytest.raises(ProviderAuthError):
        client._embeddings()  # noqa: SLF001


def test_unconfigured_reports_not_configured():
    client = LangChainMistralClient(make_settings(mistral_api_key=""), chat_model=FakeChatModel(), embeddings_model=FakeEmbeddingsModel())
    assert client.configured is False


# -------------------------------------------------------------------- chat


def test_complete_converts_messages_and_maps_result():
    fake = FakeChatModel(
        reply=AIMessage(
            content="Hello!",
            usage_metadata={"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        )
    )
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    result = client.complete(
        [
            ChatMessage(role="system", content="Be terse."),
            ChatMessage(role="user", content="hi"),
        ]
    )

    # LangChain message types were produced in order.
    roles = [type(m).__name__ for m in fake.invoked_messages]
    assert roles == ["SystemMessage", "HumanMessage"]
    assert result.message.content == "Hello!"
    assert result.message.tool_calls == []
    assert (result.prompt_tokens, result.completion_tokens) == (10, 5)


def test_complete_binds_openai_format_tools_and_parses_tool_calls():
    fake = FakeChatModel(
        reply=AIMessage(
            content="",
            tool_calls=[{"name": "search_code", "args": {"query": "auth"}, "id": "call_1", "type": "tool_call"}],
        )
    )
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    result = client.complete([ChatMessage(role="user", content="find auth")], TOOLS)

    assert fake.bound_tools == [
        {
            "type": "function",
            "function": {
                "name": "search_code",
                "description": "Search the indexed repository.",
                "parameters": {"type": "object", "properties": {"query": {"type": "string"}}},
            },
        }
    ]
    assert len(result.message.tool_calls) == 1
    call = result.message.tool_calls[0]
    assert (call.id, call.name) == ("call_1", "search_code")
    assert json.loads(call.arguments_json) == {"query": "auth"}


def test_assistant_tool_history_round_trips_to_langchain():
    fake = FakeChatModel(reply=AIMessage(content="Done."))
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    client.complete(
        [
            ChatMessage(role="user", content="find auth"),
            ChatMessage(
                role="assistant",
                content=None,
                tool_calls=[_tool_call()],
            ),
            ChatMessage(role="tool", content="results here", tool_call_id="call_1", name="search_code"),
            ChatMessage(role="user", content="thanks"),
        ]
    )

    kinds = [type(m).__name__ for m in fake.invoked_messages]
    assert kinds == ["HumanMessage", "AIMessage", "ToolMessage", "HumanMessage"]
    assistant = fake.invoked_messages[1]
    assert assistant.tool_calls[0]["name"] == "search_code"
    assert assistant.tool_calls[0]["args"] == {"query": "auth"}
    tool = fake.invoked_messages[2]
    assert tool.tool_call_id == "call_1"
    assert tool.content == "results here"


def _tool_call():
    from app.services.ai.base import ToolCallRequest

    return ToolCallRequest(id="call_1", name="search_code", arguments_json='{"query": "auth"}')


def test_stream_yields_tokens_then_merged_result():
    fake = FakeChatModel(
        stream_chunks=[
            AIMessageChunk(content="Hello"),
            AIMessageChunk(content=" world"),
        ]
    )
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    tokens = []
    result = None
    for event in client.stream([ChatMessage(role="user", content="hi")]):
        if event.token:
            tokens.append(event.token)
        if event.result is not None:
            result = event.result

    assert tokens == ["Hello", " world"]
    assert result.message.content == "Hello world"


def test_stream_assembles_fragmented_tool_call_arguments():
    fake = FakeChatModel(
        stream_chunks=[
            AIMessageChunk(
                content="",
                tool_call_chunks=[
                    {"name": "search_code", "args": '{"qu', "id": "call_1", "index": 0, "type": "tool_call_chunk"}
                ],
            ),
            AIMessageChunk(
                content="",
                tool_call_chunks=[
                    {"name": None, "args": 'ery": "auth"}', "id": None, "index": 0, "type": "tool_call_chunk"}
                ],
            ),
            AIMessageChunk(content="Answering now"),
        ]
    )
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    result = None
    for event in client.stream([ChatMessage(role="user", content="hi")], TOOLS):
        if event.result is not None:
            result = event.result

    assert result.message.content == "Answering now"
    assert len(result.message.tool_calls) == 1
    call = result.message.tool_calls[0]
    assert (call.id, call.name) == ("call_1", "search_code")
    assert json.loads(call.arguments_json) == {"query": "auth"}


def test_stream_without_chunks_raises_response_error():
    fake = FakeChatModel(stream_chunks=[])
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    with pytest.raises(ProviderResponseError):
        list(client.stream([ChatMessage(role="user", content="hi")]))


# ------------------------------------------------------------------- errors


def test_authentication_error_maps_to_auth_error():
    from langchain_mistralai.chat_models import MistralAIAuthenticationError

    request = httpx.Request("POST", "https://api.mistral.ai/v1/chat/completions")
    response = httpx.Response(401, request=request)
    fake = FakeChatModel(error=MistralAIAuthenticationError("Error response 401", request=request, response=response))
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    with pytest.raises(ProviderAuthError):
        client.complete([ChatMessage(role="user", content="hi")])


def test_http_status_500_maps_to_transient():
    request = httpx.Request("POST", "https://api.mistral.ai/v1/chat/completions")
    response = httpx.Response(500, request=request)
    fake = FakeChatModel(error=httpx.HTTPStatusError("boom", request=request, response=response))
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    with pytest.raises(ProviderTransientError):
        client.complete([ChatMessage(role="user", content="hi")])


def test_unknown_exception_propagates():
    fake = FakeChatModel(reply=None, error=TypeError("bug in adapter"))
    client = LangChainMistralClient(make_settings(), chat_model=fake, embeddings_model=FakeEmbeddingsModel())

    with pytest.raises(TypeError):
        client.complete([ChatMessage(role="user", content="hi")])


# --------------------------------------------------------------- embeddings


def test_embeddings_delegate_and_map_errors():
    fake_embeddings = FakeEmbeddingsModel(vectors=[[0.1, 0.2], [0.3, 0.4]])
    client = LangChainMistralClient(
        make_settings(), chat_model=FakeChatModel(reply=AIMessage(content="ok")), embeddings_model=fake_embeddings
    )

    assert client.embed(["a", "b"]) == [[0.1, 0.2], [0.3, 0.4]]
    assert client.embed_query("q") == [0.1, 0.2]
    assert client.embed([]) == []
    assert fake_embeddings.documents == [["a", "b"]]
    assert fake_embeddings.queries == ["q"]

    request = httpx.Request("POST", "https://api.mistral.ai/v1/embeddings")
    response = httpx.Response(401, request=request)
    fake_embeddings.error = httpx.HTTPStatusError("401", request=request, response=response)
    with pytest.raises(ProviderAuthError):
        client.embed(["again"])
