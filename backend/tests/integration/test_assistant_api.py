"""Integration tests for the Ask FlowLens API (index, chats, streaming answers).

Runs the real app with faked Mistral + in-memory Qdrant-like store: the
full flow is exercised — ZIP upload, inline analysis, background indexing,
chat creation, SSE-streamed answers with citations, ownership isolation,
retry, and restart recovery — without any live external service.
"""

import json
import time

import pytest
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient

import app.models  # noqa: F401
from app.main import create_app
from app.services.rag.vector_store.qdrant_store import QdrantVectorStore
from tests.conftest import (
    SAMPLE_PROJECT_FILES,
    SESSION_COOKIE,
    TEST_ORIGIN,
    build_zip,
    start_and_get_state,
)

UPLOAD_HEADERS = {"Origin": TEST_ORIGIN}


@pytest.fixture()
def rag_settings(settings, tmp_path):
    settings.mistral_api_key = "test-key"
    # File-backed SQLite: the indexing worker runs on its own thread and
    # must share the database with request sessions (StaticPool in-memory
    # databases cannot be shared safely across threads during teardown).
    settings.database_url = f"sqlite:///{tmp_path / 'rag-test.db'}"
    return settings


@pytest.fixture()
def rag_session_factory(rag_settings, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    import app.models  # noqa: F401
    from app.db.base import Base

    engine = create_engine(
        rag_settings.database_url,
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@pytest.fixture()
def rag_app(rag_settings, rag_session_factory, mock_provider, mock_app_client):
    from tests.rag_fakes import FakeMistralClient

    fake = FakeMistralClient(rag_settings)
    store = QdrantVectorStore(rag_settings, client=QdrantClient(":memory:"))
    app = create_app(
        settings=rag_settings,
        session_factory=rag_session_factory,
        github_provider=mock_provider,
        github_app_client=mock_app_client,
        mistral_client=fake,
        vector_store=store,
    )
    yield app, fake, store
    # Never dispose the engine while an indexing worker may still run.
    app.state.rag_indexing.wait_for_workers(timeout=30)


@pytest.fixture()
def rag_client(rag_app) -> TestClient:
    app, _fake, _store = rag_app
    client = TestClient(app, follow_redirects=False)
    state = start_and_get_state(client)
    response = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "ok-code", "state": state},
        headers={"Origin": TEST_ORIGIN},
    )
    assert response.status_code == 302
    client.cookies.set(SESSION_COOKIE, response.cookies.get(SESSION_COOKIE), domain="testserver")
    return client


@pytest.fixture()
def fake_mistral(rag_app):
    return rag_app[1]


def upload_and_analyze(client):
    response = client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("sample.zip", build_zip(SAMPLE_PROJECT_FILES), "application/zip")},
        data={"name": "Sample"},
        headers=UPLOAD_HEADERS,
    )
    assert response.status_code == 201, response.text
    project = response.json()
    snapshot_id = project["latest_snapshot"]["id"]
    analysis = client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=UPLOAD_HEADERS
    )
    assert analysis.status_code == 202
    return project, analysis.json()


def wait_until_ready(client, project_id, analysis_id, timeout=20.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        status = client.get(
            f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index"
        ).json()
        if status["status"] in ("ready", "failed"):
            return status
        time.sleep(0.1)
    raise AssertionError("indexing did not finish in time")


# --------------------------------------------------------------------- index


def test_analysis_completion_auto_triggers_indexing(rag_client):
    """With a Mistral key configured, a completed analysis enqueues indexing."""
    project, analysis = upload_and_analyze(rag_client)
    status = wait_until_ready(rag_client, project["id"], analysis["id"])
    assert status["status"] == "ready"
    assert status["total_chunks"] >= 1
    assert status["embedded_chunks"] == status["total_chunks"]


def test_no_api_key_leaves_analysis_unindexed(rag_settings, rag_session_factory, mock_provider, mock_app_client):
    """Without a Mistral key the analysis stays fully usable and unindexed."""
    rag_settings.mistral_api_key = ""
    from tests.rag_fakes import FakeMistralClient

    app = create_app(
        settings=rag_settings,
        session_factory=rag_session_factory,
        github_provider=mock_provider,
        github_app_client=mock_app_client,
        mistral_client=FakeMistralClient(rag_settings),
        vector_store=QdrantVectorStore(rag_settings, client=QdrantClient(":memory:")),
    )
    client = TestClient(app, follow_redirects=False)
    state = start_and_get_state(client)
    callback = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "ok-code", "state": state},
        headers={"Origin": TEST_ORIGIN},
    )
    client.cookies.set(SESSION_COOKIE, callback.cookies.get(SESSION_COOKIE), domain="testserver")

    project, analysis = upload_and_analyze(client)
    status = client.get(
        f"/api/v1/projects/{project['id']}/analyses/{analysis['id']}/assistant/index"
    ).json()
    assert status["status"] == "not_indexed"


def test_indexing_requires_authentication(rag_app):
    app, _fake, _store = rag_app
    anon = TestClient(app, follow_redirects=False)
    response = anon.get("/api/v1/projects/p1/analyses/a1/assistant/index")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AUTH_REQUIRED"


def test_full_index_lifecycle_then_chat(rag_client, fake_mistral):
    project, analysis = upload_and_analyze(rag_client)
    project_id = project["id"]
    analysis_id = analysis["id"]

    # Start indexing.
    started = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index",
        headers=UPLOAD_HEADERS,
    )
    assert started.status_code == 202
    status = wait_until_ready(rag_client, project_id, analysis_id)
    assert status["status"] == "ready", status
    assert status["total_files"] >= 1
    assert status["total_chunks"] >= 1
    assert status["embedded_chunks"] == status["total_chunks"]
    assert status["embedding_model"] == "codestral-embed"

    # Re-POST while ready: idempotent, no duplicate job.
    again = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index",
        headers=UPLOAD_HEADERS,
    )
    assert again.status_code == 202
    assert again.json()["status"] == "ready"

    # Create a chat and ask a scripted question.
    chat = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats",
        headers=UPLOAD_HEADERS,
    )
    assert chat.status_code == 201
    chat_id = chat.json()["id"]

    fake_mistral.queue_tool_round("search_code", {"query": "main"})
    fake_mistral.queue_answer("The entry point is `main` in `app/main.py:5-8`.")

    stream = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}/messages",
        json={"content": "What does main do?"},
        headers=UPLOAD_HEADERS,
    )
    assert stream.status_code == 200
    body = stream.text
    assert "event: token" in body
    assert "event: tool_start" in body
    assert "event: tool_result" in body
    assert "event: citations" in body
    assert "event: done" in body

    # Citations reference real indexed files.
    citations_frame = next(
        line for line in body.splitlines() if line.startswith("data:") and "file_path" in line
    )
    citations = json.loads(citations_frame[len("data: ") :])["citations"]
    assert citations, "expected grounded citations"
    assert all("file_path" in citation and "start_line" in citation for citation in citations)

    # The conversation persisted user + assistant messages.
    history = rag_client.get(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}"
    ).json()
    roles = [message["role"] for message in history["messages"]]
    assert roles == ["user", "assistant"]
    assert history["messages"][1]["citations"]

    # The chat shows up in the list with an auto-title from the question.
    chats = rag_client.get(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats"
    ).json()
    assert chats["pagination"]["total"] == 1
    assert chats["items"][0]["title"].startswith("What does main do?")

    # Delete the conversation.
    deleted = rag_client.delete(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}",
        headers=UPLOAD_HEADERS,
    )
    assert deleted.status_code == 204
    chats = rag_client.get(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats"
    ).json()
    assert chats["pagination"]["total"] == 0


def test_message_requires_ready_index(rag_client, rag_settings):
    rag_settings.mistral_api_key = ""  # no auto-trigger: index stays absent
    project, analysis = upload_and_analyze(rag_client)
    project_id, analysis_id = project["id"], analysis["id"]
    chats = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats",
        headers=UPLOAD_HEADERS,
    )
    assert chats.status_code == 409
    assert chats.json()["error"]["code"] == "INDEX_NOT_READY"


def test_cross_user_isolation(rag_app):
    app, _fake, _store = rag_app
    owner = TestClient(app, follow_redirects=False)
    state = start_and_get_state(owner)
    callback = owner.get(
        "/api/v1/auth/github/callback",
        params={"code": "ok-code", "state": state},
        headers={"Origin": TEST_ORIGIN},
    )
    owner.cookies.set(SESSION_COOKIE, callback.cookies.get(SESSION_COOKIE), domain="testserver")

    project, analysis = upload_and_analyze(owner)
    project_id, analysis_id = project["id"], analysis["id"]
    started = owner.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index",
        headers=UPLOAD_HEADERS,
    )
    assert started.status_code == 202
    wait_until_ready(owner, project_id, analysis_id)

    chat = owner.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats",
        headers=UPLOAD_HEADERS,
    ).json()

    # Second user: cannot see the project, analysis, or chat.
    intruder = TestClient(app, follow_redirects=False)
    state2 = start_and_get_state(intruder)
    callback2 = intruder.get(
        "/api/v1/auth/github/callback",
        params={"code": "user-two", "state": state2},
        headers={"Origin": TEST_ORIGIN},
    )
    intruder.cookies.set(SESSION_COOKIE, callback2.cookies.get(SESSION_COOKIE), domain="testserver")

    assert (
        intruder.get(
            f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index"
        ).status_code
        == 404
    )
    assert (
        intruder.get(
            f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats"
        ).status_code
        == 404
    )
    assert (
        intruder.get(
            f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat['id']}"
        ).status_code
        == 404
    )


def test_retry_after_failure(rag_client, fake_mistral):
    project, analysis = upload_and_analyze(rag_client)
    project_id, analysis_id = project["id"], analysis["id"]
    # The analysis-completion hook already indexed this run.
    assert wait_until_ready(rag_client, project_id, analysis_id)["status"] == "ready"

    # A forced re-index with a failing provider persists the failure.
    from app.services.ai.exceptions import ProviderTransientError

    fake_mistral.embed_fail = ProviderTransientError("provider down")
    forced = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index/retry?force=true",
        headers=UPLOAD_HEADERS,
    )
    assert forced.status_code == 202
    deadline = time.monotonic() + 20
    status = None
    while time.monotonic() < deadline:
        status = rag_client.get(
            f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index"
        ).json()
        if status["status"] == "failed":
            break
        time.sleep(0.1)
    assert status["status"] == "failed"
    assert status["error_message"]

    # The analysis remains fully usable despite the failed index.
    symbols = rag_client.get(f"/api/v1/analyses/{analysis_id}/symbols")
    assert symbols.status_code == 200

    # Retry with the provider restored.
    fake_mistral.embed_fail = None
    retried = rag_client.post(
        f"/api/v1/projects/{project_id}/analyses/{analysis_id}/assistant/index/retry",
        headers=UPLOAD_HEADERS,
    )
    assert retried.status_code == 202
    status = wait_until_ready(rag_client, project_id, analysis_id)
    assert status["status"] == "ready"
    assert status["embedded_chunks"] >= 1


def test_restart_recovery_resets_running_rows(rag_client, rag_settings, rag_session_factory):
    rag_settings.mistral_api_key = ""  # no auto-trigger; rows are inserted directly
    project, analysis = upload_and_analyze(rag_client)

    # Simulate a crash: insert a RUNNING row directly.
    from app.models.rag import RepositoryIndex

    session = rag_session_factory()
    session.add(
        RepositoryIndex(
            project_id=project["id"],
            snapshot_id=project["latest_snapshot"]["id"],
            analysis_id=analysis["id"],
            status="running",
        )
    )
    session.commit()
    session.close()

    # A fresh app start (lifespan) recovers the row.
    with rag_client:
        status = rag_client.get(
            f"/api/v1/projects/{project['id']}/analyses/{analysis['id']}/assistant/index"
        )
    assert status.json()["status"] == "failed"
    assert "interrupted" in (status.json()["error_message"] or "")


def test_snapshot_isolation_between_analyses(rag_client, rag_settings, fake_mistral):
    """Two analyses of the same snapshot never share index scope."""
    project, first = upload_and_analyze(rag_client)
    snapshot_id = project["latest_snapshot"]["id"]

    # The first analysis auto-indexes to completion.
    first_status = wait_until_ready(rag_client, project["id"], first["id"])
    assert first_status["status"] == "ready"

    # A second analysis of the same snapshot is created after auto-triggering
    # is disabled: it must have its own, absent index scope.
    rag_settings.mistral_api_key = ""
    second = rag_client.post(f"/api/v1/snapshots/{snapshot_id}/analyses", headers=UPLOAD_HEADERS)
    assert second.status_code == 202

    other = rag_client.get(
        f"/api/v1/projects/{project['id']}/analyses/{second.json()['id']}/assistant/index"
    ).json()
    assert other["status"] == "not_indexed"


_ = json  # used in citations parsing above
