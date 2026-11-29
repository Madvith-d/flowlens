"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";

import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer } from "@/components/layout/page-container";
import { ProjectNavigation } from "@/components/layout/project-navigation";
import { useAsync } from "@/lib/use-async";
import { getProject } from "@/features/projects/projects-service";
import { GraphWorkspace } from "@/features/graph/components/graph-workspace";

/**
 * Dependency graph page. The analysis id comes from the `?analysis=` query
 * parameter (linked from the workspace after a completed run) or falls back
 * to the project's latest completed analysis. Without a completed analysis
 * there is nothing to draw — the page says so instead of rendering an empty
 * fake graph.
 */
export default function ProjectGraphPage() {
  return (
    <React.Suspense fallback={<GraphPageSkeleton />}>
      <ProjectGraphPageContent />
    </React.Suspense>
  );
}

function GraphPageSkeleton() {
  return (
    <PageContainer variant="full" className="space-y-4">
      <div className="space-y-4" aria-busy="true" aria-label="Loading dependency graph page">
        <ProjectNavigation project={null} loading />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-[420px] w-full" />
      </div>
    </PageContainer>
  );
}

function ProjectGraphPageContent() {
  const params = useParams<{ project_id: string }>();
  const projectId = params.project_id;
  const searchParams = useSearchParams();
  const analysisParam = searchParams.get("analysis");
  // Deep-link scope/selection parameters (e.g. hotspot navigation from the
  // overview): `?view=` sets the starting level, `?node=` selects a symbol.
  const viewParam = searchParams.get("view");
  const nodeParam = searchParams.get("node");
  const initialView =
    viewParam === "module" || viewParam === "class" || viewParam === "function"
      ? viewParam
      : undefined;

  const project = useAsync(() => getProject(projectId), [projectId]);

  if (project.loading) {
    return <GraphPageSkeleton />;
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

  // Latest analysis may be used only when it has actually completed; a
  // pending/failed run has no graph to show.
  const latest = projectData.latest_analysis;
  const latestCompleted =
    latest && (latest.state === "completed" || latest.state === "completed_with_warnings")
      ? latest
      : null;

  const analysisId = analysisParam ?? latestCompleted?.id ?? null;

  if (!analysisId) {
    return (
      <PageContainer className="space-y-6">
        <ProjectNavigation project={projectData} />
        {latest ? (
          <EmptyState
            icon={TriangleAlert}
            title="Analysis not finished"
            description={`The latest analysis for this project is ${latest.state.replace("_", " ")}. The graph becomes available after an analysis completes successfully.`}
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
            description="Run an analysis on a snapshot in the project workspace first; the dependency graph is drawn from real analysis results."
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
    <GraphWorkspace
      project={projectData}
      projectId={projectId}
      analysisId={analysisId}
      initialView={initialView}
      initialSelectedNodeId={nodeParam}
    />
  );
}
