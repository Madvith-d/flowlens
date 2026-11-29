import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "@/components/layout/app-shell";

/**
 * UI revamp tests for the authenticated application shell: sidebar
 * navigation destinations, the collapse behavior, and the mobile drawer.
 * Data comes from mocked API responses (tests only).
 */

vi.mock("next/link", () => ({
  default: ({ href, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props} />
  ),
}));

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace }),
}));

vi.mock("@/features/auth/session-provider", () => ({
  useSession: () => ({
    status: "authenticated",
    user: { github_login: "octo-dev", avatar_url: null },
    loginReason: null,
    error: null,
    refresh: vi.fn(),
    logout: vi.fn(),
  }),
}));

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

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderShell() {
  return render(
    <AppShell>
      <main>Page content</main>
    </AppShell>
  );
}

describe("application shell", () => {
  it("renders workspace navigation, recent projects, and settings", async () => {
    fetchMock.mockResolvedValue(
      json({
        items: [
          {
            id: "p1",
            name: "Service A",
            source_provider: "github",
            created_at: "2025-06-01T10:00:00Z",
            updated_at: "2025-06-01T10:00:00Z",
          },
        ],
        pagination: { page: 1, per_page: 5, total: 1 },
      })
    );

    renderShell();

    // Workspace destinations that actually exist as routes.
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard"
    );
    expect(screen.getByRole("link", { name: "New project" })).toHaveAttribute(
      "href",
      "/projects/new"
    );
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings"
    );
    // Recent projects come from the real API response.
    expect(await screen.findByRole("link", { name: "Service A" })).toHaveAttribute(
      "href",
      "/projects/p1/overview"
    );
    // The account menu identifies the signed-in user.
    expect(
      screen.getByRole("button", { name: /account menu for octo-dev/i })
    ).toBeInTheDocument();
    // Main content renders inside the shell.
    expect(screen.getByText("Page content")).toBeInTheDocument();
  });

  it("collapses to icon-only navigation with tooltips and expands back", async () => {
    fetchMock.mockResolvedValue(
      json({ items: [], pagination: { page: 1, per_page: 5, total: 0 } })
    );

    renderShell();
    const user = userEvent.setup();

    const collapse = screen.getByRole("button", { name: /collapse sidebar/i });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    await user.click(collapse);

    // Collapsed: the toggle reports expansion available; links carry their
    // label as a tooltip.
    const expand = screen.getByRole("button", { name: /expand sidebar/i });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    // Collapsed links carry their label as a tooltip.
    const dashboard = screen.getByRole("link", { name: "Dashboard" });
    expect(dashboard).toHaveAttribute("data-tip", "Dashboard");

    await user.click(expand);
    expect(
      screen.getByRole("button", { name: /collapse sidebar/i })
    ).toHaveAttribute("aria-expanded", "true");
    // The collapse preference persists.
    expect(window.localStorage.getItem("flowlens.sidebar-collapsed")).toBe("0");
  });

  it("opens the mobile navigation drawer from the topbar and closes it", async () => {
    fetchMock.mockResolvedValue(
      json({ items: [], pagination: { page: 1, per_page: 5, total: 0 } })
    );

    renderShell();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /open navigation menu/i }));
    const drawer = screen.getByRole("dialog", { name: /application navigation/i });
    expect(within(drawer).getByRole("link", { name: "Dashboard" })).toBeInTheDocument();

    // Escape closes the drawer without losing the page.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /application navigation/i })
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("Page content")).toBeInTheDocument();
  });
});
