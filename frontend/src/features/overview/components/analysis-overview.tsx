"use client";

import * as React from "react";
import Link from "next/link";
import { FileDiff, Network } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatShortHash } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { AnalysisStateBadge } from "@/features/projects/components/analysis-state-badge";
import {
  getAnalysisOverview,
  overviewLoadError,
} from "@/features/overview/overview-service";
import { RepositoryStats } from "@/features/overview/components/repository-stats";
import { ArchitectureSummary } from "@/features/overview/components/architecture-summary";
import { DependencyBreakdown } from "@/features/overview/components/dependency-breakdown";
import { DependencyHotspots } from "@/features/overview/components/dependency-hotspots";
import { AnalysisQuality } from "@/features/overview/components/analysis-quality";
import type { AnalysisRun, Snapshot } from "@/types/api";

/**
 * Repository analysis overview — the analytics dashboard of a completed run.
 *
 * Renders repository statistics, the module architecture diagram, dependency
 * breakdown, hotspots, and analysis health — all from the backend overview
 * payload. The project identity lives in the shared project navigation; this
 * component adds the analysis context (ref/commit, finished timestamp) and
 * the primary navigation actions. No sample data; loading, error, and empty
 * states are explicit.
 */
export function AnalysisOverview({
  projectId,
  analysisId,
  analysis,
  snapshot,
}: {
  projectId: string;
  analysisId: string;
  analysis: AnalysisRun;
  snapshot: Snapshot | null;
}) {
  const overview = useAsync(
    async () => {
      try {
        return await getAnalysisOverview(analysisId);
      } catch (cause) {
        throw new Error(overviewLoadError(cause));
      }
    },
    [analysisId]
  );

  const provenance = snapshot?.github_provenance ?? null;

  return (
    <div className="space-y-6">
      {/* Analysis context + primary navigation actions. */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <AnalysisStateBadge state={analysis.state} />
            {analysis.state === "completed_with_warnings" ? (
              <Badge variant="warning">completed with warnings</Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {provenance ? (
              <>
                Analyzed <code title={provenance.commit_sha}>{provenance.ref} @ {formatShortHash(provenance.commit_sha, 12)}</code>
              </>
            ) : (
              <>ZIP snapshot{snapshot ? <> · <code title={snapshot.content_hash}>{formatShortHash(snapshot.content_hash, 10)}</code></> : null}</>
            )}
            {" · Finished "}
            {formatDateTime(analysis.finished_at)}
            {" · Analysis "}
            <code title={analysisId}>{analysisId.slice(0, 8)}</code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild>
            <Link href={`/projects/${projectId}/graph?analysis=${analysisId}`}>
              <Network aria-hidden="true" className="size-4" /> Open dependency graph
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/projects/${projectId}/review?analysis=${analysisId}`}>
              <FileDiff aria-hidden="true" className="size-4" /> Review changes
            </Link>
          </Button>
        </div>
      </div>

      {overview.loading ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading analysis overview">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : overview.error ? (
        <ErrorState
          title="Could not load the analysis overview"
          message={overview.error}
          onRetry={overview.reload}
        />
      ) : overview.data ? (
        <>
          <RepositoryStats summary={overview.data.summary} />

          {/* Architecture is a focal point: it gets the wide column. */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <div className="min-w-0 xl:col-span-2">
              <ArchitectureSummary
                projectId={projectId}
                analysisId={analysisId}
                moduleEdges={overview.data.module_edges}
              />
            </div>
            <DependencyBreakdown
              breakdown={overview.data.dependency_breakdown}
              dependencies={overview.data.summary.dependencies}
            />
          </div>

          <DependencyHotspots
            projectId={projectId}
            analysisId={analysisId}
            hotspots={overview.data.hotspots}
          />

          <AnalysisQuality
            resolution={overview.data.resolution}
            diagnostics={overview.data.diagnostics}
          />
        </>
      ) : null}
    </div>
  );
}
