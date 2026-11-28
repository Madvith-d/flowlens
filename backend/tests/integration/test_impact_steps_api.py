"""Impact path steps API tests (Upgrade 1, Phase 4).

`POST /analyses/{id}/impact` paths carry complete `steps` (source/target
ids and names, kind, file/line/column, expression, confidence, resolver)
built from the stored representative edge evidence, alongside the
backward-compatible `edges` ID sequence. Steps must form valid connected
sequences in both orientations and survive multi-target analysis.
"""

from tests.conftest import TEST_ORIGIN, build_zip
from tests.integration.test_graph_api import GRAPH_HEADERS

STEPS_HEADERS = GRAPH_HEADERS

# A call chain a() → b() → c() with two call sites on one edge (multiple
# evidence records), plus an inheritance edge.
STEPS_PROJECT_FILES: dict[str, bytes] = {
    "__init__.py": b"",
    "app/__init__.py": b"",
    "app/chain.py": (
        b"def c():\n"
        b"    return 1\n"
        b"\n"
        b"def b():\n"
        b"    c()\n"
        b"    return c()\n"
        b"\n"
        b"def a():\n"
        b"    return b()\n"
    ),
    "app/models.py": (
        b"class Base:\n"
        b"    def ping(self):\n"
        b"        return 1\n"
        b"\n"
        b"class Service(Base):\n"
        b"    def run(self):\n"
        b"        return self.ping()\n"
    ),
}


def upload_steps_project(client):
    body = build_zip(STEPS_PROJECT_FILES)
    response = client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("steps-sample.zip", body, "application/zip")},
        data={"name": "Steps Sample"},
        headers=STEPS_HEADERS,
    )
    assert response.status_code == 201, response.text
    snapshot_id = response.json()["latest_snapshot"]["id"]
    analysis = client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=STEPS_HEADERS
    )
    assert analysis.status_code == 202, analysis.text
    return analysis.json()


def impact(client, analysis_id, target_ids, direction="both", max_depth=3):
    response = client.post(
        f"/api/v1/analyses/{analysis_id}/impact",
        json={"target_ids": target_ids, "direction": direction, "max_depth": max_depth},
        headers=STEPS_HEADERS,
    )
    assert response.status_code == 200, response.text
    return response.json()


def node_id_by_qname(client, analysis_id, qualified_name):
    graph = client.get(
        f"/api/v1/analyses/{analysis_id}/graph",
        params={"view": "function"},
        headers=STEPS_HEADERS,
    ).json()
    return next(node["id"] for node in graph["nodes"] if node["qualified_name"] == qualified_name)


def impacted_by_qname(payload):
    return {item["qualified_name"]: item for item in payload["impacted"]}


def test_upstream_steps_form_connected_sequence_with_evidence(auth_client):
    """Upstream of c(): b (direct) and a (2 hops); steps run impacted → target."""
    analysis = upload_steps_project(auth_client)
    c_id = node_id_by_qname(auth_client, analysis["id"], "app.chain:c")
    payload = impact(auth_client, analysis["id"], [c_id], direction="upstream", max_depth=3)

    items = impacted_by_qname(payload)
    assert items["app.chain:b"]["direct"] is True
    assert items["app.chain:a"]["min_hops"] == 2

    path_a = items["app.chain:a"]["paths"][0]
    assert len(path_a["edges"]) == 2
    steps = path_a["steps"]
    assert len(steps) == 2
    # Ordered impacted → target: a → b → c.
    assert steps[0]["source_id"] == items["app.chain:a"]["node_id"]
    assert steps[0]["target_id"] == items["app.chain:b"]["node_id"]
    assert steps[1]["source_id"] == items["app.chain:b"]["node_id"]
    assert steps[1]["target_id"] == c_id
    # Each step's target is the next step's source — a valid chain.
    assert steps[0]["target_id"] == steps[1]["source_id"]
    # Evidence comes from the stored edge: real file, line, expression.
    for step in steps:
        assert step["kind"] == "CALLS"
        assert step["file_path"] == "app/chain.py"
        assert isinstance(step["line"], int) and step["line"] >= 1
        assert step["expression"]
        assert step["confidence"] in ("high", "medium", "low")
        assert step["resolver"]
        assert step["source_name"] and step["target_name"]
    # The a→b step is the call at line 9 of the fixture.
    assert steps[0]["line"] == 9


def test_multiple_evidence_records_use_representative(auth_client):
    """b() calls c() twice; the step reports the representative evidence."""
    analysis = upload_steps_project(auth_client)
    c_id = node_id_by_qname(auth_client, analysis["id"], "app.chain:c")
    payload = impact(auth_client, analysis["id"], [c_id], direction="upstream")
    items = impacted_by_qname(payload)
    # The b→c edge stored two call sites; exactly one representative step
    # appears with one evidence location (never a fabricated merge).
    path_b = items["app.chain:b"]["paths"][0]
    assert len(path_b["steps"]) == 1
    step = path_b["steps"][0]
    assert step["line"] in (5, 6)


def test_downstream_steps_ordered_target_to_impacted(auth_client):
    """Downstream of a(): b then c; steps run target → impacted."""
    analysis = upload_steps_project(auth_client)
    a_id = node_id_by_qname(auth_client, analysis["id"], "app.chain:a")
    payload = impact(auth_client, analysis["id"], [a_id], direction="downstream")

    items = impacted_by_qname(payload)
    path_c = items["app.chain:c"]["paths"][0]
    steps = path_c["steps"]
    assert len(steps) == 2
    assert steps[0]["source_id"] == a_id
    assert steps[0]["target_id"] == items["app.chain:b"]["node_id"]
    assert steps[1]["source_id"] == items["app.chain:b"]["node_id"]
    assert steps[1]["target_id"] == items["app.chain:c"]["node_id"]


def test_steps_support_inheritance_edges(auth_client):
    """INHERITS edges appear as steps with their stored evidence."""
    analysis = upload_steps_project(auth_client)
    base_id = node_id_by_qname(auth_client, analysis["id"], "app.models:Base")
    payload = impact(auth_client, analysis["id"], [base_id], direction="upstream")
    items = impacted_by_qname(payload)
    path_service = items["app.models:Service"]["paths"][0]
    step = path_service["steps"][0]
    assert step["kind"] == "INHERITS"
    assert step["source_id"] == items["app.models:Service"]["node_id"]
    assert step["target_id"] == base_id


def test_multi_target_attribution_keeps_valid_step_chains(auth_client):
    """With two targets, each impacted node's path steps stay connected."""
    analysis = upload_steps_project(auth_client)
    c_id = node_id_by_qname(auth_client, analysis["id"], "app.chain:c")
    b_id = node_id_by_qname(auth_client, analysis["id"], "app.chain:b")
    payload = impact(auth_client, analysis["id"], [c_id, b_id], direction="upstream")

    items = impacted_by_qname(payload)
    a_item = items["app.chain:a"]
    assert set(a_item["attributed_to"]) == {b_id, c_id}
    for path in a_item["paths"]:
        steps = path["steps"]
        assert all(
            steps[i]["target_id"] == steps[i + 1]["source_id"]
            for i in range(len(steps) - 1)
        )
        # Every chain ends at one of the requested targets.
        assert steps[-1]["target_id"] in (b_id, c_id)


def test_edges_field_unchanged_for_backward_compatibility(auth_client):
    """The legacy `edges` ID sequence is preserved alongside `steps`."""
    analysis = upload_steps_project(auth_client)
    c_id = node_id_by_qname(auth_client, analysis["id"], "app.chain:c")
    payload = impact(auth_client, analysis["id"], [c_id], direction="upstream")
    items = impacted_by_qname(payload)
    for item in payload["impacted"]:
        for path in item["paths"]:
            assert set(path) >= {"edges", "steps"}
            assert len(path["edges"]) == len(path["steps"])
