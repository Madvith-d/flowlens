"""Duck-typed fakes for the LangChain chat/embeddings model surface.

They mimic the parts of ``ChatMistralAI`` / ``MistralAIEmbeddings`` that
``LangChainMistralClient`` touches: ``invoke``/``stream``/``bind_tools``
and ``embed_documents``/``embed_query``. Messages are real
``langchain_core`` objects, so conversion and chunk merging behave like
production.
"""

from collections.abc import Iterator


class FakeChatModel:
    """Records messages/tools and replays a scripted reply or error."""

    def __init__(self, reply=None, stream_chunks=None, error=None) -> None:
        self.reply = reply
        self.stream_chunks = list(stream_chunks or [])
        self.error = error
        self.invoked_messages: list | None = None
        self.bound_tools: list | None = None

    def bind_tools(self, tools) -> "FakeChatModel":
        self.bound_tools = list(tools)
        return self

    def invoke(self, messages, **_kwargs):
        self.invoked_messages = list(messages)
        if self.error is not None:
            raise self.error
        return self.reply

    def stream(self, messages, **_kwargs) -> Iterator:
        self.invoked_messages = list(messages)
        if self.error is not None:
            raise self.error
        return iter(self.stream_chunks)


class FakeEmbeddingsModel:
    """Returns scripted vectors, or raises the configured error."""

    def __init__(self, vectors=None, error=None) -> None:
        self.vectors = vectors or []
        self.error = error
        self.documents: list[list[str]] = []
        self.queries: list[str] = []

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        self.documents.append(list(texts))
        if self.error is not None:
            raise self.error
        return self.vectors

    def embed_query(self, text: str) -> list[float]:
        self.queries.append(text)
        if self.error is not None:
            raise self.error
        return self.vectors[0] if self.vectors else []
