"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Minimal accessible tabs (no extra dependency). The tab list renders
 * buttons with `role=tab`; the page keeps panels mounted and toggles
 * visibility, so panel state survives tab switches.
 */
export function TabsList({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border bg-card p-1",
        className
      )}
    >
      {children}
    </div>
  );
}

export function TabTrigger({
  active,
  onSelect,
  children,
  id,
  panelId,
}: {
  active: boolean;
  onSelect: () => void;
  children: React.ReactNode;
  id: string;
  /** id of the panel this tab controls. */
  panelId: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      onClick={onSelect}
      onKeyDown={(event) => {
        // Arrow-key navigation between sibling tabs.
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const tablist = event.currentTarget.parentElement;
        if (!tablist) return;
        const buttons = Array.from(tablist.querySelectorAll<HTMLButtonElement>("[role=tab]"));
        const index = buttons.indexOf(event.currentTarget);
        const delta = event.key === "ArrowLeft" ? -1 : 1;
        const next = buttons[(index + delta + buttons.length) % buttons.length];
        if (next) {
          event.preventDefault();
          next.focus();
          next.click();
        }
      }}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}

/** Panel visibility that keeps the panel mounted (state preserved). */
export function TabPanel({
  active,
  id,
  labelledby,
  children,
}: {
  active: boolean;
  id: string;
  labelledby: string;
  children: React.ReactNode;
}) {
  return (
    <section
      role="tabpanel"
      id={id}
      aria-labelledby={labelledby}
      hidden={!active}
      className="space-y-4"
    >
      {children}
    </section>
  );
}
