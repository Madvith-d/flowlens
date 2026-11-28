"use client";

import * as React from "react";
import { ArrowDown, Hammer } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  Confidence,
  EdgeKind,
  GraphEdge,
  GraphNode,
  ImpactDirection,
  ImpactPath,
  ImpactPathStep,
} from "@/types/api";

/**
 * Representative paths between the focused impacted node and a target
 * (Upgrade 1, Phase 4).
 *
 * Paths render step-by-step from the backend's complete `steps` evidence
 * (source/target, kind, file/line, expression, confidence, resolver) —
 * independently of which edges are loaded in the visible graph. The legacy
 * `edges` IDs are still used for graph highlighting. For older responses
 * without `steps`, edges resolve against the visible graph where possible
 * and missing edges get an honest note — a raw edge ID is never the only
 * explanation.
 */
export interface SourceEvidenceRequest {
  file_path: string;
  line?: number | null;
  kind?: EdgeKind | string | null;
  confidence?: Confidence | string | null;
  resolver?: string | null;
}

export function ImpactPathDetails({
  focusQualifiedName,
  focusNodeId,
  paths,
  targetNodeIds,
  direction,
  edgeById,
  nodeById,
  onSelectNode,
  onSelectEdge,
  onSelectSource,
}: {
  focusQualifiedName: string;
  focusNodeId: string;
  paths: readonly ImpactPath[];
  targetNodeIds: readonly string[];
  direction: ImpactDirection;
  edgeById: ReadonlyMap<string, GraphEdge>;
  nodeById: ReadonlyMap<string, GraphNode>;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  /** Opens the source evidence drawer (Phase 5) for a step location. */
  onSelectSource?: (evidence: SourceEvidenceRequest) => void;
}) {
  const nodeName = (nodeId: string, fallbackName?: string) =>
    nodeById.get(nodeId)?.qualified_name ?? fallbackName ?? nodeId;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Hammer aria-hidden="true" className="mr-2 inline size-4" />
          Representative paths — {focusQualifiedName}
        </CardTitle>
        <CardDescription>
          Shortest-hop path{paths.length === 1 ? "" : "s"} returned by the impact analysis,
          rendered step by step from the stored edge evidence.
          {direction === "upstream"
            ? " Upstream paths run from this symbol toward the changed target (callers that may be affected)."
            : direction === "downstream"
              ? " Downstream paths run from the changed target toward this symbol (dependencies the target uses)."
              : " Paths run toward or from the changed target depending on orientation."}{" "}
          A static path is not proof that this route executes at runtime.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {paths.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            The backend returned no representative path for this symbol — it may be impacted only
            through a route the path selector did not represent.
          </p>
        ) : (
          paths.map((path, pathIndex) => (
            <div
              key={pathIndex}
              className="rounded-md border p-3"
              aria-label={`Representative path ${pathIndex + 1}`}
            >
              <p className="mb-3 text-sm font-medium">
                Path {pathIndex + 1} — {path.edges.length} edge
                {path.edges.length === 1 ? "" : "s"}
                {path.steps ? ` · ${path.steps.length} step${path.steps.length === 1 ? "" : "s"}` : ""}
              </p>
              {path.steps && path.steps.length > 0 ? (
                <PathSteps
                  steps={path.steps}
                  targetNodeIds={targetNodeIds}
                  focusNodeId={focusNodeId}
                  direction={direction}
                  nodeName={nodeName}
                  onSelectNode={onSelectNode}
                  onSelectSource={onSelectSource}
                />
              ) : (
                <LegacyPathEdges
                  path={path}
                  edgeById={edgeById}
                  nodeName={nodeName}
                  onSelectNode={onSelectNode}
                  onSelectEdge={onSelectEdge}
                  onSelectSource={onSelectSource}
                />
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

/** Step-by-step vertical path from complete backend step evidence. */
function PathSteps({
  steps,
  targetNodeIds,
  focusNodeId,
  direction,
  nodeName,
  onSelectNode,
  onSelectSource,
}: {
  steps: readonly ImpactPathStep[];
  targetNodeIds: readonly string[];
  focusNodeId: string;
  direction: ImpactDirection;
  nodeName: (nodeId: string, fallbackName?: string) => string;
  onSelectNode: (nodeId: string) => void;
  onSelectSource?: (evidence: SourceEvidenceRequest) => void;
}) {
  return (
    <ol className="space-y-0" aria-label="Impact path steps">
      {steps.map((step, stepIndex) => (
        <React.Fragment key={`${step.source_id}-${step.target_id}-${stepIndex}`}>
          <li>
            <SymbolBox
              nodeId={step.source_id}
              label={nodeName(step.source_id, step.source_name)}
              highlight={
                stepIndex === 0 && direction === "downstream"
                  ? "changed target"
                  : stepIndex === 0 && direction === "upstream"
                    ? "impacted symbol"
                    : targetNodeIds.includes(step.source_id)
                      ? "changed target"
                      : null
              }
              onSelectNode={onSelectNode}
            />
          </li>
          <li className="flex flex-col items-center py-1" aria-hidden="false">
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground">
              {step.kind ? <Badge variant="secondary">{step.kind}</Badge> : null}
              {step.file_path ? (
                onSelectSource ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto px-2 py-0.5 text-xs"
                    title={`Open source evidence: ${step.file_path}:${step.line ?? "?"}`}
                    onClick={() =>
                      onSelectSource({
                        file_path: step.file_path ?? "",
                        line: step.line,
                        kind: step.kind,
                        confidence: step.confidence,
                        resolver: step.resolver,
                      })
                    }
                  >
                    {step.file_path}
                    {typeof step.line === "number" ? `:${step.line}` : ""}
                  </Button>
                ) : (
                  <span className="font-mono">
                    {step.file_path}
                    {typeof step.line === "number" ? `:${step.line}` : ""}
                  </span>
                )
              ) : (
                <span>source location not recorded</span>
              )}
              {step.confidence ? (
                <Badge variant={step.confidence === "low" ? "warning" : "outline"}>
                  {step.confidence} confidence
                </Badge>
              ) : null}
              {step.expression ? (
                <code className="max-w-full truncate text-xs" title={step.expression}>
                  {step.expression}
                </code>
              ) : null}
            </div>
            <ArrowDown aria-hidden="true" className="size-4 text-muted-foreground" />
          </li>
          {stepIndex === steps.length - 1 ? (
            <li>
              <SymbolBox
                nodeId={step.target_id}
                label={nodeName(step.target_id, step.target_name)}
                highlight={
                  direction === "upstream"
                    ? "changed target"
                    : step.target_id === focusNodeId
                      ? "impacted symbol"
                      : null
                }
                onSelectNode={onSelectNode}
              />
            </li>
          ) : null}
        </React.Fragment>
      ))}
    </ol>
  );
}

/** One symbol in the path: name + navigation into the graph. */
function SymbolBox({
  nodeId,
  label,
  highlight,
  onSelectNode,
}: {
  nodeId: string;
  label: string;
  highlight: string | null;
  onSelectNode: (nodeId: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        className="h-auto max-w-full py-1.5 font-mono text-xs"
        title={`Select ${label} in the graph`}
        onClick={() => onSelectNode(nodeId)}
      >
        {label}
      </Button>
      {highlight ? <Badge variant="secondary">{highlight}</Badge> : null}
    </div>
  );
}

/**
 * Fallback for older responses without `steps`: resolve edges against the
 * currently visible graph. Unresolvable edges get an honest note — a bare
 * edge ID is never the only explanation.
 */
function LegacyPathEdges({
  path,
  edgeById,
  nodeName,
  onSelectNode,
  onSelectEdge,
  onSelectSource,
}: {
  path: ImpactPath;
  edgeById: ReadonlyMap<string, GraphEdge>;
  nodeName: (nodeId: string, fallbackName?: string) => string;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onSelectSource?: (evidence: SourceEvidenceRequest) => void;
}) {
  return (
    <ol className="space-y-1.5">
      {path.edges.map((edgeId, edgeIndex) => {
        const edge = edgeById.get(edgeId);
        if (!edge) {
          return (
            <li
              key={`${edgeId}-${edgeIndex}`}
              className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
            >
              <span className="tabular-nums text-xs">{edgeIndex + 1}.</span>
              <span>
                This relationship is not loaded in the current graph view — expand the
                neighborhood or widen the view to inspect it.
              </span>
              <Badge variant="outline">edge not in the visible graph</Badge>
            </li>
          );
        }
        const evidence = edge.evidence[0];
        return (
          <li key={`${edgeId}-${edgeIndex}`} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="tabular-nums text-xs text-muted-foreground">{edgeIndex + 1}.</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-auto px-2 py-1 font-mono text-xs"
              onClick={() => onSelectNode(edge.source)}
            >
              {nodeName(edge.source)}
            </Button>
            <ArrowDown aria-hidden="true" className="size-3 shrink-0" />
            <Button
              variant="ghost"
              size="sm"
              className="h-auto px-2 py-1 font-mono text-xs"
              onClick={() => onSelectNode(edge.target)}
            >
              {nodeName(edge.target)}
            </Button>
            <Badge variant={edge.kind === "CONTAINS" ? "outline" : "secondary"}>{edge.kind}</Badge>
            <Badge variant={edge.confidence === "low" ? "warning" : "secondary"}>
              {edge.confidence} confidence
            </Badge>
            {evidence ? (
              onSelectSource ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-auto px-2 py-1 text-xs"
                  title={`Open source evidence: ${evidence.file_path}:${evidence.line}`}
                  onClick={() =>
                    onSelectSource({
                      file_path: evidence.file_path,
                      line: evidence.line,
                      kind: edge.kind,
                      confidence: edge.confidence,
                    })
                  }
                >
                  {evidence.file_path}:{evidence.line}
                </Button>
              ) : (
                <span className="font-mono text-xs">
                  {evidence.file_path}:{evidence.line}
                </span>
              )
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="h-auto px-2 py-1 text-xs"
              onClick={() => onSelectEdge(edge.id)}
            >
              edge details
            </Button>
          </li>
        );
      })}
    </ol>
  );
}
