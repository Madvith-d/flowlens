"use client";

import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

/**
 * Route-derived breadcrumb shown in the topbar. ID segments (project ids)
 * are skipped — the project's own header on every project page carries its
 * name; here the breadcrumb names the current destination only.
 */
const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  projects: "Projects",
  new: "New project",
  workspace: "Workspace",
  overview: "Overview",
  graph: "Dependency graph",
  review: "Change review",
  settings: "Settings",
};

export function BreadcrumbNav() {
  const pathname = usePathname();
  const crumbs = (pathname.split("/").filter(Boolean) ?? [])
    .map((segment) => SEGMENT_LABELS[segment])
    .filter((label): label is string => Boolean(label));

  if (crumbs.length === 0) {
    return <span className="text-sm font-medium text-muted-foreground">FlowLens</span>;
  }

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1.5 text-sm">
        {crumbs.map((label, index) => {
          const isCurrent = index === crumbs.length - 1;
          return (
            <li key={`${label}-${index}`} className="flex items-center gap-1.5">
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground/60">
                  /
                </span>
              ) : null}
              <span
                aria-current={isCurrent ? "page" : undefined}
                title={label}
                className={cn(
                  "max-w-48 truncate",
                  isCurrent ? "font-medium text-foreground" : "text-muted-foreground"
                )}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
