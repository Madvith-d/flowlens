"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { ProjectCard } from "@/features/projects/components/project-card";
import { listProjects } from "@/features/projects/projects-service";
import { useAsync } from "@/lib/use-async";

/**
 * Projects dashboard — the central entry point to FlowLens. Lists the
 * current user's projects with provider, repository/ref metadata, latest
 * snapshot, and analysis status, all from the real `GET /projects` response.
 * Loading, error, empty, and pagination states are backend-driven.
 */
export function ProjectsDashboard() {
  const [page, setPage] = React.useState(1);
  const { data, loading, error, reload } = useAsync(() => listProjects({ page }), [page]);

  const totalPages = data?.pagination.total_pages ?? 1;
  const total = data?.pagination.total ?? 0;
  const hasProjects = (data?.items.length ?? 0) > 0;

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Your workspace"
        description="Manage your Python repositories and explore their dependencies."
        actions={
          <Button asChild>
            <Link href="/projects/new">
              <Plus aria-hidden="true" className="size-4" /> New project
            </Link>
          </Button>
        }
      />

      {loading ? (
        <div
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          aria-busy="true"
          aria-label="Loading projects"
        >
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="rounded-lg border bg-card p-5">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="mt-3 h-4 w-1/3" />
              <Skeleton className="mt-6 h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorState
          title="Could not load your projects"
          message={error}
          onRetry={reload}
          retryLabel="Try again"
        />
      ) : !hasProjects ? (
        <EmptyState
          title="No projects yet"
          description="Create your first project by uploading a ZIP archive of a Python project or by connecting a GitHub repository through the FlowLens app."
          action={{
            label: "Create a project",
            onClick: () => {
              window.location.assign("/projects/new");
            },
          }}
        />
      ) : data ? (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {total} {total === 1 ? "project" : "projects"}
          </p>

          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((project) => (
              <li key={project.id}>
                <ProjectCard project={project} />
              </li>
            ))}
          </ul>

          {totalPages > 1 ? (
            <nav aria-label="Projects pagination" className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Page {data.pagination.page} of {totalPages}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                >
                  <ChevronLeft aria-hidden="true" className="size-4" /> Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  Next <ChevronRight aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </nav>
          ) : null}
        </>
      ) : null}
    </PageContainer>
  );
}
