"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileDiff, LayoutDashboard, Network, PlayCircle, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer } from "@/components/layout/page-container";
import { ProjectNavigation } from "@/components/layout/project-navigation";
import { SectionHeader } from "@/components/layout/page-header";
import { formatDateTime, formatShortHash } from "@/lib/format";
import { errorMessage, useAsync } from "@/lib/use-async";
import { getProject, listSnapshots } from "@/features/projects/projects-service";
import { startAnalysis } from "@/features/analysis/analysis-service";
import { AnalysisCard } from "@/features/analysis/components/analysis-card";
import { SymbolBrowser } from "@/features/analysis/components/symbol-browser";
import { useAnalysisStatus } from "@/features/analysis/use-analysis-status";
import type { AnalysisRun, Snapshot } from "@/types/api";

/**
 * Project workspace: three areas — repository/snapshot information, the
 * analysis lifecycle, and symbol browsing.
 *
 * Rules honored here:
 * - No fabricated progress or results; every state value is an API response.
 * - Analyses are started against a specific immutable snapshot id.
 * - Older snapshots have no server-known "latest analysis" state (the
 *   contract only exposes `Project.latest_analysis`), so their status shows
 *   as unknown rather than invented.
 */
export default function ProjectWorkspacePage() {
  const params = useParams<{ project_id: string }>();
  const projectId = params.project_id;

  const project = useAsync(() => getProject(projectId), [projectId]);
  const snapshots = useAsync(() => listSnapshots(projectId, { perPage: 50 }), [projectId]);

  const snapshotItems = snapshots.data?.items ?? null;

  // Selected snapshot defaults to the project's latest; the user can pick any
  // other immutable snapshot from the selector.
  const [selectedSnapshotId, setSelectedSnapshotId] = React.useState<string | null>(null);
  const selectedSnapshot: Snapshot | null = React.useMemo(() => {
    if (selectedSnapshotId) {
      return snapshotItems?.find((item) => item.id === selectedSnapshotId) ?? null;
    }
    return project.data?.latest_snapshot ?? snapshotItems?.[0] ?? null;
  }, [selectedSnapshotId, snapshotItems, project.data?.latest_snapshot]);

  // If the selected snapshot disappears (e.g. list reload), fall back to latest.
  React.useEffect(() => {
    if (selectedSnapshotId && snapshotItems && !snapshotItems.some((s) => s.id === selectedSnapshotId)) {
      setSelectedSnapshotId(null);
    }
  }, [selectedSnapshotId, snapshotItems]);

  // Analysis runs started in this session, keyed by snapshot id. Runs not
  // started here are only known through `Project.latest_analysis`.
  const [sessionRuns, setSessionRuns] = React.useState<Record<string, AnalysisRun>>({});

  const latestAnalysis = project.data?.latest_analysis ?? null;
  const latestBelongsToSelected =
    latestAnalysis !== null && selectedSnapshot !== null &&
    latestAnalysis.snapshot_id === selectedSnapshot.id;

  const effectiveRun: AnalysisRun | null = React.useMemo(() => {
    if (!selectedSnapshot) return null;
    const sessionRun = sessionRuns[selectedSnapshot.id];
    const candidate = sessionRun ?? (latestBelongsToSelected ? latestAnalysis : null);
    // Prefer whichever run is newer (a fresh start supersedes an old one).
    if (sessionRun && latestBelongsToSelected && latestAnalysis) {
      return latestAnalysis.created_at > sessionRun.created_at ? latestAnalysis : sessionRun;
    }
    return candidate;
  }, [selectedSnapshot, sessionRuns, latestBelongsToSelected, latestAnalysis]);

  const status = useAnalysisStatus(effectiveRun);
  const analysis = status.analysis;

  const [starting, setStarting] = React.useState(false);
  const [startError, setStartError] = React.useState<string | null>(null);

  // A run is in progress for the selected snapshot when its state is pending.
  const pendingRun = analysis !== null && (analysis.state === "queued" || analysis.state === "running");
  const analysisCompleted =
    analysis !== null && (analysis.state === "completed" || analysis.state === "completed_with_warnings");

  const startAnalysisRun = async () => {
    if (!selectedSnapshot) return;
    setStartError(null);
    setStarting(true);
    try {
      const run = await startAnalysis(selectedSnapshot.id);
      setSessionRuns((current) => ({ ...current, [selectedSnapshot.id]: run }));
      toast.success("Analysis started", {
        description: "The snapshot analysis was queued. Status updates automatically.",
      });
    } catch (cause) {
      setStartError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  // Refresh project data when a polled run reaches a terminal state so
  // `Project.latest_analysis` stays authoritative. `finishedRef` guards
  // against repeat reloads when the effect re-runs.
  const finishedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (
      analysis &&
      (analysis.state === "completed" ||
        analysis.state === "completed_with_warnings" ||
        analysis.state === "failed") &&
      finishedRef.current !== analysis.id
    ) {
      finishedRef.current = analysis.id;
      project.reload();
    }
  }, [analysis, project]);

  const projectData = project.data;
  // Preserve the completed analysis context in cross-page links.
  const analysisQuery = analysisCompleted && analysis ? `?analysis=${analysis.id}` : "";

  return (
    <PageContainer className="space-y-6">
      {project.loading ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading project workspace">
          <ProjectNavigation project={null} loading />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : project.error ? (
        /does not exist|not owned by you|not found/i.test(project.error) ? (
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
        )
      ) : projectData ? (
        <>
          <ProjectNavigation project={projectData} analysisId={analysisQuery ? analysis?.id : null} />

          {!selectedSnapshot ? (
            <EmptyState
              title="No source snapshot yet"
              description={
                projectData.source_provider === "github"
                  ? "This project has no source snapshot. Refresh the GitHub connection from the project settings to import one."
                  : "This project has no source snapshot. Create it again with a ZIP upload to add one."
              }
              action={{
                label: "Open project settings",
                onClick: () => {
                  window.location.assign(`/projects/${projectId}`);
                },
              }}
            />
          ) : (
            <>
              {/* Area 1 — repository & snapshot information (compact toolbar). */}
              <section
                aria-labelledby="workspace-snapshot"
                className="rounded-lg border bg-card px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <div className="min-w-64">
                    <label htmlFor="snapshot-select" className="text-xs font-medium text-muted-foreground">
                      <span id="workspace-snapshot" className="sr-only">
                        Snapshot —{" "}
                      </span>
                      Analyzed snapshot
                    </label>
                    <select
                      id="snapshot-select"
                      className="mt-1 h-8 w-full rounded-md border border-input bg-card px-2.5 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      value={selectedSnapshot.id}
                      onChange={(event) => setSelectedSnapshotId(event.target.value)}
                    >
                      {(snapshotItems ?? []).map((snapshot) => (
                        <option key={snapshot.id} value={snapshot.id}>
                          {formatDateTime(snapshot.created_at)}
                          {snapshot.github_provenance
                            ? ` · ${snapshot.github_provenance.ref} @ ${formatShortHash(snapshot.github_provenance.commit_sha, 8)}`
                            : ` · ${formatShortHash(snapshot.content_hash, 8)}`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <SnapshotMetadata snapshot={selectedSnapshot} />
                </div>
              </section>

              {/* Area 2 — analysis lifecycle and actions. */}
              <section aria-labelledby="workspace-analysis" className="space-y-4">
                <SectionHeader
                  id="workspace-analysis"
                  title="Analysis"
                  description="Analyses run against one immutable snapshot; switching snapshots never changes historical results. FlowLens parses source without executing it."
                />

                {analysis ? (
                  <AnalysisCard
                    analysis={analysis}
                    pollLimitReached={status.pollLimitReached}
                    pollError={status.pollError}
                    onManualRefresh={status.refresh}
                  />
                ) : (
                  <NoAnalysisCard
                    hasLatestForOther={latestAnalysis !== null && !latestBelongsToSelected}
                    onStart={() => void startAnalysisRun()}
                    starting={starting}
                    startError={startError}
                    selectedSnapshotId={selectedSnapshot.id}
                  />
                )}

                {/* Retry a failed analysis (same immutable snapshot). */}
                {analysis && analysis.state === "failed" ? (
                  <Card>
                    <CardContent className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-muted-foreground">
                        The last run for this snapshot failed. You can start a new
                        analysis — the snapshot is immutable, so conditions are identical.
                      </p>
                      <Button onClick={() => void startAnalysisRun()} disabled={starting}>
                        <PlayCircle aria-hidden="true" className="size-4" />
                        {starting ? "Starting…" : "Retry analysis"}
                      </Button>
                    </CardContent>
                  </Card>
                ) : null}

                {startError ? (
                  <Alert variant="destructive">
                    <AlertTitle>Could not start the analysis</AlertTitle>
                    <AlertDescription>{startError}</AlertDescription>
                  </Alert>
                ) : null}

                {analysisCompleted && analysis ? (
                  analysis.python_file_count === 0 ? (
                    <EmptyState
                      icon={TriangleAlert}
                      title="No Python files in this snapshot"
                      description="The analysis completed without parsing any Python files. Nothing to browse — check that the snapshot contains Python source."
                    />
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild>
                        <Link href={`/projects/${projectId}/overview${analysisQuery}`}>
                          <LayoutDashboard aria-hidden="true" className="size-4" />
                          Open analysis overview
                        </Link>
                      </Button>
                      <Button asChild variant="outline">
                        <Link href={`/projects/${projectId}/graph${analysisQuery}`}>
                          <Network aria-hidden="true" className="size-4" />
                          Dependency graph
                        </Link>
                      </Button>
                      <Button asChild variant="outline">
                        <Link href={`/projects/${projectId}/review${analysisQuery}`}>
                          <FileDiff aria-hidden="true" className="size-4" />
                          Change review &amp; reports
                        </Link>
                      </Button>
                    </div>
                  )
                ) : pendingRun ? (
                  <p className="text-sm text-muted-foreground">
                    Symbols become searchable once the analysis completes.
                  </p>
                ) : null}
              </section>

              {/* Area 3 — symbol browsing (secondary to the analysis workflow). */}
              {analysisCompleted && analysis && analysis.python_file_count !== 0 ? (
                <section aria-labelledby="workspace-symbols" className="space-y-4">
                  <SectionHeader
                    id="workspace-symbols"
                    title="Symbols"
                    description="Search the extracted symbol catalogue of this analysis run."
                  />
                  <SymbolBrowser analysisId={analysis.id} />
                </section>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </PageContainer>
  );
}

/** Inline metadata of the selected snapshot (from the API, never inferred). */
function SnapshotMetadata({ snapshot }: { snapshot: Snapshot }) {
  return (
    <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
      <div className="flex items-center gap-1.5">
        <dt className="sr-only">Snapshot</dt>
        <dd title={snapshot.content_hash}>
          {formatShortHash(snapshot.content_hash, 10)}
          {typeof snapshot.file_count === "number" ? ` · ${snapshot.file_count} files` : ""}
        </dd>
      </div>
      {snapshot.github_provenance ? (
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Commit</dt>
          <dd title={snapshot.github_provenance.commit_sha}>
            commit {formatShortHash(snapshot.github_provenance.commit_sha, 10)}
          </dd>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Source</dt>
          <dd>ZIP upload</dd>
        </div>
      )}
    </dl>
  );
}

/**
 * Honest "no known analysis" state. For the project's latest snapshot this
 * simply means none exists yet; for older snapshots the status is unknown
 * because the contract exposes no per-snapshot analysis history.
 */
function NoAnalysisCard({
  hasLatestForOther,
  onStart,
  starting,
  startError,
  selectedSnapshotId,
}: {
  hasLatestForOther: boolean;
  onStart: () => void;
  starting: boolean;
  startError: string | null;
  selectedSnapshotId: string;
}) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4 py-5">
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">
            {hasLatestForOther
              ? "No status is recorded for this snapshot"
              : "This snapshot has not been analyzed yet"}
          </p>
          <p className="text-sm text-muted-foreground">
            {hasLatestForOther
              ? "The project's latest analysis belongs to a different snapshot. Start a new run to analyze this one."
              : "Start a run to extract the snapshot's symbols and dependencies."}
          </p>
          {startError ? (
            <p role="alert" className="text-sm text-destructive">
              {startError}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <Button onClick={onStart} disabled={starting}>
            <PlayCircle aria-hidden="true" className="size-4" />
            {starting ? "Starting…" : "Analyze this snapshot"}
          </Button>
          {/* Snapshot id surfaced for support/debugging context */}
          <p className="font-mono text-[11px] text-muted-foreground/70" title={selectedSnapshotId}>
            snapshot {selectedSnapshotId}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
