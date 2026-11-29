import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { githubSourceUrl } from "@/features/source-evidence/source-service";
import { SourceEvidenceDrawer } from "@/features/source-evidence/components/source-evidence-drawer";
import { GraphWorkspace } from "@/features/graph/components/graph-workspace";
import type {
  GraphEdge,
  GraphNode,
  GraphResponse,
  ImpactResult,
  Project,
  SourcePreview,
} from "@/types/api";

/** Minimal real-shaped project for the shared project navigation. */
const TEST_PROJECT: Project = {
  id: "p1",
  name: "Service A",
  source_provider: "github",
  created_at: "2025-06-01T10:00:00Z",
  updated_at: "2025-06-01T10:00:00Z",
};

/**
 * Upgrade 1, Phase 5 — source evidence tests.
 *
 * - `githubSourceUrl` unit coverage (immutable commit SHA, URL-encoded
 *   path segments, line fragments, missing provenance).
 * - Drawer behavior: bounded preview request around the evidence line,
 *   highlighted line rendering, GitHub link vs ZIP provenance, closing.
 * - Workspace wiring: the drawer opens from a node relationship and from
 *   an impact path step, and closing returns to the graph.
 *
 * All API responses are stubbed fetch responses (tests only); Cytoscape is
 * mocked because jsdom has no canvas.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/p1/graph",
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("cytoscape", () => {
  const instance = {
    elements: vi.fn(() => ({ remove: vi.fn(), removeClass: vi.fn() })),
    add: vi.fn(),
    on: vi.fn(),
    destroy: vi.fn(),
    fit: vi.fn(),
    zoom: vi.fn(() => 1),
    minZoom: vi.fn(() => 0.1),
    maxZoom: vi.fn(() => 10),
    layout: vi.fn(() => ({ run: vi.fn() })),
    getElementById: vi.fn(() => ({ addClass: vi.fn() })),
  };
  return { default: vi.fn(() => instance) };
});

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

// ----------------------------------------------------------- githubSourceUrl

describe("githubSourceUrl", () => {
  it("links to the immutable commit SHA, never a branch", () => {
    expect(
      githubSourceUrl({
        repositoryFullName: "acme/flowlens",
        commitSha: "deadbeefcafe",
        filePath: "app/services/checkout.py",
        startLine: 24,
      })
    ).toBe(
      "https://github.com/acme/flowlens/blob/deadbeefcafe/app/services/checkout.py#L24"
    );
  });

  it("URL-encodes each path segment and supports line-range fragments", () => {
    expect(
      githubSourceUrl({
        repositoryFullName: "acme/flowlens",
        commitSha: "abc123",
        filePath: "pkg/weird name/file.py",
        startLine: 10,
        endLine: 12,
      })
    ).toBe("https://github.com/acme/flowlens/blob/abc123/pkg/weird%20name/file.py#L10-L12");
  });

  it("returns null when provenance is incomplete (e.g. ZIP uploads)", () => {
    expect(
      githubSourceUrl({
        repositoryFullName: "acme/flowlens",
        commitSha: "",
        filePath: "app/core.py",
        startLine: 1,
      })
    ).toBeNull();
  });
});

// ------------------------------------------------------------------- drawer

function sourcePreview(
  filePath: string,
  startLine: number,
  endLine: number,
  highlightLines: number[]
): SourcePreview {
  const lines = Array.from({ length: endLine - startLine + 1 }, (_, index) => ({
    line_number: startLine + index,
    content:
      startLine + index === highlightLines[0]
        ? "    total = calculate_total(cart)"
        : "# surrounding context",
  }));
  return {
    analysis_id: "a1",
    file_path: filePath,
    start_line: startLine,
    end_line: endLine,
    total_lines: 120,
    highlight_lines: highlightLines,
    lines,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function drawerSetup(
  target: { file_path: string; line?: number; kind?: string; confidence?: string },
  preview: SourcePreview
) {
  fetchMock.mockImplementation(async (url: string | URL) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/source")) return json(preview);
    throw new Error(`unexpected request: ${parsed.pathname}`);
  });
  render(
    <SourceEvidenceDrawer
      open
      target={target}
      analysisId="a1"
      githubProvenance={null}
      onClose={() => {}}
    />
  );
  return { fetchMock };
}

describe("source evidence drawer", () => {
  it("requests a bounded window around the evidence line and highlights it", async () => {
    const { fetchMock } = drawerSetup(
      { file_path: "app/services/checkout.py", line: 24, kind: "CALLS", confidence: "high" },
      sourcePreview("app/services/checkout.py", 16, 32, [24])
    );

    await screen.findByRole("dialog");
    await screen.findByTestId("source-line-24");

    // The request is bounded: 8 context lines around line 24, plus highlight.
    const sourceCall = fetchMock.mock.calls
      .map(([url]) => new URL(String(url)))
      .find((url) => url.pathname.endsWith("/source"));
    expect(sourceCall).toBeDefined();
    expect(sourceCall!.searchParams.get("file_path")).toBe("app/services/checkout.py");
    expect(sourceCall!.searchParams.get("start_line")).toBe("16");
    expect(sourceCall!.searchParams.get("end_line")).toBe("32");
    expect(sourceCall!.searchParams.get("highlight_line")).toBe("24");

    // Header shows the file:line and the relationship badges.
    expect(screen.getByTestId("source-evidence-file").textContent).toBe(
      "app/services/checkout.py:24"
    );
    expect(screen.getByText("CALLS")).toBeInTheDocument();
    expect(screen.getByText("high confidence")).toBeInTheDocument();

    // The evidence line is the highlighted one and carries accessible meaning.
    expect(screen.getByText("(evidence line)")).toBeInTheDocument();
    expect(screen.getByTestId("source-line-24").textContent).toContain(
      "total = calculate_total(cart)"
    );
  });

  it("links to the exact commit and line on GitHub when provenance is available", async () => {
    fetchMock.mockImplementation(async (url: string | URL) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith("/source")) {
        return json(sourcePreview("pkg/weird name.py", 10, 12, [10]));
      }
      throw new Error(`unexpected request: ${parsed.pathname}`);
    });

    render(
      <SourceEvidenceDrawer
        open
        target={{ file_path: "pkg/weird name.py", line: 10, kind: "CALLS", confidence: "high" }}
        analysisId="a1"
        githubProvenance={{ full_name: "acme/flowlens", commit_sha: "deadbeefcafe" }}
        onClose={() => {}}
      />
    );

    const link = await screen.findByRole("link", { name: /view on github/i });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/acme/flowlens/blob/deadbeefcafe/pkg/weird%20name.py#L10"
    );
  });

  it("explains that ZIP uploads have no GitHub link", async () => {
    drawerSetup(
      { file_path: "app/core.py", line: 3, kind: "IMPORTS", confidence: "high" },
      sourcePreview("app/core.py", 1, 11, [3])
    );

    expect(
      await screen.findByText(/This snapshot came from a ZIP upload, so no GitHub link/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /view on github/i })).not.toBeInTheDocument();
  });

  it("shows a stable error when the file is not part of the snapshot", async () => {
    fetchMock.mockImplementation(async () =>
      json(
        {
          error: {
            code: "SOURCE_FILE_NOT_FOUND",
            message: "The requested file is not part of this analysis snapshot.",
          },
        },
        404
      )
    );

    render(
      <SourceEvidenceDrawer
        open
        target={{ file_path: "missing.py", line: 1, kind: "CALLS" }}
        analysisId="a1"
        githubProvenance={null}
        onClose={() => {}}
      />
    );

    expect(
      await screen.findByText(
        /This file is not part of the analyzed snapshot \(or is no longer available\)/i
      )
    ).toBeInTheDocument();
  });

  it("closing the drawer returns to the previous context", async () => {
    const onClose = vi.fn();
    fetchMock.mockImplementation(async (url: string | URL) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith("/source")) {
        return json(sourcePreview("app/core.py", 1, 11, [3]));
      }
      throw new Error(`unexpected request: ${parsed.pathname}`);
    });

    render(
      <SourceEvidenceDrawer
        open
        target={{ file_path: "app/core.py", line: 3, kind: "CALLS", confidence: "high" }}
        analysisId="a1"
        githubProvenance={null}
        onClose={onClose}
      />
    );

    await screen.findByTestId("source-line-3");
    await userEvent.setup().click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).toHaveBeenCalled();
  });
});

// --------------------------------------------------------- workspace wiring

function node(id: string, overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    kind: "function",
    name: id,
    qualified_name: `app:${id}`,
    file_path: "app/mod.py",
    location: { start_line: 1, end_line: 9 },
    parent_id: null,
    ...overrides,
  };
}

function edge(id: string, source: string, target: string): GraphEdge {
  return {
    id,
    source,
    target,
    kind: "CALLS",
    confidence: "high",
    resolver: "ast-lexical",
    evidence: [{ file_path: "app/api.py", line: 12, column: 4, expression: "load_data()" }],
  };
}

const target = node("n1", { qualified_name: "app.core:load_data" });
const caller = node("n2", { qualified_name: "app.api:handler" });

function workspaceHandler(
  impact: ImpactResult,
  preview: SourcePreview,
  provenance: { full_name: string; commit_sha: string } | null
) {
  return async (url: string | URL) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/api/v1/analyses/a1") {
      return json({
        id: "a1",
        snapshot_id: "s1",
        state: "completed",
        created_at: "2026-02-01T10:00:00Z",
        graph_schema_version: "v2",
      });
    }
    if (parsed.pathname === "/api/v1/projects/p1/snapshots") {
      return json({
        items: [
          {
            id: "s1",
            project_id: "p1",
            provider: provenance ? "github" : "zip",
            created_at: "2026-02-01T09:00:00Z",
            content_hash: "hash",
            github_provenance: provenance
              ? {
                  repository_id: 1,
                  full_name: provenance.full_name,
                  ref: "main",
                  commit_sha: provenance.commit_sha,
                }
              : null,
          },
        ],
        pagination: { page: 1, per_page: 100, total: 1 },
      });
    }
    if (parsed.pathname.endsWith("/graph")) {
      return json({
        analysis_id: "a1",
        view: "function",
        nodes: [target, caller],
        edges: [edge("e1", "n2", "n1")],
        truncated: false,
      } satisfies GraphResponse);
    }
    const nodeMatch = parsed.pathname.match(/^\/api\/v1\/analyses\/a1\/nodes\/([^/]+)$/);
    if (nodeMatch) {
      const id = decodeURIComponent(nodeMatch[1]);
      const found = [target, caller].find((n) => n.id === id);
      return json(found ?? node(id));
    }
    if (parsed.pathname.endsWith("/neighbors")) {
      return json({ analysis_id: "a1", view: "function", nodes: [], edges: [], truncated: false });
    }
    if (parsed.pathname.endsWith("/impact")) {
      return json(impact);
    }
    if (parsed.pathname.endsWith("/symbols")) {
      return json({ items: [], pagination: { page: 1, per_page: 10, total: 0 } });
    }
    if (parsed.pathname.endsWith("/source")) {
      return json(preview);
    }
    throw new Error(`unexpected request: ${parsed.pathname}`);
  };
}

describe("source evidence workspace wiring", () => {
  it("opens the drawer from a node relationship and closes back to the graph", async () => {
    fetchMock.mockImplementation(
      workspaceHandler(
        { analysis_id: "a1" } as unknown as ImpactResult,
        sourcePreview("app/api.py", 4, 20, [12]),
        null
      )
    );

    render(<GraphWorkspace projectId="p1" analysisId="a1" project={TEST_PROJECT} />);
    const user = userEvent.setup();

    // Select n1 via the accessible table view.
    await user.click(screen.getByTitle("Table (accessible list view)"));
    const nodesTable = await screen.findByRole("table", { name: /graph nodes/i });
    await user.click(within(nodesTable).getByText("app.core:load_data"));

    // The caller relationship offers source evidence for its stored location.
    const viewSource = await screen.findByRole("button", {
      name: /view source/i,
    });
    await user.click(viewSource);

    await screen.findByRole("dialog");
    await screen.findByTestId("source-line-12");
    expect(screen.getByTestId("source-evidence-file").textContent).toBe("app/api.py:12");

    // Close returns to the graph context (the dialog unmounts, graph stays).
    await user.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("table", { name: /graph nodes/i })).toBeInTheDocument();
  });

  it("opens the drawer from an impact path step and links to the commit on GitHub", async () => {
    const impact: ImpactResult = {
      analysis_id: "a1",
      targets: [{ node_id: "n1", qualified_name: "app.core:load_data" }],
      direction: "upstream",
      max_depth: 3,
      impacted: [
        {
          node_id: "n2",
          kind: "function",
          qualified_name: "app.api:handler",
          direct: true,
          min_hops: 1,
          paths: [
            {
              edges: ["e1"],
              steps: [
                {
                  source_id: "n2",
                  source_name: "handler",
                  target_id: "n1",
                  target_name: "load_data",
                  kind: "CALLS",
                  file_path: "app/api.py",
                  line: 12,
                  column: 4,
                  expression: "load_data()",
                  confidence: "high",
                  resolver: "ast-lexical",
                },
              ],
            },
          ],
          attributed_to: ["n1"],
        },
      ],
      truncated: false,
      risk: {
        score: 10,
        version: "risk-model-v1",
        coverage_included: false,
        factors: [],
        caveats: [],
      },
      warnings: [],
    };

    fetchMock.mockImplementation(
      workspaceHandler(impact, sourcePreview("app/api.py", 4, 20, [12]), {
        full_name: "acme/flowlens",
        commit_sha: "deadbeefcafe",
      })
    );

    render(<GraphWorkspace projectId="p1" analysisId="a1" project={TEST_PROJECT} />);
    const user = userEvent.setup();

    await user.click(screen.getByTitle("Table (accessible list view)"));
    const nodesTable = await screen.findByRole("table", { name: /graph nodes/i });
    await user.click(within(nodesTable).getByText("app.core:load_data"));

    // The impact controls live behind the side panel's Impact tab.
    await user.click(screen.getByRole("tab", { name: "Impact" }));

    // Add the selected node as an impact target and run upstream analysis.
    await user.click(screen.getByRole("button", { name: /add .*app\.core:load_data.* as target/i }));
    await user.click(screen.getByRole("button", { name: /run impact analysis/i }));

    // Path details appear once the impacted row is selected in the graph.
    const impactTable = await screen.findByRole("table", {
      name: /impacted symbols with direct or indirect status/i,
    });
    await user.click(
      within(impactTable).getAllByRole("button", { name: /select in graph/i })[0]
    );

    // The path step's source location button opens the drawer.
    const stepLocation = await screen.findByRole("button", {
      name: "app/api.py:12",
    });
    await user.click(stepLocation);

    await screen.findByRole("dialog");
    await screen.findByTestId("source-line-12");
    const githubLink = screen.getByRole("link", { name: /view on github/i });
    expect(githubLink.getAttribute("href")).toBe(
      "https://github.com/acme/flowlens/blob/deadbeefcafe/app/api.py#L12"
    );
  });
});
