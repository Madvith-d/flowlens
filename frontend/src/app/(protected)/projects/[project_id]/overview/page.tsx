"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, LayoutDashboard } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsync } from "@/lib/use-async";
import { getProject, listSnapshots } from "@/features/projects/projects-service";
import { getAnalysis } from "@/features/analysis/analysis-service";
import { isTerminalState } from "@/features/analysis/analysis-service";
import { AnalysisOverview } from "@/features/overview/components/analysis-overview";
import type { AnalysisRun, Project, Snapshot } from "@/types/api";

/**
 * Repository overview page (Upgrade 1, Phase 1) — the default landing
 * destination after a repository analysis completes.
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
    <div className="space-y-4" aria-busy="true" aria-label="Loading repository overview">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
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
    return /does not exist|not owned by you|not found/i.test(project.error) ? (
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
      <div className="space-y-4">
        <PageHeader projectId={projectId} projectName={projectData.name} />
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
      </div>
    );
  }

  return (
    <>
      <PageHeader
        projectId={projectId}
        projectName={projectData.name}
        analysisId={requestedAnalysisId}
      />
      <OverviewBody
        projectId={projectId}
        analysisId={requestedAnalysisId}
        project={projectData}
        snapshots={snapshots.data?.items ?? null}
      />
    </>
  );
}

/** Loads the specific analysis run, then renders the overview sections. */
function OverviewBody({
  projectId,
  analysisId,
  project,
  snapshots,
}: {
  projectId: string;
  analysisId: string;
  project: Project;
  snapshots: Snapshot[] | null;
}) {
  const analysis = useAsync(() => getAnalysis(analysisId), [analysisId]);

  if (analysis.loading) {
    return <OverviewPageSkeleton />;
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
      project={project}
      analysis={run}
      snapshot={snapshot}
    />
  );
}

/** Shared page header with back navigation. */
function PageHeader({
  projectId,
  projectName,
  analysisId,
}: {
  projectId: string;
  projectName: string;
  analysisId?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href={`/projects/${projectId}/workspace`}>
            <ArrowLeft aria-hidden="true" className="size-4" /> Back to workspace
          </Link>
        </Button>
        <h1 className="mt-2 text-xl font-semibold tracking-tight">
          <LayoutDashboard aria-hidden="true" className="mr-2 inline size-5" />
          Overview — {projectName}
        </h1>
      </div>
      <Button asChild variant="ghost" size="sm" className="-mr-2">
        <Link
          href={
            analysisId
              ? `/projects/${projectId}/graph?analysis=${analysisId}`
              : `/projects/${projectId}/graph`
          }
        >
          Open dependency graph
        </Link>
      </Button>
    </div>
  );
}
