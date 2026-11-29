"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { FileDiff, FileText, ShieldCheck, TriangleAlert } from "lucide-react";

import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageContainer } from "@/components/layout/page-container";
import { ProjectNavigation } from "@/components/layout/project-navigation";
import { TabPanel, TabTrigger, TabsList } from "@/components/ui/tabs";
import { useAsync } from "@/lib/use-async";
import { getProject } from "@/features/projects/projects-service";
import { CoveragePanel } from "@/features/coverage/components/coverage-panel";
import { DiffReviewPanel } from "@/features/diff/components/diff-review-panel";
import { ReportsPanel } from "@/features/reports/components/reports-panel";
import type { DiffResult } from "@/types/api";

type ReviewTab = "diff" | "coverage" | "reports";

const TABS: ReadonlyArray<{ key: ReviewTab; label: string; step: string }> = [
  { key: "diff", label: "Diff analysis", step: "Review code changes" },
  { key: "coverage", label: "Test coverage", step: "Check available coverage" },
  { key: "reports", label: "Impact report", step: "Generate the report" },
];

/**
 * Change review workspace (diff review, coverage, report export for one
 * completed analysis), organized as one workflow: review changes → inspect
 * affected symbols → check coverage → generate the impact report.
 *
 * The analysis id comes from `?analysis=` or falls back to the project's
 * latest completed analysis. Without a completed analysis there is nothing
 * to review: the page says so instead of rendering inert actions. All three
 * panels stay mounted while tabs switch, so in-flight state (an uploaded
 * coverage artifact, the latest diff result) is preserved.
 */
export default function ProjectReviewPage() {
  return (
    <React.Suspense fallback={<ReviewPageSkeleton />}>
      <ProjectReviewPageContent />
    </React.Suspense>
  );
}

function ReviewPageSkeleton() {
  return (
    <PageContainer className="space-y-6">
      <div className="space-y-6" aria-busy="true" aria-label="Loading review page">
        <ProjectNavigation project={null} loading />
        <div className="h-52 animate-pulse rounded-lg border bg-muted/30" />
      </div>
    </PageContainer>
  );
}

function ProjectReviewPageContent() {
  const params = useParams<{ project_id: string }>();
  const projectId = params.project_id;
  const searchParams = useSearchParams();
  const analysisParam = searchParams.get("analysis");

  const project = useAsync(() => getProject(projectId), [projectId]);

  const [activeTab, setActiveTab] = React.useState<ReviewTab>("diff");

  // Latest real diff result flows from the diff panel into the reports
  // panel (target scoping) — never the other way around.
  const [diffResult, setDiffResult] = React.useState<DiffResult | null>(null);

  if (project.loading) {
    return <ReviewPageSkeleton />;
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

  // Only a completed analysis can have coverage attached, diffs mapped, or
  // reports generated (the backend enforces this too — 409 ANALYSIS_NOT_READY).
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
            description={`The latest analysis for this project is ${latest.state.replace("_", " ")}. Diff review, coverage, and reports become available after an analysis completes successfully.`}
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
            description="Run an analysis on a snapshot in the project workspace first — diff review, coverage, and reports all operate on real analysis results."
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
      <ProjectNavigation project={projectData} analysisId={analysisId} />

      <div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Review code changes against this analysis, inspect the affected symbols, check
          the available Coverage.py data, then generate the Markdown impact report.{" "}
          <code className="text-xs" title={analysisId}>
            analysis {analysisId.slice(0, 8)}
          </code>
        </p>
      </div>

      <TabsList label="Change review sections">
        {TABS.map((tab) => (
          <TabTrigger
            key={tab.key}
            id={`review-tab-${tab.key}`}
            panelId={`review-panel-${tab.key}`}
            active={activeTab === tab.key}
            onSelect={() => setActiveTab(tab.key)}
          >
            {tab.key === "diff" ? (
              <FileDiff aria-hidden="true" className="size-4" />
            ) : tab.key === "coverage" ? (
              <ShieldCheck aria-hidden="true" className="size-4" />
            ) : (
              <FileText aria-hidden="true" className="size-4" />
            )}
            {tab.label}
          </TabTrigger>
        ))}
      </TabsList>

      {/* Step 1 — diff review: which symbols the changes touch. */}
      <TabPanel
        id="review-panel-diff"
        labelledby="review-tab-diff"
        active={activeTab === "diff"}
      >
        <DiffReviewPanel analysisId={analysisId} onResult={setDiffResult} />
      </TabPanel>

      {/* Step 2 — coverage for the analyzed symbols. */}
      <TabPanel
        id="review-panel-coverage"
        labelledby="review-tab-coverage"
        active={activeTab === "coverage"}
      >
        <CoveragePanel analysisId={analysisId} />
      </TabPanel>

      {/* Step 3 — Markdown impact report generation and download. */}
      <TabPanel
        id="review-panel-reports"
        labelledby="review-tab-reports"
        active={activeTab === "reports"}
      >
        <ReportsPanel analysisId={analysisId} diffScope={diffResult} />
      </TabPanel>
    </PageContainer>
  );
}
