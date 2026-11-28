"""Scoped graph navigation API tests (Upgrade 1, Phase 2).

`GET /graph?focus_node_id=…` scopes the served graph to one symbol and its
lexical descendants at the requested view level, plus direct external
dependency partners as context. Without a focus the historical full-view
graph is returned unchanged (backward compatibility).
"""

from tests.conftest import TEST_ORIGIN, build_zip
from tests.integration.test_graph_api import upload_graph_project

GRAPH_HEADERS = {"Origin": TEST_ORIGIN}

# A project shaped for scoped-navigation assertions: two classes in one
# module, a nested function, a functions-only module, and a cyclic import.
SCOPED_PROJECT_FILES: dict[str, bytes] = {
    "__init__.py": b"",
    "app/__init__.py": b"",
    "app/service.py": (
        b"def helper(value):\n"
        b"    return value\n"
        b"\n"
        b"class Base:\n"
        b"    def ping(self):\n"
        b"        return 1\n"
        b"\n"
        b"class Service(Base):\n"
        b"    def run(self, argv=None):\n"
        b"        def inner():\n"
        b"            return helper(argv)\n"
        b"        return inner()\n"
    ),
    "app/caller.py": (
        b"from app.service import Service\n"
        b"\n"
        b"def call_service():\n"
        b"    return Service().run()\n"
    ),
    "app/plain.py": (
        b"def only_function():\n"
        b"    return 2\n"
    ),
    "app/cycle_a.py": b"import app.cycle_b\nX = 1\n",
    "app/cycle_b.py": b"import app.cycle_a\nY = 2\n",
}


def upload_scoped_project(client):
    body = build_zip(SCOPED_PROJECT_FILES)
    response = client.post(
        "/api/v1/projects/from-upload",
        files={"file": ("scoped-sample.zip", body, "application/zip")},
        data={"name": "Scoped Sample"},
        headers=GRAPH_HEADERS,
    )
    assert response.status_code == 201, response.text
    snapshot_id = response.json()["latest_snapshot"]["id"]
    analysis = client.post(
        f"/api/v1/snapshots/{snapshot_id}/analyses", headers=GRAPH_HEADERS
    )
    assert analysis.status_code == 202, analysis.text
    return analysis.json()


def scoped_fixture(auth_client):
    analysis = upload_scoped_project(auth_client)
    return analysis["id"]


def node_map(payload):
    return {node["qualified_name"]: node for node in payload["nodes"]}


def edge_set(payload):
    lookup = {node["id"]: node["qualified_name"] for node in payload["nodes"]}
    return {
        (lookup[edge["source"]], lookup[edge["target"]], edge["kind"])
        for edge in payload["edges"]
        if edge["source"] in lookup and edge["target"] in lookup
    }


def get_graph(client, analysis_id, **params):
    response = client.get(
        f"/api/v1/analyses/{analysis_id}/graph",
        params=params,
        headers=GRAPH_HEADERS,
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_scoped_class_view_of_module(auth_client):
    """view=class + module focus: the module, its classes, and context."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="class")
    service_module = node_map(full)["app.service"]
    payload = get_graph(
        auth_client, analysis_id, view="class", focus_node_id=service_module["id"]
    )
    names = set(node_map(payload))
    # Scoped nodes: the module node and both classes (methods collapse).
    assert {"app.service", "app.service:Base", "app.service:Service"} <= names
    # Direct external partners appear as context: caller's module-level
    # function calls Service, and collapses onto the app.caller module node
    # in class view.
    assert "app.caller" in names
    # Containment stays structural and separate from dependencies.
    edges = edge_set(payload)
    assert ("app.service", "app.service:Service", "CONTAINS") in edges
    assert ("app.service:Service", "app.service:Base", "INHERITS") in edges
    # The scope block identifies the focus.
    assert payload["scope"]["focus_node_id"] == service_module["id"]
    assert payload["scope"]["qualified_name"] == "app.service"
    assert payload["scope"]["kind"] == "module"
    # No duplicated node IDs.
    ids = [node["id"] for node in payload["nodes"]]
    assert len(ids) == len(set(ids))


def test_scoped_function_view_of_class(auth_client):
    """view=function + class focus: methods, nested functions, their calls."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="function")
    nodes = node_map(full)
    service_class = nodes["app.service:Service"]
    payload = get_graph(
        auth_client, analysis_id, view="function", focus_node_id=service_class["id"]
    )
    names = set(node_map(payload))
    assert {
        "app.service:Service",
        "app.service:Service.run",
        "app.service:Service.run.inner",
    } <= names
    # Methods of Base are outside the class scope and unconnected to it here.
    assert "app.service:Base.ping" not in names
    edges = edge_set(payload)
    # inner() calls helper() — a direct external partner, served as context.
    assert "app.service:helper" in names
    assert ("app.service:Service.run.inner", "app.service:helper", "CALLS") in edges
    # The base class is connected through INHERITS and served as a partner.
    assert "app.service:Base" in names
    assert ("app.service:Service", "app.service:Base", "INHERITS") in edges
    # Structural containment is derived and preserved.
    assert ("app.service:Service", "app.service:Service.run", "CONTAINS") in edges
    assert ("app.service:Service.run", "app.service:Service.run.inner", "CONTAINS") in edges
    assert payload["scope"]["qualified_name"] == "app.service:Service"


def test_scoped_function_view_of_functions_only_module(auth_client):
    """A module with functions but no classes enters function view directly."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="class")
    plain_module = node_map(full)["app.plain"]
    payload = get_graph(
        auth_client, analysis_id, view="function", focus_node_id=plain_module["id"]
    )
    names = set(node_map(payload))
    assert "app.plain" in names
    assert "app.plain:only_function" in names
    assert ("app.plain", "app.plain:only_function", "CONTAINS") in edge_set(payload)


def test_scoped_view_unknown_focus(auth_client):
    analysis_id = scoped_fixture(auth_client)
    response = auth_client.get(
        f"/api/v1/analyses/{analysis_id}/graph",
        params={"view": "class", "focus_node_id": "does-not-exist"},
        headers=GRAPH_HEADERS,
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"


def test_scoped_graph_backward_compatible_without_focus(auth_client):
    """No focus node: identical behavior to the historical endpoint."""
    analysis_id = scoped_fixture(auth_client)
    payload = get_graph(auth_client, analysis_id, view="module")
    assert "scope" not in payload
    names = set(node_map(payload))
    assert "app.service" in names and "app.plain" in names
    # The full view still lists modules from every file.
    assert len(payload["nodes"]) >= 6


def test_scoped_graph_truncation_reports_honestly(auth_client):
    """A limit below the scoped node count truncates and flags it."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="class")
    service_module = node_map(full)["app.service"]
    payload = get_graph(
        auth_client, analysis_id, view="class", focus_node_id=service_module["id"], limit=1
    )
    assert payload["truncated"] is True
    assert payload["total_nodes"] > len(payload["nodes"])
    # Scoped nodes are served before external partners when truncating.
    assert node_map(payload)["app.service"]["id"] == service_module["id"]


def test_scoped_graph_cyclic_dependencies(auth_client):
    """Cycles across modules stay navigable in a scoped view."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="module")
    cycle_a = node_map(full)["app.cycle_a"]
    payload = get_graph(
        auth_client, analysis_id, view="module", focus_node_id=cycle_a["id"]
    )
    names = set(node_map(payload))
    assert {"app.cycle_a", "app.cycle_b"} <= names
    edges = edge_set(payload)
    assert ("app.cycle_a", "app.cycle_b", "IMPORTS") in edges
    assert ("app.cycle_b", "app.cycle_a", "IMPORTS") in edges


def test_scoped_class_view_multiple_classes_empty_module(auth_client):
    """A module whose class view has no external partners still answers."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="class")
    cycle_a_module = node_map(full)["app.cycle_a"]
    payload = get_graph(
        auth_client, analysis_id, view="class", focus_node_id=cycle_a_module["id"]
    )
    # The module node itself is always in scope; partners appear only when
    # class-level relationships exist.
    assert node_map(payload)["app.cycle_a"]["kind"] == "module"
    assert payload["scope"]["focus_node_id"] == cycle_a_module["id"]


def test_scoped_graph_matches_full_graph_contract(auth_client):
    """Scoped responses keep the GraphResponse contract shape."""
    analysis_id = scoped_fixture(auth_client)
    full = get_graph(auth_client, analysis_id, view="function")
    service_class = node_map(full)["app.service:Service"]
    payload = get_graph(
        auth_client, analysis_id, view="function", focus_node_id=service_class["id"]
    )
    for node in payload["nodes"]:
        assert node["kind"] in ("module", "class", "function", "method")
        assert "metrics" in node
        assert node["coverage_status"] == "unknown"
    for edge in payload["edges"]:
        assert edge["kind"] in ("CALLS", "IMPORTS", "INHERITS", "REFERENCES", "CONTAINS")
        if edge["kind"] != "CONTAINS":
            assert edge["evidence"], edge
    assert payload["total_nodes"] >= len(payload["nodes"])
    assert payload["total_edges"] >= len(payload["edges"])
