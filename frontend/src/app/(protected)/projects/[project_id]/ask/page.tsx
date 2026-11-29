"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";

import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer } from "@/components/layout/page-container";
import { ProjectNavigation } from "@/components/layout/project-navigation";
import { AskWorkspace } from "@/features/ask/components/ask-workspace";
import { getProject } from "@/features/projects/projects-service";
import { useAsync } from "@/lib/use-async";
import type { Project } from "@/types/api";

/**
 * Ask FlowLens page. The analysis scope comes from `?analysis=` (shared with
 * the other project tabs) and falls back to the project's latest completed
 * analysis — the assistant is always scoped to one analysis snapshot.
 */
export default function ProjectAskPage() {
  return (
    <React.Suspense fallback={<AskPageSkeleton />}>
      <ProjectAskPageContent />
    </React.Suspense>
  );
}

function AskPageSkeleton() {
  return (
    <PageContainer variant="full" className="space-y-4">
      <div className="space-y-4" aria-busy="true" aria-label="Loading Ask FlowLens page">
        <ProjectNavigation project={null} loading />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-[420px] w-full" />
      </div>
    </PageContainer>
  );
}

function ProjectAskPageContent() {
  const params = useParams<{ project_id: string }>();
  const projectId = params.project_id;
  const searchParams = useSearchParams();
  const analysisParam = searchParams.get("analysis");

  const project = useAsync(() => getProject(projectId), [projectId]);

  if (project.loading) {
    return <AskPageSkeleton />;
  }

  if (project.error) {
    const notFound = /does not exist|not owned by you|not found/i.test(project.error);
    return (
      <PageContainer variant="full">
        <ProjectNavigation project={null} loading />
        <ErrorState
          title={notFound ? "Project not found" : "Could not load project"}
          message={project.error}
          onRetry={project.reload}
        />
      </PageContainer>
    );
  }

  const projectData = project.data as Project;
  const latest = projectData.latest_analysis ?? null;
  const latestCompleted =
    latest && (latest.state === "completed" || latest.state === "completed_with_warnings")
      ? latest
      : null;
  // `?analysis=` takes precedence; otherwise the latest completed run.
  const analysisId: string | null = analysisParam ?? latestCompleted?.id ?? null;

  return (
    <PageContainer variant="full" className="space-y-6">
      <ProjectNavigation project={projectData} analysisId={analysisId ?? undefined} />
      {!analysisId ? (
        <EmptyState
          icon={TriangleAlert}
          title="No completed analysis"
          description="Ask FlowLens answers questions about a specific analysis snapshot. Run an analysis in the Workspace first."
        />
      ) : (
        <AskWorkspace project={projectData} projectId={projectId} analysisId={analysisId} />
      )}
    </PageContainer>
  );
}
