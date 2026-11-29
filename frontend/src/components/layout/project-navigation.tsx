"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AnalysisStateBadge } from "@/features/projects/components/analysis-state-badge";
import { ProviderBadge } from "@/features/projects/components/provider-badge";
import { formatShortHash } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Project } from "@/types/api";

type ProjectTab = "overview" | "workspace" | "graph" | "review" | "ask" | "settings";

const TABS: ReadonlyArray<{ key: Exclude<ProjectTab, "settings">; label: string; segment: string }> = [
  { key: "overview", label: "Overview", segment: "overview" },
  { key: "workspace", label: "Workspace", segment: "workspace" },
  { key: "graph", label: "Dependency graph", segment: "graph" },
  { key: "review", label: "Change review", segment: "review" },
  { key: "ask", label: "Ask FlowLens", segment: "ask" },
];

/**
 * Shared project header + tab navigation, rendered by every
 * `/projects/{id}/*` page so the project identity, provider, analysis
 * status, and navigation stay identical while moving between destinations.
 *
 * `analysisId` preserves the `?analysis=` query parameter across tabs when
 * the current URL carries one, so a scoped analysis context is never lost.
 */
export function ProjectNavigation({
  project,
  loading = false,
  analysisId,
  active,
}: {
  project: Project | null;
  loading?: boolean;
  /** `?analysis=` value to preserve across tab links (optional). */
  analysisId?: string | null;
  /** Override the active tab (defaults to the current route segment). */
  active?: ProjectTab;
}) {
  const pathname = usePathname();
  const routeSegment = pathname.split("/").filter(Boolean).pop() ?? "";
  const current: ProjectTab =
    active ?? (TABS.some((tab) => tab.segment === routeSegment) ? (routeSegment as ProjectTab) : "settings");

  if (loading || !project) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading project">
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="flex gap-1 border-b pb-3">
          {TABS.map((tab) => (
            <Skeleton key={tab.key} className="h-6 w-24" />
          ))}
        </div>
      </div>
    );
  }

  const query = analysisId ? `?analysis=${encodeURIComponent(analysisId)}` : "";
  const connection = project.github_connection ?? null;
  const snapshot = project.latest_snapshot ?? null;
  const provenance = snapshot?.github_provenance ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{project.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <ProviderBadge provider={project.source_provider} />
            <AnalysisStateBadge state={project.latest_analysis?.state} />
          </div>
          <p className="mt-2 truncate text-sm text-muted-foreground">
            {connection
              ? `${connection.full_name} · ${connection.ref}`
              : snapshot
                ? `ZIP upload · snapshot ${formatShortHash(snapshot.content_hash, 10)}`
                : "No snapshot yet"}
            {provenance ? ` · commit ${formatShortHash(provenance.commit_sha, 10)}` : ""}
          </p>
        </div>
        <Button asChild variant="outline" size="sm" aria-current={current === "settings" ? "page" : undefined}>
          <Link href={`/projects/${project.id}`}>
            <Settings2 aria-hidden="true" className="size-4" />
            Project settings
          </Link>
        </Button>
      </div>

      <nav aria-label="Project sections" className="mt-6">
        <ol className="-mb-px flex flex-wrap gap-1 border-b">
          {TABS.map((tab) => {
            const isActive = current === tab.key;
            return (
              <li key={tab.key}>
                <Link
                  href={`/projects/${project.id}/${tab.segment}${query}`}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
                  )}
                >
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}
