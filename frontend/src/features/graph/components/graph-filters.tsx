"use client";

import * as React from "react";
import { SlidersHorizontal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { EdgeKind, GraphView, NodeKind } from "@/types/api";

/**
 * Graph filter controls. Everything maps 1:1 to documented query parameters
 * of `GET /api/v1/analyses/{analysis_id}/graph` — the server applies the
 * filtering; the client never trims or hides server results itself.
 *
 * The default sends no node/edge kind filters (backend default: all kinds).
 */

const NODE_KIND_OPTIONS: ReadonlyArray<NodeKind> = ["module", "class", "function", "method"];
const EDGE_KIND_OPTIONS: ReadonlyArray<EdgeKind> = ["CALLS", "IMPORTS", "INHERITS", "REFERENCES", "CONTAINS"];
const LIMIT_OPTIONS = [100, 500, 1000, 2000] as const;

export interface GraphFilterState {
  view: GraphView;
  nodeKinds: readonly NodeKind[];
  edgeKinds: readonly EdgeKind[];
  limit: number;
  /** Optional scope (Upgrade 1): focus symbol of a scoped graph request. */
  focusNodeId?: string | null;
}

export const DEFAULT_GRAPH_FILTERS: GraphFilterState = {
  // Module-first (Upgrade 1, Phase 2): users start at the broad repository
  // structure and drill into modules and classes from there.
  view: "module",
  nodeKinds: [],
  edgeKinds: [],
  limit: 500,
};

/** Number of non-default kind filters active (for the toolbar badge). */
export function activeFilterCount(filters: GraphFilterState): number {
  return filters.nodeKinds.length + filters.edgeKinds.length + (filters.limit !== DEFAULT_GRAPH_FILTERS.limit ? 1 : 0);
}

/** Segmented view-level control (module → class → function) for the toolbar. */
export function GraphViewControl({
  value,
  onChange,
}: {
  value: GraphView;
  onChange: (view: GraphView) => void;
}) {
  const options: ReadonlyArray<{ value: GraphView; label: string; title: string }> = [
    { value: "module", label: "Module", title: "Module-level nodes (default starting level)" },
    { value: "class", label: "Class", title: "Classes and their relations" },
    { value: "function", label: "Function", title: "Functions, methods, and their relations" },
  ];
  return (
    <div
      role="group"
      aria-label="View level"
      className="inline-flex shrink-0 items-center gap-0.5 rounded-md border bg-muted/50 p-0.5"
    >
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-8 rounded-[5px] px-3 text-sm font-medium transition-colors",
              active
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Collapsible filters panel: node kinds, edge kinds, and the node limit.
 * Rendered below the toolbar only while the filters disclosure is open.
 */
export function GraphFiltersPanel({
  filters,
  onChange,
}: {
  filters: GraphFilterState;
  onChange: (next: GraphFilterState) => void;
}) {
  const toggleKind = <T extends string>(list: readonly T[], kind: T): readonly T[] =>
    list.includes(kind) ? list.filter((item) => item !== kind) : [...list, kind];

  return (
    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
      <fieldset>
        <legend className="text-sm font-medium">Node kinds</legend>
        <p className="mt-0.5 text-xs text-muted-foreground">Empty selection shows all kinds.</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
          {NODE_KIND_OPTIONS.map((kind) => (
            <label key={kind} className="flex cursor-pointer items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={filters.nodeKinds.includes(kind)}
                onChange={() => onChange({ ...filters, nodeKinds: toggleKind(filters.nodeKinds, kind) })}
              />
              {kind}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium">Edge kinds</legend>
        <p className="mt-0.5 text-xs text-muted-foreground">
          CONTAINS is structural containment, not a dependency.
        </p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
          {EDGE_KIND_OPTIONS.map((kind) => (
            <label key={kind} className="flex cursor-pointer items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={filters.edgeKinds.includes(kind)}
                onChange={() => onChange({ ...filters, edgeKinds: toggleKind(filters.edgeKinds, kind) })}
              />
              {kind}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor="graph-limit" className="text-sm font-medium">
          Node limit
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          The server never returns more nodes than this bound.
        </p>
        <select
          id="graph-limit"
          className="mt-2 h-8 w-full max-w-40 rounded-md border border-input bg-card px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          value={filters.limit}
          onChange={(event) => onChange({ ...filters, limit: Number(event.target.value) })}
        >
          {LIMIT_OPTIONS.map((limit) => (
            <option key={limit} value={limit}>
              {limit} nodes
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Toolbar trigger for the filters disclosure with an active-filter count. */
export function GraphFiltersButton({
  open,
  activeCount,
  onToggle,
}: {
  open: boolean;
  activeCount: number;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-expanded={open}
      aria-controls="graph-filters-panel"
      onClick={onToggle}
    >
      <SlidersHorizontal aria-hidden="true" className="size-4" />
      Filters
      {activeCount > 0 ? (
        <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
          {activeCount}
        </Badge>
      ) : null}
    </Button>
  );
}
