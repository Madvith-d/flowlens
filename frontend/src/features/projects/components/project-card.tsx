import Link from "next/link";
import { ChevronRight, GitBranch } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { AnalysisStateBadge } from "@/features/projects/components/analysis-state-badge";
import { ProviderBadge } from "@/features/projects/components/provider-badge";
import { formatDate, formatShortHash } from "@/lib/format";
import type { Project } from "@/types/api";

/**
 * Dashboard project card. Shows provider, repository/ref metadata, the
 * latest immutable snapshot, and the latest analysis state — all directly
 * from `Project` response fields. Visibility labels are informational
 * (access is verified server-side at import time).
 *
 * The main action opens the project where it is most useful: the analysis
 * overview when the latest analysis completed, otherwise the workspace to
 * start one. The whole card is one link for keyboard/screen-reader users;
 * all metadata is visible as text (never color-only).
 */
export function ProjectCard({ project }: { project: Project }) {
  const connection = project.github_connection ?? null;
  const snapshot = project.latest_snapshot ?? null;
  const provenance = snapshot?.github_provenance ?? null;
  const commitSha = provenance?.commit_sha ?? snapshot?.content_hash ?? null;
  const analysis = project.latest_analysis ?? null;
  const analysisCompleted =
    analysis?.state === "completed" || analysis?.state === "completed_with_warnings";
  const openHref = `/projects/${project.id}/${analysisCompleted ? "overview" : "workspace"}`;

  return (
    <Card className="group h-full transition-colors hover:border-primary/40">
      <CardContent className="flex h-full flex-col p-5">
        <Link href={openHref} className="flex h-full min-h-36 flex-col gap-3 focus-visible:outline-none">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 truncate font-medium leading-tight">{project.name}</h3>
            <ChevronRight
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-primary"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <ProviderBadge provider={project.source_provider} />
            <AnalysisStateBadge state={analysis?.state} />
          </div>

          <div className="mt-auto space-y-1 text-xs text-muted-foreground">
            {connection ? (
              <p className="truncate">
                <span className="font-medium text-foreground">{connection.full_name}</span>
                {"  ·  "}
                <GitBranch aria-hidden="true" className="inline size-3 align-baseline" />{" "}
                {connection.ref}
                {connection.visibility ? (
                  <>
                    {"  ·  "}
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      {connection.visibility}
                    </Badge>
                  </>
                ) : null}
              </p>
            ) : snapshot ? (
              <p>Uploaded archive · {snapshot.file_count ?? 0} files</p>
            ) : (
              <p>No snapshot yet</p>
            )}
            <p>
              {snapshot ? (
                <>
                  Snapshot {formatDate(snapshot.created_at)}
                  {commitSha ? (
                    <>
                      {"  ·  "}
                      <code title={commitSha}>{formatShortHash(commitSha, 10)}</code>
                    </>
                  ) : null}
                </>
              ) : (
                <>Created {formatDate(project.created_at)}</>
              )}
            </p>
          </div>
        </Link>
      </CardContent>
    </Card>
  );
}
