"use client";

import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatShortHash } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { AnalysisStateBadge } from "@/features/projects/components/analysis-state-badge";
import { ProviderBadge } from "@/features/projects/components/provider-badge";
import {
  getAnalysisOverview,
  overviewLoadError,
} from "@/features/overview/overview-service";
import { RepositoryStats } from "@/features/overview/components/repository-stats";
import { ArchitectureSummary } from "@/features/overview/components/architecture-summary";
import { DependencyBreakdown } from "@/features/overview/components/dependency-breakdown";
import { DependencyHotspots } from "@/features/overview/components/dependency-hotspots";
import { AnalysisQuality } from "@/features/overview/components/analysis-quality";
import type { AnalysisRun, Project, Snapshot } from "@/types/api";

/**
 * Repository analysis overview (Upgrade 1, Phase 1).
 *
 * The default landing experience after an analysis completes: repository
 * header, statistics, module architecture, dependency breakdown, hotspots,
 * and analysis quality — all rendered from the backend overview payload.
 * No sample data; loading, error, and empty states are explicit.
 */
export function AnalysisOverview({
  projectId,
  analysisId,
  project,
  analysis,
  snapshot,
}: {
  projectId: string;
  analysisId: string;
  project: Project;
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
      {/* Section A — repository header */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-xl">{project.name}</CardTitle>
              <CardDescription className="mt-1">
                Repository overview for analysis{" "}
                <code className="text-xs" title={analysisId}>
                  {analysisId.slice(0, 8)}
                </code>
              </CardDescription>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <ProviderBadge provider={project.source_provider} />
                <AnalysisStateBadge state={analysis.state} />
                {analysis.state === "completed_with_warnings" ? (
                  <Badge variant="warning">completed with warnings</Badge>
                ) : null}
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {provenance ? (
              <>
                <dt className="text-muted-foreground">Repository</dt>
                <dd className="font-medium">{provenance.full_name}</dd>
                <dt className="text-muted-foreground">Analyzed ref</dt>
                <dd>{provenance.ref}</dd>
                <dt className="text-muted-foreground">Commit SHA</dt>
                <dd title={provenance.commit_sha}>
                  {formatShortHash(provenance.commit_sha, 12)}
                </dd>
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">Source</dt>
                <dd className="font-medium">ZIP upload</dd>
                <dt className="text-muted-foreground">Snapshot</dt>
                <dd title={snapshot?.content_hash ?? undefined}>
                  {snapshot
                    ? `${formatDateTime(snapshot.created_at)} · ${formatShortHash(snapshot.content_hash, 10)}`
                    : "—"}
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">Analysis finished</dt>
            <dd>{formatDateTime(analysis.finished_at)}</dd>
          </dl>
        </CardContent>
      </Card>

      {overview.loading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading analysis overview">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-40 w-full" />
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
          <div className="grid gap-6 xl:grid-cols-2">
            <ArchitectureSummary
              projectId={projectId}
              analysisId={analysisId}
              moduleEdges={overview.data.module_edges}
            />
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
