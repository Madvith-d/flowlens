"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";

import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer } from "@/components/layout/page-container";
import { ProjectNavigation } from "@/components/layout/project-navigation";
import { useAsync } from "@/lib/use-async";
import { getProject, listSnapshots } from "@/features/projects/projects-service";
import { getAnalysis } from "@/features/analysis/analysis-service";
import { isTerminalState } from "@/features/analysis/analysis-service";
import { AnalysisOverview } from "@/features/overview/components/analysis-overview";
import type { AnalysisRun, Snapshot } from "@/types/api";

/**
 * Repository overview page — the default landing destination after a
 * repository analysis completes.
 *
 * The analysis id comes from the `?analysis=` query parameter or falls back
 * to the project's latest completed analysis. The overview renders only real
 * backend results; a pending analysis shows an explicit state instead of
 * fabricated numbers.
 */
export default function ProjectOverviewPage() {
  return (
    <React.Suspense fallback={<OverviewPageSkeleton />}>
      <ProjectOverviewPageContent />
    </React.Suspense>
  );
}

function OverviewPageSkeleton() {
  return (
    <PageContainer className="space-y-6">
      <div className="space-y-6" aria-busy="true" aria-label="Loading repository overview">
        <ProjectNavigation project={null} loading />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </PageContainer>
  );
}

function ProjectOverviewPageContent() {
  const params = useParams<{ project_id: string }>();
  const projectId = params.project_id;
  const searchParams = useSearchParams();
  const analysisParam = searchParams.get("analysis");

  const project = useAsync(() => getProject(projectId), [projectId]);
  const snapshots = useAsync(() => listSnapshots(projectId, { perPage: 100 }), [projectId]);

  if (project.loading) {
    return <OverviewPageSkeleton />;
  }

  if (project.error) {
    return (
      <PageContainer>
        {/does not exist|not owned by you|not found/i.test(project.error) ? (
          <ErrorState
            title="Project not found"
            message="This project does not exist or is not owned by you. Check the dashboard for your projects."
          />
        ) : (
          <ErrorState
            title="Could not load this project"
            message={project.error}
            onRetry={project.reload}
          />
        )}
      </PageContainer>
    );
  }

  const projectData = project.data;
  if (!projectData) return null;

  const latest = projectData.latest_analysis;
  const latestCompleted =
    latest && (latest.state === "completed" || latest.state === "completed_with_warnings")
      ? latest
      : null;

  const fallbackAnalysisId = latestCompleted?.id ?? null;
  const requestedAnalysisId = analysisParam ?? fallbackAnalysisId;

  if (!requestedAnalysisId) {
    return (
      <PageContainer className="space-y-6">
        <ProjectNavigation project={projectData} />
        {latest ? (
          <EmptyState
            title="Analysis not finished"
            description={`The latest analysis for this project is ${latest.state.replace("_", " ")}. The overview becomes available after an analysis completes successfully.`}
            action={{
              label: "Open the workspace",
              onClick: () => {
                window.location.assign(`/projects/${projectId}/workspace`);
              },
            }}
          />
        ) : (
          <EmptyState
            title="No completed analysis yet"
            description="Run an analysis on a snapshot in the project workspace first; the overview is built from real analysis results."
            action={{
              label: "Open the workspace",
              onClick: () => {
                window.location.assign(`/projects/${projectId}/workspace`);
              },
            }}
          />
        )}
      </PageContainer>
    );
  }

  return (
    <PageContainer className="space-y-6">
      <ProjectNavigation project={projectData} analysisId={requestedAnalysisId} />
      <OverviewBody
        projectId={projectId}
        analysisId={requestedAnalysisId}
        snapshots={snapshots.data?.items ?? null}
      />
    </PageContainer>
  );
}

/** Loads the specific analysis run, then renders the overview sections. */
function OverviewBody({
  projectId,
  analysisId,
  snapshots,
}: {
  projectId: string;
  analysisId: string;
  snapshots: Snapshot[] | null;
}) {
  const analysis = useAsync(() => getAnalysis(analysisId), [analysisId]);

  if (analysis.loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading analysis">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (analysis.error) {
    return (
      <ErrorState
        title="Could not load this analysis"
        message={analysis.error}
        onRetry={analysis.reload}
      />
    );
  }

  const run: AnalysisRun | null = analysis.data;
  if (!run) return null;

  if (!isTerminalState(run.state) || run.state === "failed") {
    return (
      <EmptyState
        title={run.state === "failed" ? "Analysis failed" : "Analysis not finished"}
        description={
          run.state === "failed"
            ? "This analysis run failed, so there is no overview to show. Retry the analysis from the project workspace."
            : `This analysis is currently ${run.state.replace("_", " ")}. The overview becomes available when it completes.`
        }
        action={{
          label: "Open the workspace",
          onClick: () => {
            window.location.assign(`/projects/${projectId}/workspace`);
          },
        }}
      />
    );
  }

  const snapshot = snapshots?.find((item) => item.id === run.snapshot_id) ?? null;

  return (
    <AnalysisOverview
      projectId={projectId}
      analysisId={analysisId}
      analysis={run}
      snapshot={snapshot}
    />
  );
}
