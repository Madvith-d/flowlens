"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Network, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsync } from "@/lib/use-async";
import { getGraph, getNode, getNodeNeighbors, graphLoadError } from "@/features/graph/graph-service";
import {
  DEFAULT_GRAPH_FILTERS,
  GraphFilters as GraphFilterControls,
  type GraphFilterState,
} from "@/features/graph/components/graph-filters";
import { GraphCanvas } from "@/features/graph/components/graph-canvas";
import { GraphLegend } from "@/features/graph/components/graph-legend";
import { GraphListView } from "@/features/graph/components/graph-list-view";
import { GraphSearch } from "@/features/graph/components/graph-search";
import {
  EdgeDetailsPanel,
  NodeDetailsPanel,
} from "@/features/graph/components/node-details-panel";
import { ImpactPanel } from "@/features/impact/components/impact-panel";
import type { ImpactHighlight } from "@/features/impact/impact-service";
import { getAnalysis } from "@/features/analysis/analysis-service";
import { listSnapshots } from "@/features/projects/projects-service";
import { SourceEvidenceDrawer } from "@/features/source-evidence/components/source-evidence-drawer";
import type { SourceEvidenceTarget } from "@/features/source-evidence/components/source-evidence-drawer";
import type {
  GraphEdge,
  GraphNode,
  GraphResponse,
  GraphView,
  ImpactDirection,
} from "@/types/api";

/**
 * Interactive dependency graph workspace (Phase 5B; scoped navigation in
 * Upgrade 1, Phase 2).
 *
 * Everything rendered comes from the graph endpoint group in the contract:
 * the filtered graph, node detail, and bounded neighbor expansion. The base
 * graph is always a bounded server response (`truncated` respected); neighbor
 * expansions are merged additively into the visible graph. No edge, metric,
 * or neighbor is invented client-side.
 *
 * Progressive navigation: users start at module level, drill into modules
 * (class view) and classes (function view), and move back through
 * breadcrumbs without losing the repository context. The scoped requests use
 * the backend `focus_node_id` parameter; the served scope is the server's.
 */
export function GraphWorkspace({
  projectId,
  analysisId,
  projectName,
  initialView,
  initialSelectedNodeId,
}: {
  projectId: string;
  analysisId: string;
  projectName: string;
  /** Initial view level (e.g. from a `?view=` link); defaults to module. */
  initialView?: GraphView;
  /** Node to select once the workspace mounts (e.g. from a `?node=` link). */
  initialSelectedNodeId?: string | null;
}) {
  const [filters, setFilters] = React.useState<GraphFilterState>({
    ...DEFAULT_GRAPH_FILTERS,
    view: initialView ?? DEFAULT_GRAPH_FILTERS.view,
  });

  // Scope trail for progressive navigation (breadcrumbs + back action).
  const [scopeTrail, setScopeTrail] = React.useState<ScopeStep[]>([
    { view: filters.view, focusNodeId: null, label: "Repository" },
  ]);

  // Additive neighbor-expansion data merged on top of the server-filtered
  // base graph. Reset whenever the base request changes.
  const [extraNodes, setExtraNodes] = React.useState<GraphNode[]>([]);
  const [extraEdges, setExtraEdges] = React.useState<GraphEdge[]>([]);
  const [expandedTruncated, setExpandedTruncated] = React.useState(false);

  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = React.useState<string | null>(null);
  const [displayMode, setDisplayMode] = React.useState<"canvas" | "table">("canvas");
  const [drillBusy, setDrillBusy] = React.useState(false);
  const [drillError, setDrillError] = React.useState<string | null>(null);

  // ---- source evidence drawer (Upgrade 1, Phase 5) --------------------------
  const [sourceTarget, setSourceTarget] = React.useState<SourceEvidenceTarget | null>(null);
  const [sourceOpen, setSourceOpen] = React.useState(false);
  const handleSelectSource = React.useCallback((evidence: SourceEvidenceTarget) => {
    setSourceTarget(evidence);
    setSourceOpen(true);
  }, []);

  // Provenance for the "View on GitHub" link: the analysis run identifies the
  // snapshot, and the snapshot carries the immutable commit SHA. ZIP imports
  // have no provenance, so the drawer explains that instead of a dead link.
  const analysisRun = useAsync(() => getAnalysis(analysisId), [analysisId]);
  const snapshots = useAsync(
    () => listSnapshots(projectId, { page: 1, perPage: 100 }),
    [projectId]
  );
  const githubProvenance = React.useMemo(() => {
    const snapshotId = analysisRun.data?.snapshot_id;
    if (!snapshotId || !snapshots.data) return null;
    const snapshot = snapshots.data.items.find((item) => item.id === snapshotId);
    const provenance = snapshot?.github_provenance;
    return provenance ? { full_name: provenance.full_name, commit_sha: provenance.commit_sha } : null;
  }, [analysisRun.data, snapshots.data]);


  const filterKey = [
    filters.view,
    [...filters.nodeKinds].sort().join(","),
    [...filters.edgeKinds].sort().join(","),
    filters.limit,
    filters.focusNodeId ?? "",
  ].join("|");

  const base = useAsync(
    async () => {
      try {
        return await getGraph(analysisId, {
          view: filters.view,
          nodeKinds: filters.nodeKinds,
          edgeKinds: filters.edgeKinds,
          limit: filters.limit,
          focusNodeId: filters.focusNodeId ?? undefined,
        });
      } catch (cause) {
        // Wrap so `useAsync` surfaces the graph-specific message
        // (e.g. ANALYSIS_NOT_READY) instead of the generic one.
        throw new Error(graphLoadError(cause));
      }
    },
    // Refetch is driven by `filterKey` (useAsync ignores loader identity).
    [analysisId, filterKey]
  );

  // A new base request invalidates merged expansions. The selection is kept
  // across scope/filter changes (progressive navigation must not lose it);
  // a different analysis resets everything.
  React.useEffect(() => {
    setExtraNodes([]);
    setExtraEdges([]);
    setExpandedTruncated(false);
    setSelectedEdgeId(null);
  }, [analysisId, filterKey]);
  React.useEffect(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setScopeTrail([{ view: initialView ?? DEFAULT_GRAPH_FILTERS.view, focusNodeId: null, label: "Repository" }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisId]);

  // Initial deep-link selection (e.g. hotspot navigation from the overview).
  React.useEffect(() => {
    if (initialSelectedNodeId) setSelectedNodeId(initialSelectedNodeId);
  }, [initialSelectedNodeId]);

  // ---- scope navigation --------------------------------------------------
  const applyScopeStep = React.useCallback((step: ScopeStep) => {
    setScopeTrail((trail) => {
      // The trail never repeats the same scope twice in a row.
      const next = [...trail];
      while (next.length > 1 && next[next.length - 1].focusNodeId === step.focusNodeId && next[next.length - 1].view === step.view) {
        next.pop();
      }
      next.push(step);
      return next;
    });
    setFilters((current) => ({ ...current, view: step.view, focusNodeId: step.focusNodeId }));
  }, []);

  const handleFilterChange = React.useCallback(
    (next: GraphFilterState) => {
      if (next.view !== filters.view) {
        // A manual view switch always starts from that view's top level.
        setFilters({ ...next, focusNodeId: null });
        setScopeTrail([{ view: next.view, focusNodeId: null, label: "Repository" }]);
        return;
      }
      setFilters(next);
    },
    [filters.view]
  );

  /** Drill into the selected module (class view) or class (function view). */
  const drillIntoSelected = async () => {
    if (!selectedNodeId || drillBusy) return;
    const node = nodeById.get(selectedNodeId);
    if (!node || (node.kind !== "module" && node.kind !== "class")) return;
    setDrillBusy(true);
    setDrillError(null);
    try {
      let nextView: GraphView;
      if (node.kind === "class") {
        nextView = "function";
      } else {
        // Modules: enter class view, but a module with functions and no
        // classes goes straight to function view. The check uses a real
        // scoped response — nothing is inferred client-side.
        const probe = await getGraph(analysisId, {
          view: "class",
          focusNodeId: node.id,
          nodeKinds: filters.nodeKinds,
          edgeKinds: filters.edgeKinds,
          limit: filters.limit,
        });
        nextView = probe.nodes.some((candidate) => candidate.kind === "class")
          ? "class"
          : "function";
      }
      applyScopeStep({
        view: nextView,
        focusNodeId: node.id,
        label: node.qualified_name,
      });
    } catch (cause) {
      setDrillError(graphLoadError(cause));
    } finally {
      setDrillBusy(false);
    }
  };

  const goBackTo = React.useCallback(
    (index: number) => {
      setScopeTrail((trail) => {
        const next = trail.slice(0, index + 1);
        setFilters((current) => ({
          ...current,
          view: next[next.length - 1].view,
          focusNodeId: next[next.length - 1].focusNodeId,
        }));
        return next;
      });
    },
    []
  );

  const mergeGraphResponse = React.useCallback((response: GraphResponse) => {
    setExtraNodes((current) => {
      const seen = new Set(current.map((node) => node.id));
      const additions = response.nodes.filter((node) => !seen.has(node.id));
      return additions.length > 0 ? [...current, ...additions] : current;
    });
    setExtraEdges((current) => {
      const seen = new Set(current.map((edge) => edge.id));
      const additions = response.edges.filter((edge) => !seen.has(edge.id));
      return additions.length > 0 ? [...current, ...additions] : current;
    });
  }, []);

  const mergeNode = React.useCallback((node: GraphNode) => {
    setExtraNodes((current) => {
      if (current.some((item) => item.id === node.id)) return current;
      return [...current, node];
    });
  }, []);

  // ---- merged visible graph -------------------------------------------------
  const visibleNodes = React.useMemo(() => {
    const seen = new Set<string>();
    const merged: GraphNode[] = [];
    for (const node of base.data?.nodes ?? []) {
      seen.add(node.id);
      merged.push(node);
    }
    for (const node of extraNodes) {
      if (!seen.has(node.id)) merged.push(node);
    }
    return merged;
  }, [base.data, extraNodes]);

  const visibleEdges = React.useMemo(() => {
    const seen = new Set<string>();
    const merged: GraphEdge[] = [];
    for (const edge of base.data?.edges ?? []) {
      seen.add(edge.id);
      merged.push(edge);
    }
    for (const edge of extraEdges) {
      if (!seen.has(edge.id)) merged.push(edge);
    }
    return merged;
  }, [base.data, extraEdges]);

  const nodeById = React.useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const node of visibleNodes) map.set(node.id, node);
    return map;
  }, [visibleNodes]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

  // ---- selection -------------------------------------------------------------
  const selectNode = React.useCallback((nodeId: string | null) => {
    setSelectedNodeId(nodeId);
    if (nodeId) setSelectedEdgeId(null);
  }, []);

  const selectEdge = React.useCallback((edgeId: string | null) => {
    setSelectedEdgeId(edgeId);
    if (edgeId) setSelectedNodeId(null);
  }, []);

  // Fresh node detail from `GET /nodes/{node_id}` for the details panel.
  const [detailNonce, setDetailNonce] = React.useState(0);
  const nodeDetail = useAsync(
    async () => {
      if (!selectedNodeId) return null;
      try {
        return await getNode(analysisId, selectedNodeId);
      } catch (cause) {
        throw new Error(graphLoadError(cause));
      }
    },
    [selectedNodeId, detailNonce]
  );

  // Merge the fresh detail node so a picked symbol is always visible in the
  // graph even when it is outside the current server-filtered base graph.
  React.useEffect(() => {
    if (nodeDetail.data) mergeNode(nodeDetail.data);
  }, [nodeDetail.data, mergeNode]);

  // On selection, fetch 1-hop neighbors at the current view granularity so
  // callers/callees exist regardless of the filtered base graph. The
  // backend collapses module/class queries back to view-level nodes, so the
  // merge never mixes granularities into the visible graph.
  const neighbors = useAsync(
    () =>
      selectedNodeId
        ? getNodeNeighbors(analysisId, selectedNodeId, {
            view: filters.view,
            depth: 1,
            direction: "both",
          })
        : Promise.resolve(null as GraphResponse | null),
    [selectedNodeId, filters.view]
  );

  React.useEffect(() => {
    if (neighbors.data) {
      mergeGraphResponse(neighbors.data);
      if (neighbors.data.truncated) setExpandedTruncated(true);
    }
  }, [neighbors.data, mergeGraphResponse]);

  // ---- manual expansion controls ----------------------------------------------
  const [expandDepth, setExpandDepth] = React.useState(1);
  const [expandDirection, setExpandDirection] = React.useState<ImpactDirection>("both");
  const [expandBusy, setExpandBusy] = React.useState(false);
  const [expandError, setExpandError] = React.useState<string | null>(null);

  const expandNeighbors = async () => {
    if (!selectedNodeId) return;
    setExpandBusy(true);
    setExpandError(null);
    try {
      const response = await getNodeNeighbors(analysisId, selectedNodeId, {
        view: filters.view,
        depth: expandDepth,
        direction: expandDirection,
      });
      // The new expansion replaces the previous truncation note honestly.
      setExpandedTruncated(response.truncated);
      const addedNodes = response.nodes.length;
      const addedEdges = response.edges.length;
      mergeGraphResponse(response);
      toast.success("Neighborhood expanded", {
        description: `Merged ${addedNodes} node${addedNodes === 1 ? "" : "s"} and ${addedEdges} edge${addedEdges === 1 ? "" : "s"} into the visible graph.`,
      });
    } catch (cause) {
      setExpandError(graphLoadError(cause));
    } finally {
      setExpandBusy(false);
    }
  };

  const baseGraph = base.data;
  const selectedEdge = selectedEdgeId
    ? visibleEdges.find((edge) => edge.id === selectedEdgeId) ?? null
    : null;

  // ---- impact highlighting (Phase 6B) -----------------------------------------
  // Published by the impact panel from real impact results; the canvas,
  // legend, and table view outline targets and direct/indirect impact.
  const [impactHighlight, setImpactHighlight] = React.useState<ImpactHighlight | null>(null);
  const handleImpactHighlightChange = React.useCallback(
    (highlight: ImpactHighlight | null) => setImpactHighlight(highlight),
    []
  );
  const impactTargetNodeIds = React.useMemo(
    () => impactHighlight?.targetNodeIds ?? EMPTY_IDS,
    [impactHighlight]
  );
  const impactDirectNodeIds = React.useMemo(
    () => impactHighlight?.directNodeIds ?? EMPTY_IDS,
    [impactHighlight]
  );
  const impactIndirectNodeIds = React.useMemo(
    () => impactHighlight?.indirectNodeIds ?? EMPTY_IDS,
    [impactHighlight]
  );
  const impactTargetSet = React.useMemo(
    () => new Set(impactTargetNodeIds),
    [impactTargetNodeIds]
  );
  const impactDirectSet = React.useMemo(() => new Set(impactDirectNodeIds), [impactDirectNodeIds]);
  const impactIndirectSet = React.useMemo(
    () => new Set(impactIndirectNodeIds),
    [impactIndirectNodeIds]
  );

  const selectedQualifiedName = selectedNodeId
    ? nodeDetail.data?.qualified_name ?? nodeById.get(selectedNodeId)?.qualified_name ?? null
    : null;

  // Coverage overlay (Phase 7B): active when the graph reports at least one
  // coverage status (i.e. a Coverage.py artifact was attached to this
  // analysis). Node-level statuses still render per node.
  const coverageOverlay = React.useMemo(
    () => visibleNodes.some((node) => node.coverage_status !== undefined),
    [visibleNodes]
  );

  const totalNodes = baseGraph?.total_nodes;
  const visibleNodeCount = visibleNodes.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href={`/projects/${projectId}/workspace`}>
            <ArrowLeft aria-hidden="true" className="size-4" /> Back to workspace
          </Link>
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href={`/projects/${projectId}/overview?analysis=${analysisId}`}>
              Analysis overview
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href={`/projects/${projectId}/review?analysis=${analysisId}`}>
              Review changes &amp; reports
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm" className="-mr-2">
            <Link href="/dashboard">All projects</Link>
          </Button>
        </div>
      </div>

      <div>
        <h1 className="text-xl font-semibold tracking-tight">
          <Network aria-hidden="true" className="mr-2 inline size-5" />
          Dependency graph — {projectName}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Statically inferred relationships from the completed analysis.{" "}
          <code className="text-xs" title={analysisId}>
            analysis {analysisId.slice(0, 8)}
          </code>
        </p>
      </div>

      <GraphFilterControls filters={filters} onChange={handleFilterChange} />

      {/* Scope breadcrumbs + back action (progressive navigation). */}
      <nav aria-label="Graph scope">
        <ol className="flex flex-wrap items-center gap-1 text-sm">
          {scopeTrail.map((step, index) => {
            const isCurrent = index === scopeTrail.length - 1;
            return (
              <li key={`${step.view}-${step.focusNodeId ?? "root"}-${index}`} className="flex items-center gap-1">
                {index > 0 ? (
                  <span aria-hidden="true" className="text-muted-foreground">
                    /
                  </span>
                ) : null}
                {isCurrent ? (
                  <span aria-current="page" className="font-medium" title={step.label}>
                    {step.label}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="rounded px-1 text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => goBackTo(index)}
                  >
                    {step.label}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {scopeTrail.length > 1 ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => goBackTo(scopeTrail.length - 2)}
          className="max-w-fit"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to {scopeTrail[scopeTrail.length - 2].label}
        </Button>
      ) : null}

      {/* Drill-down action for the selected module/class. */}
      {selectedNode ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void drillIntoSelected()}
            disabled={drillBusy}
            title={
              selectedNode.kind === "module"
                ? "Show this module's classes (or functions) in a scoped view"
                : selectedNode.kind === "class"
                  ? "Show this class's methods and nested functions in a scoped view"
                  : "Only modules and classes can be drilled into"
            }
          >
            {drillBusy
              ? "Loading scope…"
              : selectedNode.kind === "class"
                ? `Drill into class ${selectedNode.qualified_name}`
                : `Drill into module ${selectedNode.qualified_name}`}
          </Button>
          {base.data?.scope ? (
            <p className="text-xs text-muted-foreground">
              Current scope: <code>{base.data.scope.qualified_name}</code> ({filters.view}{" "}
              view)
            </p>
          ) : null}
        </div>
      ) : null}
      {drillError ? (
        <p role="alert" className="text-sm text-destructive">
          {drillError}
        </p>
      ) : null}

      <GraphSearch analysisId={analysisId} onPick={(symbolId) => selectNode(symbolId)} />

      {/* Base-graph truncation and unresolved-reference notices (server truth). */}
      {baseGraph?.truncated ? (
        <Alert>
          <TriangleAlert aria-hidden="true" className="size-4" />
          <AlertTitle>Partial graph</AlertTitle>
          <AlertDescription>
            The server limited this result
            {typeof totalNodes === "number"
              ? ` — showing ${visibleNodeCount} of ${totalNodes} nodes.`
              : "."}{" "}
            Narrow the filters, lower the node limit, or expand specific nodes instead of
            requesting the whole graph.
          </AlertDescription>
        </Alert>
      ) : null}
      {typeof baseGraph?.unresolved_count === "number" && baseGraph.unresolved_count > 0 ? (
        <p className="text-sm text-muted-foreground">
          {baseGraph.unresolved_count} unresolved or ambiguous reference
          {baseGraph.unresolved_count === 1 ? "" : "s"} were recorded in diagnostics — they are
          shown as diagnostics, not as invented edges.
        </p>
      ) : null}

      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">Graph display mode</legend>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-sm has-[:checked]:bg-accent">
          <input
            type="radio"
            name="graph-display-mode"
            checked={displayMode === "canvas"}
            onChange={() => setDisplayMode("canvas")}
          />
          Canvas
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-sm has-[:checked]:bg-accent">
          <input
            type="radio"
            name="graph-display-mode"
            checked={displayMode === "table"}
            onChange={() => setDisplayMode("table")}
          />
          Table (accessible list view)
        </label>
      </fieldset>

      {base.loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading dependency graph">
          <Skeleton className="h-[420px] w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : base.error ? (
        <ErrorState
          title="Could not load the dependency graph"
          message={base.error ?? "The dependency graph could not be loaded."}
          onRetry={base.reload}
        />
      ) : !baseGraph ? null : baseGraph.nodes.length === 0 ? (
        <EmptyState
          title="No nodes in this graph view"
          description="The analysis has no nodes matching the current view and kind filters. Try a different view level, clear the kind filters, or widen the node limit."
        />
      ) : (
        <>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {visibleNodeCount} visible node{visibleNodeCount === 1 ? "" : "s"} ·{" "}
            {visibleEdges.length} visible edge{visibleEdges.length === 1 ? "" : "s"}
          </p>

          {displayMode === "canvas" ? (
            <div className="grid gap-4 xl:grid-cols-[1fr_280px]">
              <GraphCanvas
                nodes={visibleNodes}
                edges={visibleEdges}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdgeId}
                impactTargets={impactTargetNodeIds}
                impactDirect={impactDirectNodeIds}
                impactIndirect={impactIndirectNodeIds}
                impactPathEdges={impactHighlight?.pathEdgeIds ?? EMPTY_IDS}
                coverageOverlay={coverageOverlay}
                onSelectNode={selectNode}
                onSelectEdge={selectEdge}
              />
              <GraphLegend showImpact={impactHighlight !== null} showCoverage={coverageOverlay} />
            </div>
          ) : (
            <GraphListView
              nodes={visibleNodes}
              edges={visibleEdges}
              selectedNodeId={selectedNodeId}
              selectedEdgeId={selectedEdgeId}
              showCoverage={coverageOverlay}
              impactTargets={impactHighlight ? impactTargetSet : undefined}
              impactDirect={impactHighlight ? impactDirectSet : undefined}
              impactIndirect={impactHighlight ? impactIndirectSet : undefined}
              onSelectNode={(id) => selectNode(id)}
              onSelectEdge={(id) => selectEdge(id)}
            />
          )}
        </>
      )}

      {/* Details: node when a node is selected, edge when an edge is selected. */}
      {selectedNodeId ? (
        <>
          <NodeDetailsPanel
            node={nodeDetail.data}
            loading={nodeDetail.loading}
            loadError={nodeDetail.error}
            onRetry={() => {
              setDetailNonce((nonce) => nonce + 1);
            }}
            edges={visibleEdges}
            nodeById={nodeById}
            expandedTruncated={expandedTruncated}
            expandBusy={expandBusy}
            expandError={expandError}
            onExpand={() => void expandNeighbors()}
            expandDepth={expandDepth}
            expandDirection={expandDirection}
            onExpandDepthChange={setExpandDepth}
            onExpandDirectionChange={setExpandDirection}
            onSelectNode={(nodeId) => selectNode(nodeId)}
            onSelectEdge={(edgeId) => selectEdge(edgeId)}
            onSelectSource={handleSelectSource}
          />
          {neighbors.error ? (
            <Card role="alert" className="border-destructive/40">
              <CardHeader>
                <CardTitle className="text-sm text-destructive">
                  Could not load this node&apos;s direct neighbors
                </CardTitle>
                <CardDescription>
                  {neighbors.error} The graph itself is unaffected; callers/callees lists
                  below reflect the currently merged graph data only.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button variant="outline" size="sm" onClick={neighbors.reload}>
                  Try again
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : selectedEdge ? (
        <EdgeDetailsPanel
          edge={selectedEdge}
          nodeById={nodeById}
          onSelectNode={(nodeId) => selectNode(nodeId)}
          onSelectSource={handleSelectSource}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Select a node (search above, click the canvas, or pick a table row) to inspect its
          relationships, metrics, and edge evidence.
        </p>
      )}

      {/* Impact simulation (Phase 6B) — targets come from graph selection and
          symbol search; results highlight targets/direct/indirect impact on
          the canvas and in the table view. */}
      <ImpactPanel
        analysisId={analysisId}
        selectedNodeId={selectedNodeId}
        selectedQualifiedName={selectedQualifiedName}
        visibleEdges={visibleEdges}
        nodeById={nodeById}
        onSelectNode={selectNode}
        onSelectEdge={selectEdge}
        onSelectSource={handleSelectSource}
        onHighlightChange={handleImpactHighlightChange}
      />

      {/* Source evidence drawer (Upgrade 1, Phase 5): opened from node
          relationship lists, edge evidence, or impact path steps. Closing
          returns to the exact graph context the user left. */}
      <SourceEvidenceDrawer
        open={sourceOpen}
        target={sourceTarget}
        analysisId={analysisId}
        githubProvenance={githubProvenance}
        onClose={() => setSourceOpen(false)}
      />
    </div>
  );
}

/** Stable empty array for optional impact-highlight props. */
const EMPTY_IDS: readonly string[] = [];

/** One step of the progressive-navigation scope trail. */
interface ScopeStep {
  view: GraphView;
  focusNodeId: string | null;
  label: string;
}
