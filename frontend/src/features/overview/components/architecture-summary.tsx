"use client";

import { Boxes } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import type { AnalysisOverview, OverviewModuleEdge } from "@/types/api";

/**
 * Section C — architecture summary. A compact, interactive module dependency
 * diagram built from the backend's aggregated cross-module relationships
 * (`module_edges`): every arrow shows which module depends on which other
 * module, with the aggregated relationship count and kind breakdown. Every
 * module box opens that module in the dependency graph. Internal
 * (same-module) relationships are excluded by the backend.
 *
 * The layout is deterministic (left-to-right by dependency level, then by
 * name) and cycle-safe: modules in import cycles are placed in the final
 * column. No positioning library is introduced for this bounded summary.
 */

const BOX_WIDTH = 150;
const BOX_HEIGHT = 30;
const COLUMN_GAP = 100;
const ROW_GAP = 46;
const PADDING = 24;

interface ModuleNode {
  id: string;
  name: string;
  shortName: string;
  x: number;
  y: number;
}

interface PositionedEdge {
  key: string;
  path: string;
  labelX: number;
  labelY: number;
  count: number;
  kindText: string;
}

function shortNameOf(qualifiedName: string): string {
  const parts = qualifiedName.split(".");
  return parts[parts.length - 1] || qualifiedName;
}

function layoutModuleGraph(edges: readonly OverviewModuleEdge[]): {
  nodes: ModuleNode[];
  width: number;
  height: number;
} {
  const names = new Map<string, string>();
  for (const edge of edges) {
    names.set(edge.source_module_id, edge.source_qualified_name);
    names.set(edge.target_module_id, edge.target_qualified_name);
  }
  const nodeIds = [...names.keys()].sort((a, b) =>
    (names.get(a) ?? "").localeCompare(names.get(b) ?? "")
  );

  // Kahn levels: cycle-safe dependency ranking (cycle members → last column).
  const indegree = new Map<string, number>(nodeIds.map((id) => [id, 0]));
  const outgoing = new Map<string, Set<string>>(nodeIds.map((id) => [id, new Set()]));
  for (const edge of edges) {
    outgoing.get(edge.source_module_id)?.add(edge.target_module_id);
    indegree.set(
      edge.target_module_id,
      (indegree.get(edge.target_module_id) ?? 0) + 1
    );
  }
  const rank = new Map<string, number>();
  let level = 0;
  let frontier = nodeIds.filter((id) => (indegree.get(id) ?? 0) === 0);
  while (frontier.length > 0) {
    for (const id of frontier) rank.set(id, level);
    const next = new Set<string>();
    for (const id of frontier) {
      for (const target of outgoing.get(id) ?? []) {
        const remaining = (indegree.get(target) ?? 0) - 1;
        indegree.set(target, remaining);
        if (remaining === 0) next.add(target);
      }
    }
    frontier = [...next];
    level += 1;
  }
  const cyclicLevel = level;
  for (const id of nodeIds) if (!rank.has(id)) rank.set(id, cyclicLevel);

  // Columns by level; within a column, deterministic by name.
  const levels = [...new Set(nodeIds.map((id) => rank.get(id) ?? 0))].sort(
    (a, b) => a - b
  );
  const columnOf = new Map(levels.map((level_, index) => [level_, index]));
  const byColumn = new Map<number, string[]>();
  for (const id of nodeIds) {
    const column = columnOf.get(rank.get(id) ?? 0) ?? 0;
    const rows = byColumn.get(column) ?? [];
    rows.push(id);
    byColumn.set(column, rows);
  }
  const position = new Map<string, { x: number; y: number }>();
  for (const [column, rows] of byColumn) {
    rows.forEach((id, row) => {
      position.set(id, {
        x: PADDING + column * (BOX_WIDTH + COLUMN_GAP),
        y: PADDING + row * (BOX_HEIGHT + ROW_GAP),
      });
    });
  }

  const nodes: ModuleNode[] = nodeIds.map((id) => ({
    id,
    name: names.get(id) ?? id,
    shortName: shortNameOf(names.get(id) ?? id),
    x: position.get(id)?.x ?? PADDING,
    y: position.get(id)?.y ?? PADDING,
  }));

  const columnCount = byColumn.size;
  const maxRows = Math.max(1, ...[...byColumn.values()].map((rows) => rows.length));
  return {
    nodes,
    width: PADDING * 2 + columnCount * BOX_WIDTH + (columnCount - 1) * COLUMN_GAP,
    height: PADDING * 2 + maxRows * BOX_HEIGHT + (maxRows - 1) * ROW_GAP,
  };
}

function positionEdges(
  edges: readonly OverviewModuleEdge[],
  nodes: readonly ModuleNode[]
): PositionedEdge[] {
  const at = new Map(nodes.map((node) => [node.id, node]));
  return edges.map((edge) => {
    const source = at.get(edge.source_module_id);
    const target = at.get(edge.target_module_id);
    // Both endpoints always exist: module_edges are aggregated pairs.
    const x1 = (source?.x ?? PADDING) + BOX_WIDTH;
    const y1 = (source?.y ?? PADDING) + BOX_HEIGHT / 2;
    const x2 = target?.x ?? PADDING;
    const y2 = (target?.y ?? PADDING) + BOX_HEIGHT / 2;
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const bend = COLUMN_GAP / 2;
    return {
      key: `${edge.source_module_id}-${edge.target_module_id}`,
      path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`,
      labelX: midX,
      labelY: midY,
      count: edge.dependency_count,
      kindText: Object.entries(edge.kinds)
        .map(([kind, count]) => `${kind} ${count}`)
        .join(", "),
    };
  });
}

export function ArchitectureSummary({
  projectId,
  analysisId,
  moduleEdges,
}: {
  projectId: string;
  analysisId: string;
  moduleEdges: AnalysisOverview["module_edges"];
}) {
  return (
    <section aria-labelledby="overview-architecture">
      <Card>
        <CardHeader>
          <CardTitle id="overview-architecture" className="flex items-center gap-2">
            <Boxes aria-hidden="true" className="size-5" />
            Architecture summary
          </CardTitle>
          <CardDescription>
            Which module depends on which other module — aggregated from real
            cross-module dependency relationships (internal relationships excluded).
            Each arrow carries the relationship count and kind breakdown; select a
            module to open it in the dependency graph.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {moduleEdges.length === 0 ? (
            <EmptyState
              title="No cross-module relationships"
              description="This analysis found no dependency relationships between different modules."
            />
          ) : (
            (() => {
              const { nodes, width, height } = layoutModuleGraph(moduleEdges);
              const positioned = positionEdges(moduleEdges, nodes);
              return (
                <div className="space-y-3">
                  <div className="overflow-x-auto rounded-md border bg-muted/30">
                    <svg
                      role="img"
                      aria-label="Module dependency diagram"
                      data-testid="module-dependency-diagram"
                      width={width}
                      height={height}
                      viewBox={`0 0 ${width} ${height}`}
                      className="block"
                    >
                      <defs>
                        <marker
                          id="module-arrow"
                          viewBox="0 0 10 10"
                          refX="9"
                          refY="5"
                          markerWidth="7"
                          markerHeight="7"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 0 L 10 5 L 0 10 z" className="fill-muted-foreground" />
                        </marker>
                      </defs>
                      {positioned.map((edge) => (
                        <g key={edge.key}>
                          <path
                            d={edge.path}
                            fill="none"
                            markerEnd="url(#module-arrow)"
                            className="stroke-muted-foreground/60"
                            strokeWidth={1.5}
                          >
                            <title>{edge.kindText}</title>
                          </path>
                          <text
                            x={edge.labelX}
                            y={edge.labelY - 4}
                            textAnchor="middle"
                            className="fill-muted-foreground text-[10px]"
                          >
                            {edge.count}
                          </text>
                        </g>
                      ))}
                      {nodes.map((node) => (
                        <a
                          key={node.id}
                          href={`/projects/${projectId}/graph?analysis=${analysisId}&view=module&node=${encodeURIComponent(node.id)}`}
                          aria-label={`Open ${node.name} in the dependency graph`}
                          className="cursor-pointer"
                        >
                          <rect
                            x={node.x}
                            y={node.y}
                            width={BOX_WIDTH}
                            height={BOX_HEIGHT}
                            rx={6}
                            className="fill-background stroke-foreground/30 transition-colors hover:stroke-foreground"
                          />
                          <text
                            x={node.x + BOX_WIDTH / 2}
                            y={node.y + BOX_HEIGHT / 2 + 4}
                            textAnchor="middle"
                            className="fill-foreground text-[11px]"
                          >
                            {node.shortName}
                            <title>{node.name}</title>
                          </text>
                        </a>
                      ))}
                    </svg>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Arrows read source → target: the source module depends on the
                    target module. Numbers are aggregated cross-module relationships
                    (bounded to the top 50 module pairs). Hover an arrow for its
                    kind breakdown.
                  </p>
                  {/* Accessible edge list for screen readers. */}
                  <ul className="sr-only" aria-label="Cross-module dependency relationships">
                    {moduleEdges.map((edge) => (
                      <li key={`${edge.source_module_id}-${edge.target_module_id}`}>
                        {edge.source_qualified_name} depends on{" "}
                        {edge.target_qualified_name} ({edge.dependency_count}{" "}
                        relationship{edge.dependency_count === 1 ? "" : "s"}:{" "}
                        {Object.entries(edge.kinds)
                          .map(([kind, count]) => `${kind} ${count}`)
                          .join(", ")}
                        )
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()
          )}
        </CardContent>
      </Card>
    </section>
  );
}
