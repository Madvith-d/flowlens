"""End-to-end Upgrade 1 walkthrough (spec Phase 7.3).

Zips the repository's real `sample-project/` fixture on disk and drives the
complete journey through the live API and the real analysis pipeline:

upload → analysis → overview → module graph → scoped class graph → scoped
function graph → impact with complete path steps → source evidence →
Markdown report.

Every value asserted comes from the stored analysis; nothing is stubbed.
"""

import io
import zipfile
from pathlib import Path

from tests.conftest import TEST_ORIGIN

HEADERS = {"Origin": TEST_ORIGIN}
SAMPLE_ROOT = Path(__file__).resolve().parents[3] / "sample-project"


def zip_sample_project() -> bytes:
    """Bundle the on-disk fixture exactly as a user would upload it."""
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, mode="w", compression=zipfile.ZIP_DEFLATED) as bundle:
        for path in sorted(SAMPLE_ROOT.rglob("*")):
            if not path.is_file() or path.name == ".gitkeep":
                continue
            bundle.writestr(path.relative_to(SAMPLE_ROOT).as_posix(), path.read_bytes())
    return archive.getvalue()


def get_graph(client, analysis_id, **params):
    response = client.get(
        f"/api/v1/analyses/{analysis_id}/graph", params=params, headers=HEADERS
    )
    assert response.status_code == 200, response.text
    return response.json()


def node_map(payload):
    return {node["qualified_name"]: node for node in payload["nodes"]}


def test_upgrade1_full_walkthrough(auth_client):
    # ---- 1-3: upload the sample repository and run the real static analysis.
    upload = auth_client.post(
        "/api/v1/projects/from-upload",
        files={
            "file": ("sample-project.zip", zip_sample_project(), "application/zip")
        },
        data={"name": "Sample Project"},
        headers=HEADERS,
    )
    assert upload.status_code == 201, upload.text
    snapshot_id = upload.json()["latest_snapshot"]["id"]

    started = auth_client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=HEADERS
    )
    assert started.status_code == 202, started.text
    analysis = started.json()
    analysis_id = analysis["id"]
    assert analysis["state"] in ("completed", "completed_with_warnings")

    # ---- 4: repository overview is available immediately after completion.
    overview = auth_client.get(
        f"/api/v1/analyses/{analysis_id}/overview", headers=HEADERS
    )
    assert overview.status_code == 200, overview.text
    overview_body = overview.json()
    assert overview_body["project"]["name"] == "Sample Project"
    assert overview_body["project"]["provider"] == "upload"
    # 15 Python files, 6 classes; dependency edges exclude CONTAINS.
    assert overview_body["summary"]["files"] == 15
    assert overview_body["summary"]["classes"] == 6
    assert overview_body["summary"]["dependencies"] > 0
    assert set(overview_body["dependency_breakdown"]) >= {"CALLS", "IMPORTS", "INHERITS"}
    assert overview_body["dependency_breakdown"]["INHERITS"] >= 3
    assert overview_body["resolution"]["resolved"] > 0
    assert set(overview_body["resolution"]) == {"resolved", "unresolved", "ambiguous"}
    # Dynamic dispatch in app/utils.py stays visible as unresolved, never guessed.
    assert overview_body["resolution"]["unresolved"] >= 1
    hotspots = overview_body["hotspots"]
    assert 1 <= len(hotspots) <= 10
    degrees = [item["total_degree"] for item in hotspots]
    assert degrees == sorted(degrees, reverse=True)
    for hotspot in hotspots:
        assert hotspot["total_degree"] == hotspot["in_degree"] + hotspot["out_degree"]
        assert hotspot["file_path"]
    # app/broken.py is a deliberate syntax error; it must be reported, not hidden.
    assert overview_body["diagnostics"]["syntax_errors"] == 1

    # ---- 5: module-level graph shows the broad structure, not every function.
    module_graph = get_graph(auth_client, analysis_id, view="module")
    module_names = node_map(module_graph)
    assert {
        "app.api",
        "app.cart",
        "app.cycle_a",
        "app.cycle_b",
        "app.main",
        "app.models",
        "app.orders",
        "app.pricing",
        "app.service",
        "app.validators",
    } <= set(module_names)

    # ---- 6: drill into the app.service module (class view).
    service_module = module_names["app.service"]
    class_graph = get_graph(
        auth_client, analysis_id, view="class", focus_node_id=service_module["id"]
    )
    class_names = node_map(class_graph)
    assert {"app.service", "app.service:Base", "app.service:Service"} <= set(class_names)
    assert class_graph["scope"]["focus_node_id"] == service_module["id"]
    assert class_graph["scope"]["qualified_name"] == "app.service"

    # ---- 7: drill into the Service class (function view).
    service_class = class_names["app.service:Service"]
    function_graph = get_graph(
        auth_client, analysis_id, view="function", focus_node_id=service_class["id"]
    )
    function_names = node_map(function_graph)
    assert "app.service:Service.run" in function_names
    assert "app.service:Service.authenticate" in function_names
    assert function_graph["scope"]["qualified_name"] == "app.service:Service"

    # ---- 7b: cross-module inheritance — app.validators drills into a class
    # whose base (app.models:OrderRecord) is served as external context.
    validators_module = module_names["app.validators"]
    validators_graph = get_graph(
        auth_client, analysis_id, view="class", focus_node_id=validators_module["id"]
    )
    validator_names = node_map(validators_graph)
    assert {
        "app.validators",
        "app.validators:Validator",
        "app.validators:CartValidator",
        "app.validators:OrderValidator",
    } <= set(validator_names)
    assert "app.models:OrderRecord" in validator_names

    order_validator = validator_names["app.validators:OrderValidator"]
    validator_fn_graph = get_graph(
        auth_client, analysis_id, view="function", focus_node_id=order_validator["id"]
    )
    validator_fn_names = node_map(validator_fn_graph)
    assert "app.validators:OrderValidator.is_paid" in validator_fn_names
    # The inherited to_dict() from the cross-module base is the called dependency.
    assert "app.models:OrderRecord.to_dict" in validator_fn_names

    # ---- 8: impact analysis upstream of the cart hotspot.
    full_function_graph = get_graph(auth_client, analysis_id, view="function")
    calculate_total_id = node_map(full_function_graph)["app.cart:calculate_total"]["id"]

    impact = auth_client.post(
        f"/api/v1/analyses/{analysis_id}/impact",
        json={
            "target_ids": [calculate_total_id],
            "direction": "upstream",
            "max_depth": 5,
        },
        headers=HEADERS,
    )
    assert impact.status_code == 200, impact.text
    impact_body = impact.json()
    assert impact_body["direction"] == "upstream"
    impacted = {item["qualified_name"]: item for item in impact_body["impacted"]}
    assert impacted["app.orders:checkout"]["direct"] is True
    assert impacted["app.orders:checkout"]["min_hops"] == 1
    assert impacted["app.orders:submit_order"]["direct"] is False
    assert impacted["app.orders:submit_order"]["min_hops"] == 2
    # The fixture's full chain: main → handle_order → submit_order → checkout.
    assert impacted["app.api:handle_order"]["min_hops"] == 3
    assert impacted["app.main:main"]["min_hops"] == 4

    # Complete path steps: connected sequence, real evidence, no raw edges only.
    submit_order = impacted["app.orders:submit_order"]
    assert submit_order["paths"], "impact paths must be present"
    steps = next(
        (path["steps"] for path in submit_order["paths"] if path.get("steps")), None
    )
    assert steps, "paths must carry complete step evidence"
    assert len(steps) == 2
    # Upstream ordering runs impacted → target with valid connectivity.
    assert steps[0]["source_name"] == "submit_order"
    assert steps[-1]["target_name"] == "calculate_total"
    for previous, following in zip(steps, steps[1:]):
        assert previous["target_id"] == following["source_id"]
    for step in steps:
        assert step["kind"] in {"CALLS", "IMPORTS", "INHERITS", "REFERENCES"}
        assert step["file_path"]
        assert step["line"] >= 1
        assert step["confidence"] in {"high", "medium", "low"}

    # ---- 9: source evidence for the step that established the dependency.
    # The final step is the call edge into the impact target itself.
    step = steps[-1]
    assert step["target_name"] == "calculate_total"
    source = auth_client.get(
        f"/api/v1/analyses/{analysis_id}/source",
        params={
            "file_path": step["file_path"],
            "start_line": max(1, step["line"] - 2),
            "end_line": step["line"] + 2,
            "highlight_line": step["line"],
        },
        headers=HEADERS,
    )
    assert source.status_code == 200, source.text
    source_body = source.json()
    assert source_body["file_path"] == step["file_path"]
    assert source_body["highlight_lines"] == [step["line"]]
    highlighted = next(
        line
        for line in source_body["lines"]
        if line["line_number"] == step["line"]
    )
    assert "calculate_total" in highlighted["content"]

    # ---- 10: the existing Markdown impact report still works end to end.
    report = auth_client.post(
        f"/api/v1/analyses/{analysis_id}/reports",
        json={
            "target_ids": [calculate_total_id],
            "direction": "upstream",
            "max_depth": 3,
        },
        headers=HEADERS,
    )
    assert report.status_code == 201, report.text
    download = auth_client.get(
        f"/api/v1/reports/{report.json()['id']}/download", headers=HEADERS
    )
    assert download.status_code == 200
    markdown = download.text
    assert markdown.startswith("# FlowLens Impact Report")
    assert "app.cart:calculate_total" in markdown
    assert "app.orders:submit_order" in markdown
