"""FlowLens backend application factory.

Wiring order: logging → settings/engine → middleware (request IDs, CSRF/origin,
CORS) → exception handlers → routers → app state (providers for DI).
"""

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from app.api.v1.analyses import router as analyses_router
from app.api.v1.assistant import router as assistant_router
from app.api.v1.auth import router as auth_router
from app.api.v1.coverage import router as coverage_router
from app.api.v1.diff import router as diff_router
from app.api.v1.reports import router as reports_router
from app.api.v1.github import router as github_router
from app.api.v1.graph import router as graph_router
from app.api.v1.impact import router as impact_router
from app.api.v1.overview import router as overview_router
from app.api.v1.source import router as source_router
from app.api.v1.projects import router as projects_router
from app.core.csrf import OriginValidationMiddleware
from app.core.errors import register_exception_handlers
from app.core.logging import setup_logging
from app.core.middleware import RequestContextMiddleware
from app.services.github.app_client import HttpxGitHubAppClient
from app.services.github.client import HttpxGitHubOAuthProvider

logger = logging.getLogger("flowlens.main")


def create_app(
    settings=None,
    session_factory: sessionmaker | None = None,
    github_provider=None,
    github_app_client=None,
    mistral_client=None,
    vector_store=None,
) -> FastAPI:
    from app.core.config import Settings, cached_settings

    if settings is None:
        settings = cached_settings()
    if session_factory is None:
        from app.db.session import build_engine, build_session_factory

        engine = build_engine(settings)
        session_factory = build_session_factory(engine)
    else:
        engine = None
    if github_provider is None:
        github_provider = HttpxGitHubOAuthProvider(settings)
    if github_app_client is None:
        github_app_client = HttpxGitHubAppClient(settings)

    setup_logging()

    # Ask FlowLens providers: Mistral (chat + embeddings) and Qdrant are
    # injectable so tests run without live external services. The API key
    # never leaves the backend process.
    from app.services.ai.chat import ChatService
    from app.services.ai.embeddings import EmbeddingService
    from app.services.ai.mistral_client import MistralClient
    from app.services.rag.indexing_service import RagIndexingService

    mistral = mistral_client or MistralClient(settings)
    vector_store = vector_store or _build_vector_store(settings)
    embeddings = EmbeddingService(mistral, settings)
    rag_indexing = RagIndexingService(
        settings=settings,
        session_factory=session_factory,
        embeddings=embeddings,
        vector_store=vector_store,
    )

    from contextlib import asynccontextmanager

    def recover_interrupted_indexing() -> None:
        # Startup recovery: indexing rows left QUEUED/RUNNING by a previous
        # process are marked failed so users can retry them.
        try:
            recovered = rag_indexing.recover_interrupted()
            if recovered:
                logger.info(
                    "reset interrupted repository indexes",
                    extra={"context": {"recovered": recovered}},
                )
        except Exception:
            logger.exception("index recovery failed at startup")

    @asynccontextmanager
    async def _lifespan(_app: FastAPI):
        recover_interrupted_indexing()
        yield

    app = FastAPI(
        title="FlowLens API",
        version="0.1.0",
        description="Code dependency and change impact visualizer — backend API.",
        lifespan=_lifespan,
    )
    app.state.settings = settings
    app.state.session_factory = session_factory
    app.state.github_provider = github_provider
    app.state.github_app_client = github_app_client
    app.state.engine = engine
    app.state.rag_indexing = rag_indexing
    app.state.rag_chat = ChatService(mistral, settings)
    app.state.rag_embeddings = embeddings
    app.state.rag_vector_store = vector_store
    app.state.rag_completion_hook = rag_indexing.analysis_completion_hook()

    def recover_interrupted_indexing() -> None:
        # Startup recovery: indexing rows left QUEUED/RUNNING by a previous
        # process are marked failed so users can retry them.
        try:
            recovered = rag_indexing.recover_interrupted()
            if recovered:
                logger.info(
                    "reset interrupted repository indexes",
                    extra={"context": {"recovered": recovered}},
                )
        except Exception:
            logger.exception("index recovery failed at startup")

    # Middleware order matters: request IDs must wrap everything; origin checks
    # and CORS wrap the router.
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        OriginValidationMiddleware,
        allowed_origins=settings.allowed_origins,
        session_cookie_name=settings.session_cookie_name,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    )

    register_exception_handlers(app)
    app.include_router(auth_router)
    app.include_router(github_router)
    app.include_router(projects_router)
    app.include_router(analyses_router)
    app.include_router(graph_router)
    app.include_router(impact_router)
    app.include_router(diff_router)
    app.include_router(coverage_router)
    app.include_router(reports_router)
    app.include_router(overview_router)
    app.include_router(source_router)
    app.include_router(assistant_router)

    @app.get("/api/v1/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/v1/ready")
    def ready() -> dict[str, str]:
        session = app.state.session_factory()
        try:
            session.execute(text("SELECT 1"))
        except Exception:
            logger.exception("readiness database check failed")
            return {"status": "not-ready"}
        finally:
            session.close()
        return {"status": "ready"}

    return app


def _build_vector_store(settings):
    """Default Qdrant vector store; tests inject a fake instead."""
    from app.services.rag.vector_store.qdrant_store import QdrantVectorStore

    return QdrantVectorStore(settings)


app = create_app()
