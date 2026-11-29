import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { GraphWorkspace } from "@/features/graph/components/graph-workspace";
import type { GraphEdge, GraphNode, GraphResponse, Project } from "@/types/api";

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/p1/graph",
}));

/** Minimal real-shaped project for the shared project navigation. */
const TEST_PROJECT: Project = {
  id: "p1",
  name: "Service A",
  source_provider: "github",
  created_at: "2025-06-01T10:00:00Z",
  updated_at: "2025-06-01T10:00:00Z",
};


/**
 * Upgrade 1 Phase 2 tests: module-first default, module → class → function
 * drill-down via the backend `focus_node_id` scope, breadcrumbs, and back
 * navigation. All scope decisions come from real (mocked) API responses.
 */

function json(body: unknown, status = 200): Response {
  return {
    ok: status < 400,
    status,
    clone() {
      return json(body, status);
    },
    json: async () => body,
  } as unknown as Response;
}

function node(id: string, overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    kind: "function",
    name: id,
    qualified_name: `app.core:${id}`,
    file_path: "app/core.py",
    location: { start_line: 1, end_line: 9 },
    parent_id: null,
    ...overrides,
  };
}

function graphResponse(
  nodes: GraphNode[],
  edges: GraphEdge[],
  extra: Partial<GraphResponse> = {}
): GraphResponse {
  return {
    analysis_id: "a1",
    view: "module",
    nodes,
    edges,
    truncated: false,
    total_nodes: nodes.length,
    total_edges: edges.length,
    ...extra,
  };
}

const MODULE_NODE = node("mod-1", {
  kind: "module",
  name: "app.core",
  qualified_name: "app.core",
  file_path: "app/core.py",
});
const CLASS_NODE = node("cls-1", {
  kind: "class",
  name: "Service",
  qualified_name: "app.core:Service",
});
const METHOD_NODE = node("m-1", {
  kind: "method",
  name: "run",
  qualified_name: "app.core:Service.run",
});
const PLAIN_FUNCTION_NODE = node("f-1", {
  kind: "function",
  qualified_name: "app.core:only",
  parent_id: "mod-1",
});

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function graphUrls(): URL[] {
  return fetchMock.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.includes("/graph"))
    .map((url) => new URL(url));
}

/** Serve the module view and scoped class/function views by query params. */
function scopedGraphHandler() {
  return async (url: string | URL) => {
    const parsed = new URL(String(url));
    const pathname = parsed.pathname;
    if (pathname.endsWith("/graph")) {
      const view = parsed.searchParams.get("view") ?? "module";
      const focus = parsed.searchParams.get("focus_node_id");
      if (focus === "mod-1" && view === "class") {
        return json(
          graphResponse([MODULE_NODE, CLASS_NODE], [], {
            view: "class",
            scope: {
              focus_node_id: "mod-1",
              qualified_name: "app.core",
              kind: "module",
              file_path: "app/core.py",
            },
          })
        );
      }
      if (focus === "cls-1" && view === "function") {
        return json(
          graphResponse([CLASS_NODE, METHOD_NODE], [], {
            view: "function",
            scope: {
              focus_node_id: "cls-1",
              qualified_name: "app.core:Service",
              kind: "class",
              file_path: "app/core.py",
            },
          })
        );
      }
      return json(graphResponse([MODULE_NODE], []));
    }
    if (pathname.includes("/neighbors")) {
      return json(graphResponse([], []));
    }
    if (pathname.includes("/nodes/")) {
      return json(MODULE_NODE);
    }
    throw new Error(`unexpected request: ${pathname}`);
  };
}

/** Switch to the accessible table view and click a node row to select it. */
async function selectNodeViaTable(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByTitle("Table (accessible list view)"));
  const table = await screen.findByRole("table", { name: /graph nodes/i });
  await user.click(within(table).getAllByText(label)[0]);
}

describe("progressive graph navigation", () => {
  it("drills module → class → function through the backend scope", async () => {
    fetchMock.mockImplementation(scopedGraphHandler());

    render(<GraphWorkspace projectId="p1" analysisId="a1" project={TEST_PROJECT} />);

    // Default request is the module view without a focus.
    await screen.findByText(/1 visible node/i);
    expect(graphUrls()[0].searchParams.get("view")).toBe("module");
    expect(graphUrls()[0].searchParams.get("focus_node_id")).toBeNull();

    const user = userEvent.setup();
    await selectNodeViaTable(user, "app.core");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /drill into module app\.core/i })).toBeEnabled()
    );

    await user.click(screen.getByRole("button", { name: /drill into module app\.core/i }));

    // Scoped class view request with focus_node_id.
    await waitFor(() => {
      const scoped = graphUrls().find((url) => url.searchParams.get("focus_node_id") === "mod-1");
      expect(scoped).toBeDefined();
      expect(scoped!.searchParams.get("view")).toBe("class");
    });
    // Breadcrumb trail shows the repository root and the module scope.
    const breadcrumbNav = screen.getByRole("navigation", { name: "Graph scope" });
    await waitFor(() =>
      expect(within(breadcrumbNav).getByText("app.core")).toBeInTheDocument()
    );
    expect(within(breadcrumbNav).getByRole("button", { name: "Repository" })).toBeInTheDocument();

    // The scoped response renders; the class node drills into function view.
    await selectNodeViaTable(user, "app.core:Service");
    await user.click(
      await screen.findByRole("button", { name: /drill into class app\.core:Service/i })
    );

    await waitFor(() => {
      const scoped = graphUrls().find((url) => url.searchParams.get("focus_node_id") === "cls-1");
      expect(scoped).toBeDefined();
      expect(scoped!.searchParams.get("view")).toBe("function");
    });
    // The current scope line names the server-reported scope.
    await waitFor(() =>
      expect(screen.getByText(/current scope:/i)).toBeInTheDocument()
    );
    expect(screen.getAllByText("app.core:Service", { selector: "code" }).length).toBeGreaterThan(0);
  });

  it("goes back through breadcrumbs without losing the repository context", async () => {
    fetchMock.mockImplementation(scopedGraphHandler());

    render(<GraphWorkspace projectId="p1" analysisId="a1" project={TEST_PROJECT} />);
    await screen.findByText(/1 visible node/i);

    const user = userEvent.setup();
    await selectNodeViaTable(user, "app.core");
    await user.click(await screen.findByRole("button", { name: /drill into module app\.core/i }));
    await waitFor(() => expect(screen.getByText(/current scope:/i)).toBeInTheDocument());

    // Back to Repository via the breadcrumb.
    await user.click(screen.getByRole("button", { name: "Repository" }));
    await waitFor(() => {
      const last = graphUrls().slice(-1)[0];
      expect(last.searchParams.get("view")).toBe("module");
      expect(last.searchParams.get("focus_node_id")).toBeNull();
    });
  });

  it("enters function view directly for a module with no classes", async () => {
    fetchMock.mockImplementation(async (url: string | URL) => {
      const parsed = new URL(String(url));
      const pathname = parsed.pathname;
      if (pathname.endsWith("/graph")) {
        const view = parsed.searchParams.get("view") ?? "module";
        const focus = parsed.searchParams.get("focus_node_id");
        if (focus === "mod-1") {
          if (view === "class") {
            // The class-view probe finds no classes → function view.
            return json(graphResponse([MODULE_NODE], [], { view: "class" }));
          }
          return json(
            graphResponse([MODULE_NODE, PLAIN_FUNCTION_NODE], [], {
              view: "function",
              scope: {
                focus_node_id: "mod-1",
                qualified_name: "app.core",
                kind: "module",
                file_path: "app/core.py",
              },
            })
          );
        }
        return json(graphResponse([MODULE_NODE], []));
      }
      if (pathname.includes("/neighbors")) {
        return json(graphResponse([], []));
      }
      if (pathname.includes("/nodes/")) {
        return json(MODULE_NODE);
      }
      throw new Error(`unexpected request: ${pathname}`);
    });

    render(<GraphWorkspace projectId="p1" analysisId="a1" project={TEST_PROJECT} />);
    await screen.findByText(/1 visible node/i);

    const user = userEvent.setup();
    await selectNodeViaTable(user, "app.core");
    await user.click(await screen.findByRole("button", { name: /drill into module app\.core/i }));

    await waitFor(() => {
      const scoped = graphUrls().filter((url) => url.searchParams.get("focus_node_id") === "mod-1");
      expect(scoped.slice(-1)[0].searchParams.get("view")).toBe("function");
    });
    await waitFor(() =>
      expect(screen.getAllByText("app.core:only").length).toBeGreaterThan(0)
    );
  });

  it("selects the deep-linked node on mount", async () => {
    fetchMock.mockImplementation(scopedGraphHandler());

    render(
      <GraphWorkspace
        projectId="p1"
        analysisId="a1"
        project={TEST_PROJECT}
        initialView="module"
        initialSelectedNodeId="mod-1"
      />
    );

    // The node detail request for the deep-linked node fires on mount.
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes("/nodes/mod-1"))
      ).toBe(true);
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /drill into module app\.core/i })).toBeInTheDocument()
    );
  });
});

describe("neighborhood granularity (Upgrade 1 regression guard)", () => {
  it("requests neighbors at the current view so module selection never merges function nodes", async () => {
    fetchMock.mockImplementation(scopedGraphHandler());

    render(<GraphWorkspace projectId="p1" analysisId="a1" project={TEST_PROJECT} />);
    const user = userEvent.setup();

    // Select the module in the default module view.
    await user.click(screen.getByTitle("Table (accessible list view)"));
    const nodesTable = await screen.findByRole("table", { name: /graph nodes/i });
    await user.click(within(nodesTable).getAllByText("app.core")[0]);

    // The neighbor request carries the module view: the backend collapses
    // the neighborhood back to module nodes, so no function-level node can
    // leak into the module-level graph.
    await waitFor(() => {
      const neighborCalls = fetchMock.mock.calls
        .map(([url]) => new URL(String(url)))
        .filter((url) => url.pathname.includes("/neighbors"));
      expect(neighborCalls.length).toBeGreaterThan(0);
      expect(neighborCalls[neighborCalls.length - 1].searchParams.get("view")).toBe(
        "module"
      );
    });
  });
});
