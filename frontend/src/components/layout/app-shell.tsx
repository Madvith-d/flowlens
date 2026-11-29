"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

import { AppSidebar } from "@/components/layout/app-sidebar";
import { AppTopbar } from "@/components/layout/app-topbar";
import { cn } from "@/lib/utils";

const COLLAPSE_STORAGE_KEY = "flowlens.sidebar-collapsed";

/**
 * Authenticated application shell: a fixed left sidebar (collapsible to
 * icon-only navigation), a sticky topbar with the route breadcrumb, and the
 * main content column. Below `lg` the sidebar becomes a slide-out drawer
 * opened from the topbar menu button — the content keeps full width.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  // Persist the collapse preference across visits.
  React.useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1");
    } catch {
      // Storage unavailable (private mode): keep the expanded default.
    }
  }, []);

  const toggleCollapsed = React.useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Preference just will not persist.
      }
      return next;
    });
  }, []);

  // Close the drawer when the route changes or Escape is pressed.
  const pathname = usePathname();
  React.useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  // Lock body scroll while the drawer is open.
  React.useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  return (
    <div className="min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col border-r bg-card transition-[width] duration-200 lg:flex",
          collapsed ? "w-16" : "w-64"
        )}
      >
        <AppSidebar collapsed={collapsed} onToggleCollapse={toggleCollapsed} />
      </aside>

      {/* Mobile slide-out drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="presentation">
          <div
            className="absolute inset-0 bg-foreground/30"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Application navigation"
            className="absolute inset-y-0 left-0 flex w-64 flex-col border-r bg-card shadow-xl"
          >
            <AppSidebar
              collapsed={false}
              mobile
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </div>
      ) : null}

      {/* Content column, offset by the sidebar width on desktop */}
      <div
        className={cn(
          "flex min-h-dvh flex-col transition-[padding] duration-200",
          collapsed ? "lg:pl-16" : "lg:pl-64"
        )}
      >
        <AppTopbar onMenuToggle={() => setMobileOpen(true)} />
        <main id="main-content" className="flex-1">
          {children}
        </main>
        <footer className="border-t px-4 py-3 sm:px-6">
          <p className="mx-auto w-full max-w-[1440px] text-xs text-muted-foreground">
            FlowLens · Static analysis assistant — results are inferred
            relationships, not runtime proof.
          </p>
        </footer>
      </div>
    </div>
  );
}
