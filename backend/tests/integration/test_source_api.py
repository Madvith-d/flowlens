"""Source preview API tests (Upgrade 1, Phase 5).

Covers the bounded, ownership-protected source evidence endpoint: valid
requests, membership/path-traversal/absolute-path rejection, missing files,
invalid and maximum ranges, unauthorized access, and incomplete analyses.
"""

from tests.conftest import TEST_ORIGIN, build_zip
from tests.integration.test_graph_api import upload_graph_project

SOURCE_HEADERS = {"Origin": TEST_ORIGIN}

# Small deterministic project with known line numbers.
SOURCE_PROJECT_FILES: dict[str, bytes] = {
    "__init__.py": b"",
    "app/__init__.py": b"",
    "app/checkout.py": (
        b"def validate_cart(cart):\n"       # 1
        b"    return bool(cart)\n"           # 2
        b"\n"                                 # 3
        b"def checkout(cart):\n"             # 4
        b"    validate_cart(cart)\n"         # 5
        b"    total = calculate_total(cart)\n"  # 6
        b"    return total\n"                # 7
    ),
    "README.md": b"# sample\n",
}


def upload_source_project(client):
    body = build_zip(SOURCE_PROJECT_FILES)
    response = client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("source-sample.zip", body, "application/zip")},
        data={"name": "Source Sample"},
        headers=SOURCE_HEADERS,
    )
    assert response.status_code == 201, response.text
    snapshot_id = response.json()["latest_snapshot"]["id"]
    analysis = client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=SOURCE_HEADERS
    )
    assert analysis.status_code == 202, analysis.text
    return analysis.json()


def source(client, analysis_id, **params):
    return client.get(
        f"/api/v1/analyses/{analysis_id}/source",
        params=params,
        headers=SOURCE_HEADERS,
    )


def test_source_requires_auth(client):
    response = client.get(
        "/api/v1/analyses/whatever/source", params={"file_path": "app/x.py"}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AUTH_REQUIRED"


def test_source_valid_request_with_highlight(auth_client):
    analysis = upload_source_project(auth_client)
    response = source(
        auth_client,
        analysis["id"],
        file_path="app/checkout.py",
        start_line=4,
        end_line=7,
        highlight_line=6,
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["analysis_id"] == analysis["id"]
    assert payload["file_path"] == "app/checkout.py"
    assert payload["start_line"] == 4
    assert payload["end_line"] == 7
    assert payload["highlight_lines"] == [6]
    assert [line["line_number"] for line in payload["lines"]] == [4, 5, 6, 7]
    assert payload["lines"][2]["content"] == "    total = calculate_total(cart)"
    # No absolute server paths anywhere in the response.
    import json

    assert "storage" not in json.dumps(payload)
    assert "/tmp" not in json.dumps(payload)


def test_source_defaults_to_start_of_file(auth_client):
    analysis = upload_source_project(auth_client)
    response = source(auth_client, analysis["id"], file_path="app/checkout.py")
    assert response.status_code == 200
    payload = response.json()
    assert payload["start_line"] == 1
    assert payload["end_line"] == 7  # whole (short) file
    assert payload["total_lines"] == 7


def test_source_rejects_traversal_and_absolute_paths(auth_client):
    analysis = upload_source_project(auth_client)
    base = analysis["id"]
    for bad_path in (
        "../outside.py",
        "app/../../etc/passwd",
        "/etc/passwd",
        "//etc/passwd",
        "app\\checkout.py",
        "app//checkout.py",
        "./app/checkout.py",
        "app/./checkout.py",
        "",
    ):
        response = source(auth_client, base, file_path=bad_path)
        assert response.status_code in (400, 422), (bad_path, response.text)
        assert response.json()["error"]["code"] in ("VALIDATION_ERROR",)


def test_source_rejects_files_outside_the_snapshot_catalog(auth_client):
    """Only paths the analysis catalogued are accepted — even if a file with
    a crafted name existed on disk, membership is checked against the rows."""
    analysis = upload_source_project(auth_client)
    # README.md exists in the snapshot but was never catalogued (not Python).
    response = source(auth_client, analysis["id"], file_path="README.md")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "SOURCE_FILE_NOT_FOUND"
    # And an invented path.
    response = source(auth_client, analysis["id"], file_path="app/nope.py")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "SOURCE_FILE_NOT_FOUND"


def test_source_invalid_ranges(auth_client):
    analysis = upload_source_project(auth_client)
    base = analysis["id"]
    # start beyond EOF.
    response = source(auth_client, base, file_path="app/checkout.py", start_line=99)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    # end before start.
    response = source(
        auth_client, base, file_path="app/checkout.py", start_line=5, end_line=2
    )
    assert response.status_code == 400
    # negative line numbers are rejected at validation.
    response = source(auth_client, base, file_path="app/checkout.py", start_line=0)
    assert response.status_code in (400, 422)


def test_source_maximum_range_enforced(auth_client):
    """At most 200 lines per response; larger requests are rejected."""
    files = dict(SOURCE_PROJECT_FILES)
    files["app/big.py"] = b"".join(f"VALUE_{i} = {i}\n".encode() for i in range(300))
    body = build_zip(files)
    response = auth_client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("big.zip", body, "application/zip")},
        data={"name": "Big Sample"},
        headers=SOURCE_HEADERS,
    )
    assert response.status_code == 201
    snapshot_id = response.json()["latest_snapshot"]["id"]
    analysis = auth_client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=SOURCE_HEADERS
    )
    assert analysis.status_code == 202

    # 201 lines → rejected.
    too_big = source(
        auth_client,
        analysis.json()["id"],
        file_path="app/big.py",
        start_line=1,
        end_line=201,
    )
    assert too_big.status_code == 400
    assert too_big.json()["error"]["code"] == "VALIDATION_ERROR"

    # exactly 200 → served; end clamped to the file.
    ok = source(
        auth_client,
        analysis.json()["id"],
        file_path="app/big.py",
        start_line=1,
        end_line=200,
    )
    assert ok.status_code == 200
    payload = ok.json()
    assert len(payload["lines"]) == 200
    assert payload["lines"][0]["content"] == "VALUE_0 = 0"
    assert payload["end_line"] == 200

    # omitted end_line defaults to at most 200 lines.
    default_bounded = source(
        auth_client, analysis.json()["id"], file_path="app/big.py", start_line=1
    )
    assert default_bounded.status_code == 200
    assert len(default_bounded.json()["lines"]) == 200


def test_source_highlight_outside_range_is_not_reported(auth_client):
    analysis = upload_source_project(auth_client)
    response = source(
        auth_client,
        analysis["id"],
        file_path="app/checkout.py",
        start_line=1,
        end_line=2,
        highlight_line=6,
    )
    assert response.status_code == 200
    assert response.json()["highlight_lines"] == []


def test_source_ownership_isolated(auth_client):
    analysis = upload_source_project(auth_client)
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
    response = source(auth_client, analysis["id"], file_path="app/checkout.py")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ANALYSIS_NOT_FOUND"


def test_source_not_ready(auth_client, session_factory):
    analysis = upload_source_project(auth_client)
    from app.models.projects import AnalysisRun

    session = session_factory()
    try:
        run = session.get(AnalysisRun, analysis["id"])
        run.state = "running"
        session.flush()
        session.commit()
    finally:
        session.close()
    response = source(auth_client, analysis["id"], file_path="app/checkout.py")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "ANALYSIS_NOT_READY"


def test_source_analysis_not_found(auth_client):
    response = source(auth_client, "nonexistent", file_path="app/checkout.py")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ANALYSIS_NOT_FOUND"
