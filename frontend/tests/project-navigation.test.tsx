import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectNavigation } from "@/components/layout/project-navigation";
import type { Project } from "@/types/api";

/**
 * UI revamp tests for the shared project navigation: identical identity on
 * every project page, active-tab highlighting from the route, preserved
 * `?analysis=` context across tabs, and the settings destination.
 */

vi.mock("next/link", () => ({
  default: ({ href, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props} />
  ),
}));

// The mocked pathname is a mock fn so each test can pick its route segment.
const usePathnameMock = vi.hoisted(() => vi.fn(() => "/projects/p1/overview"));
vi.mock("next/navigation", () => ({
  usePathname: usePathnameMock,
}));

const project: Project = {
  id: "p1",
  name: "Service A",
  source_provider: "github",
  created_at: "2025-06-01T10:00:00Z",
  updated_at: "2025-06-01T10:00:00Z",
  github_connection: {
    installation_id: 1,
    repository_id: 10,
    full_name: "acme/service-a",
    ref: "main",
    connected_at: "2025-06-01T09:00:00Z",
  },
  latest_analysis: {
    id: "a1",
    snapshot_id: "s1",
    state: "completed",
    created_at: "2025-06-02T11:00:00Z",
    graph_schema_version: "v1",
  },
};

beforeEach(() => {
  usePathnameMock.mockReturnValue("/projects/p1/overview");
});

describe("project navigation", () => {
  it("shows identity, provider, analysis status, and repository metadata", () => {
    render(<ProjectNavigation project={project} />);
    expect(screen.getByRole("heading", { name: "Service A" })).toBeInTheDocument();
    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("Analyzed")).toBeInTheDocument();
    expect(screen.getByText(/acme\/service-a · main/)).toBeInTheDocument();
  });

  it("marks the current destination active and links all destinations", () => {
    usePathnameMock.mockReturnValue("/projects/p1/graph");
    render(<ProjectNavigation project={project} />);

    const active = screen.getByRole("link", { name: "Dependency graph" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute(
      "aria-current"
    );

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      "/projects/p1/overview"
    );
    expect(screen.getByRole("link", { name: "Workspace" })).toHaveAttribute(
      "href",
      "/projects/p1/workspace"
    );
    expect(screen.getByRole("link", { name: "Change review" })).toHaveAttribute(
      "href",
      "/projects/p1/review"
    );
    // Settings opens the project detail page.
    expect(screen.getByRole("link", { name: /project settings/i })).toHaveAttribute(
      "href",
      "/projects/p1"
    );
  });

  it("preserves the analysis context across tab links", () => {
    render(<ProjectNavigation project={project} analysisId="a1" />);

    expect(screen.getByRole("link", { name: "Dependency graph" })).toHaveAttribute(
      "href",
      "/projects/p1/graph?analysis=a1"
    );
    expect(screen.getByRole("link", { name: "Change review" })).toHaveAttribute(
      "href",
      "/projects/p1/review?analysis=a1"
    );
  });

  it("falls back to the settings destination for unknown route segments", () => {
    usePathnameMock.mockReturnValue("/projects/p1");
    render(<ProjectNavigation project={project} />);
    expect(screen.getByRole("link", { name: /project settings/i })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("renders a loading skeleton until the project is available", () => {
    render(<ProjectNavigation project={null} loading />);
    expect(screen.getByLabelText(/loading project/i)).toBeInTheDocument();
  });
});
