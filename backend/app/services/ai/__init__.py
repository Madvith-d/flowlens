"""AI provider adapters for the Ask FlowLens assistant.

Providers are behind narrow interfaces (``ChatProvider``,
``EmbeddingProvider``) so Mistral can be replaced without touching the
agent, retrieval, or indexing code. All provider calls carry the API key
server-side only; it is never logged, persisted, or returned to clients.
"""
