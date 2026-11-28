import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { AnalysisOverview } from "@/features/overview/components/analysis-overview";
import type { AnalysisOverview as AnalysisOverviewData, AnalysisRun, Project, Snapshot } from "@/types/api";

/**
 * Upgrade 1 Phase 1 overview tests: rendering from real (mocked) API
 * responses — statistics, breakdown, hotspots with navigation, quality
 * section, loading/error states. No sample data inside components.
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

function overviewFixture(): AnalysisOverviewData {
  return {
    analysis_id: "a1",
    project: {
      name: "Sample Project",
      provider: "upload",
      repository: null,
      ref: null,
      commit_sha: null,
    },
    summary: {
      files: 5,
      modules: 5,
      classes: 2,
      functions: 3,
      methods: 2,
      dependencies: 7,
    },
    dependency_breakdown: { CALLS: 4, IMPORTS: 2, INHERITS: 1, REFERENCES: 0 },
    resolution: { resolved: 7, unresolved: 1, ambiguous: 0 },
    hotspots: [
      {
        node_id: "node-main",
        qualified_name: "app.main:main",
        file_path: "app/main.py",
        kind: "function",
        in_degree: 0,
        out_degree: 2,
        total_degree: 2,
      },
      {
        node_id: "node-helper",
        qualified_name: "app.service:helper",
        file_path: "app/service.py",
        kind: "function",
        in_degree: 2,
        out_degree: 0,
        total_degree: 2,
      },
    ],
    top_modules: [
      {
        node_id: "mod-service",
        qualified_name: "app.service",
        file_path: "app/service.py",
        incoming: 5,
        outgoing: 0,
        total: 5,
      },
    ],
    module_edges: [
      {
        source_module_id: "mod-main",
        target_module_id: "mod-service",
        source_qualified_name: "app.main",
        target_qualified_name: "app.service",
        dependency_count: 3,
        kinds: { CALLS: 2, IMPORTS: 1 },
      },
      {
        source_module_id: "mod-service",
        target_module_id: "mod-models",
        source_qualified_name: "app.service",
        target_qualified_name: "app.models",
        dependency_count: 1,
        kinds: { IMPORTS: 1 },
      },
    ],
    diagnostics: { syntax_errors: 0, warnings: 1 },
  };
}

function projectFixture(): Project {
  return {
    id: "p1",
    name: "Sample Project",
    source_provider: "upload",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    github_connection: null,
    latest_snapshot: null,
    latest_analysis: null,
  };
}

function analysisFixture(): AnalysisRun {
  return {
    id: "a1",
    snapshot_id: "s1",
    state: "completed_with_warnings",
    created_at: "2026-01-01T00:00:00Z",
    started_at: "2026-01-01T00:00:01Z",
    finished_at: "2026-01-01T00:00:02Z",
    flowlens_version: "0.1.0",
    graph_schema_version: "1",
    python_file_count: 5,
    symbol_count: 12,
    edge_count: 7,
  };
}

function snapshotFixture(): Snapshot {
  return {
    id: "s1",
    project_id: "p1",
    provider: "upload",
    created_at: "2026-01-01T00:00:00Z",
    content_hash: "abc123def456",
    file_count: 6,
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

function renderOverview() {
  render(
    <AnalysisOverview
      projectId="p1"
      analysisId="a1"
      project={projectFixture()}
      analysis={analysisFixture()}
      snapshot={snapshotFixture()}
    />
  );
}

describe("analysis overview", () => {
  it("renders statistics, breakdown, hotspots, and quality from the API response", async () => {
    fetchMock.mockResolvedValue(json(overviewFixture()));

    renderOverview();

    expect(await screen.findByTestId("overview-stat-files")).toHaveTextContent("5");
    expect(screen.getByTestId("overview-stat-modules")).toHaveTextContent("5");
    expect(screen.getByTestId("overview-stat-classes")).toHaveTextContent("2");
    expect(screen.getByTestId("overview-stat-functions")).toHaveTextContent("3");
    expect(screen.getByTestId("overview-stat-methods")).toHaveTextContent("2");
    expect(screen.getByTestId("overview-stat-dependencies")).toHaveTextContent("7");

    expect(screen.getByTestId("breakdown-CALLS")).toHaveTextContent("4");
    expect(screen.getByTestId("breakdown-IMPORTS")).toHaveTextContent("2");
    expect(screen.getByTestId("breakdown-INHERITS")).toHaveTextContent("1");
    expect(screen.getByTestId("breakdown-REFERENCES")).toHaveTextContent("0");

    expect(screen.getByTestId("quality-resolved")).toHaveTextContent("7");
    expect(screen.getByTestId("quality-unresolved")).toHaveTextContent("1");
    expect(screen.getByTestId("quality-ambiguous")).toHaveTextContent("0");
    expect(screen.getByTestId("quality-syntax-errors")).toHaveTextContent("0");
    expect(screen.getByTestId("quality-warnings")).toHaveTextContent("1");

    expect(screen.getByText("app.main:main")).toBeInTheDocument();
    expect(screen.getByText(/2 incoming/)).toBeInTheDocument();
    // The hotspot caveat is stated explicitly, not implied.
    expect(
      screen.getByText(/potential change-impact hotspots/i)
    ).toBeInTheDocument();
  });

  it("navigates to the dependency graph with the hotspot selected", async () => {
    fetchMock.mockResolvedValue(json(overviewFixture()));

    renderOverview();
    const user = userEvent.setup();
    const links = await screen.findAllByRole("link", { name: "View in graph" });
    expect(links[0]).toHaveAttribute(
      "href",
      "/projects/p1/graph?analysis=a1&node=node-main"
    );
  });

  it("renders the module dependency diagram with navigable module boxes", async () => {
    fetchMock.mockResolvedValue(json(overviewFixture()));

    renderOverview();
    // The diagram itself renders from the API's aggregated module edges.
    expect(await screen.findByTestId("module-dependency-diagram")).toBeInTheDocument();

    // Each module box deep-links into the module-level graph.
    const mainLink = screen.getByRole("link", {
      name: "Open app.main in the dependency graph",
    });
    expect(mainLink).toHaveAttribute(
      "href",
      "/projects/p1/graph?analysis=a1&view=module&node=mod-main"
    );
    const serviceLink = screen.getByRole("link", {
      name: "Open app.service in the dependency graph",
    });
    expect(serviceLink).toHaveAttribute(
      "href",
      "/projects/p1/graph?analysis=a1&view=module&node=mod-service"
    );

    // The accessible edge list states which module depends on which other
    // module, with the aggregated counts and kind breakdowns.
    expect(
      screen.getByText(/app\.main depends on app\.service \(3 relationships: CALLS 2, IMPORTS 1\)/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/app\.service depends on app\.models \(1 relationship: IMPORTS 1\)/i)
    ).toBeInTheDocument();
  });

  it("shows a loading skeleton and then an error state with retry", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network down"));

    renderOverview();

    expect(screen.getByLabelText("Loading analysis overview")).toBeInTheDocument();
    await screen.findByRole("alert");
    expect(
      screen.getByText(/could not load the analysis overview/i)
    ).toBeInTheDocument();

    // Retry succeeds.
    fetchMock.mockResolvedValue(json(overviewFixture()));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("overview-stat-files")).toHaveTextContent("5");
  });

  it("renders honest empty sections when the analysis found nothing", async () => {
    const empty = overviewFixture();
    empty.summary = {
      files: 0,
      modules: 0,
      classes: 0,
      functions: 0,
      methods: 0,
      dependencies: 0,
    };
    empty.hotspots = [];
    empty.top_modules = [];
    empty.module_edges = [];
    fetchMock.mockResolvedValue(json(empty));

    renderOverview();

    expect(await screen.findByText(/no cross-module relationships/i)).toBeInTheDocument();
    expect(screen.getByText(/no dependency hotspots/i)).toBeInTheDocument();
    expect(screen.getByTestId("overview-stat-dependencies")).toHaveTextContent("0");
  });
});
