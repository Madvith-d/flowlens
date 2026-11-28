"""Overview API integration tests (Upgrade 1, Phase 1).

Covers the `/analyses/{id}/overview` endpoint against a real upload →
analysis run: exact repository statistics, dependency breakdown, resolution
counters, hotspot ordering, cross-module counts, diagnostics, empty
repository handling, not-ready/ownership envelopes.
"""

from tests.conftest import TEST_ORIGIN, build_zip
from tests.integration.test_graph_api import GRAPH_PROJECT_FILES, upload_graph_project

OVERVIEW_HEADERS = {"Origin": TEST_ORIGIN}


def overview_fixture(auth_client):
    analysis = upload_graph_project(auth_client)
    response = auth_client.get(
        f"/api/v1/analyses/{analysis['id']}/overview", headers=OVERVIEW_HEADERS
    )
    assert response.status_code == 200, response.text
    return analysis, response.json()


def test_overview_requires_auth(client):
    response = client.get("/api/v1/analyses/whatever/overview")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AUTH_REQUIRED"


def test_overview_analysis_not_found(auth_client):
    response = auth_client.get(
        "/api/v1/analyses/nonexistent/overview", headers=OVERVIEW_HEADERS
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ANALYSIS_NOT_FOUND"


def test_overview_not_ready(auth_client, session_factory):
    """The overview answers 409 ANALYSIS_NOT_READY while the run is incomplete."""
    analysis, _ = overview_fixture(auth_client)
    from app.models.projects import AnalysisRun

    session = session_factory()
    try:
        run = session.get(AnalysisRun, analysis["id"])
        assert run is not None
        run.state = "running"
        session.flush()
        session.commit()
    finally:
        session.close()
    response = auth_client.get(
        f"/api/v1/analyses/{analysis['id']}/overview", headers=OVERVIEW_HEADERS
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "ANALYSIS_NOT_READY"


def test_overview_ownership_isolated(auth_client):
    """A different user cannot read an analysis they do not own."""
    analysis, _ = overview_fixture(auth_client)
    from tests.conftest import SESSION_COOKIE
    from urllib.parse import parse_qs, urlparse

    response = auth_client.get("/api/v1/auth/github/start")
    state = parse_qs(urlparse(response.headers["location"]).query)["state"][0]
    callback = auth_client.get(
        "/api/v1/auth/github/callback",
        params={"code": "user-two", "state": state},
        headers={"Origin": TEST_ORIGIN},
    )
    assert callback.status_code == 302
    auth_client.cookies.set(
        SESSION_COOKIE, callback.cookies.get(SESSION_COOKIE), domain="testserver"
    )
    response = auth_client.get(
        f"/api/v1/analyses/{analysis['id']}/overview", headers=OVERVIEW_HEADERS
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ANALYSIS_NOT_FOUND"


def test_overview_repository_statistics(auth_client):
    """Exact, verified statistics for the deterministic graph fixture."""
    analysis, payload = overview_fixture(auth_client)
    assert payload["analysis_id"] == analysis["id"]
    assert payload["project"]["name"] == "Graph Sample"
    assert payload["project"]["provider"] == "upload"
    assert payload["project"]["repository"] is None
    assert payload["project"]["commit_sha"] is None
    assert payload["summary"] == {
        "files": 5,
        "modules": 5,
        "classes": 2,
        "functions": 3,
        "methods": 2,
        "dependencies": 7,
    }


def test_overview_dependency_breakdown(auth_client):
    """Counts by kind; CONTAINS never appears (it is structural, never stored)."""
    _analysis, payload = overview_fixture(auth_client)
    breakdown = payload["dependency_breakdown"]
    assert set(breakdown) == {"CALLS", "IMPORTS", "INHERITS", "REFERENCES"}
    assert breakdown == {"CALLS": 4, "IMPORTS": 2, "INHERITS": 1, "REFERENCES": 0}
    assert sum(breakdown.values()) == payload["summary"]["dependencies"]


def test_overview_resolution_counters(auth_client):
    """Exact resolver counters — resolved is authoritative, never edge-derived.

    For this fixture every resolved reference produced exactly one stored
    edge and one call stayed unresolved by design (local-variable receiver).
    """
    analysis, payload = overview_fixture(auth_client)
    resolution = payload["resolution"]
    assert set(resolution) == {"resolved", "unresolved", "ambiguous"}
    assert resolution == {"resolved": 7, "unresolved": 1, "ambiguous": 0}
    # The same counters are exposed on the run's diagnostics summary.
    run = auth_client.get(
        f"/api/v1/analyses/{analysis['id']}", headers=OVERVIEW_HEADERS
    ).json()
    assert run["diagnostics_summary"]["resolved_references"] == resolution["resolved"]
    assert run["diagnostics_summary"]["unresolved_references"] == resolution["unresolved"]
    assert run["diagnostics_summary"]["ambiguous_references"] == resolution["ambiguous"]


def test_overview_hotspots_ordered_and_bounded(auth_client):
    """Hotspots carry real degrees and are ranked deterministically."""
    _analysis, payload = overview_fixture(auth_client)
    hotspots = payload["hotspots"]
    assert 1 <= len(hotspots) <= 10
    degrees = [item["total_degree"] for item in hotspots]
    assert degrees == sorted(degrees, reverse=True)
    for item in hotspots:
        assert set(item) == {
            "node_id",
            "qualified_name",
            "file_path",
            "kind",
            "in_degree",
            "out_degree",
            "total_degree",
        }
        assert item["total_degree"] == item["in_degree"] + item["out_degree"]
        assert item["total_degree"] > 0
    # Verified fixture values: main() calls helper() and Service() (out 2),
    # helper() is called by main() and uses_helper() (in 2).
    by_qname = {item["qualified_name"]: item for item in hotspots}
    assert by_qname["app.main:main"]["out_degree"] == 2
    assert by_qname["app.service:helper"]["in_degree"] == 2


def test_overview_top_modules_cross_module(auth_client):
    """Cross-module counts exclude internal (same-module) relationships."""
    _analysis, payload = overview_fixture(auth_client)
    modules = {item["qualified_name"]: item for item in payload["top_modules"]}
    # All service-internal edges (run→ping, Service→Base) are excluded.
    assert modules["app.service"] == {
        "node_id": modules["app.service"]["node_id"],
        "qualified_name": "app.service",
        "file_path": "app/service.py",
        "incoming": 5,
        "outgoing": 0,
        "total": 5,
    }
    assert modules["app.main"]["outgoing"] == 3
    assert modules["app.extra"]["outgoing"] == 2
    totals = [item["total"] for item in payload["top_modules"]]
    assert totals == sorted(totals, reverse=True)
    assert len(payload["top_modules"]) <= 10


def test_overview_diagnostics(auth_client):
    """Syntax errors and warning counts come from stored diagnostics."""
    _analysis, payload = overview_fixture(auth_client)
    assert payload["diagnostics"]["syntax_errors"] == 0
    assert payload["diagnostics"]["warnings"] >= 1  # the unresolved reference

    # A project with a syntax error reports it.
    files = dict(GRAPH_PROJECT_FILES)
    files["app/broken.py"] = b"def nope(:\n    pass\n"
    body = build_zip(files)
    response = auth_client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("broken.zip", body, "application/zip")},
        data={"name": "Broken Sample"},
        headers=OVERVIEW_HEADERS,
    )
    assert response.status_code == 201
    snapshot_id = response.json()["latest_snapshot"]["id"]
    analysis = auth_client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=OVERVIEW_HEADERS
    )
    overview = auth_client.get(
        f"/api/v1/analyses/{analysis.json()['id']}/overview", headers=OVERVIEW_HEADERS
    )
    assert overview.status_code == 200
    assert overview.json()["diagnostics"]["syntax_errors"] == 1


def test_overview_empty_repository(auth_client):
    """A snapshot with no Python files yields an honest all-zero overview."""
    body = build_zip({"README.md": b"# sample\n"})
    response = auth_client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("empty.zip", body, "application/zip")},
        data={"name": "Empty Sample"},
        headers=OVERVIEW_HEADERS,
    )
    assert response.status_code == 201
    snapshot_id = response.json()["latest_snapshot"]["id"]
    analysis = auth_client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=OVERVIEW_HEADERS
    )
    assert analysis.status_code == 202
    assert analysis.json()["state"] == "completed_with_warnings"
    overview = auth_client.get(
        f"/api/v1/analyses/{analysis.json()['id']}/overview", headers=OVERVIEW_HEADERS
    )
    assert overview.status_code == 200
    payload = overview.json()
    assert payload["summary"] == {
        "files": 0,
        "modules": 0,
        "classes": 0,
        "functions": 0,
        "methods": 0,
        "dependencies": 0,
    }
    assert payload["hotspots"] == []
    assert payload["top_modules"] == []
    assert payload["resolution"] == {"resolved": 0, "unresolved": 0, "ambiguous": 0}
    assert payload["diagnostics"]["warnings"] >= 1  # NO_PYTHON_FILES


def test_overview_module_edges(auth_client):
    """The overview exposes aggregated module→module dependency edges for the
    architecture diagram: per-kind breakdowns, deterministic order, and no
    internal (same-module) pairs."""
    analysis, body = overview_fixture(auth_client)
    edges = body["module_edges"]
    assert edges, "the fixture has cross-module relationships"
    pair = {
        (e["source_qualified_name"], e["target_qualified_name"]): e for e in edges
    }
    main_service = pair[("app.main", "app.service")]
    assert main_service["source_module_id"]
    assert main_service["target_module_id"]
    assert main_service["dependency_count"] >= 2
    assert main_service["kinds"]["IMPORTS"] >= 1
    assert main_service["kinds"]["CALLS"] >= 1
    assert pair[("app.extra", "app.service")]["dependency_count"] >= 1
    # Never a same-module pair.
    assert all(e["source_module_id"] != e["target_module_id"] for e in edges)
    # Deterministic order: descending count, then names.
    keys = [
        (-e["dependency_count"], e["source_qualified_name"], e["target_qualified_name"])
        for e in edges
    ]
    assert keys == sorted(keys)
