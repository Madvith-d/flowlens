"use client";

import Link from "next/link";
import { FileArchive, FolderGit2, LayoutDashboard, PanelLeftClose, PanelLeftOpen, Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SidebarLink } from "@/components/layout/app-navigation";
import { BrandLink } from "@/components/layout/flowlens-mark";
import { UserMenu } from "@/components/layout/user-menu";
import { listProjects } from "@/features/projects/projects-service";
import { cn } from "@/lib/utils";
import { useAsync } from "@/lib/use-async";

const RECENT_PROJECTS_LIMIT = 5;

/**
 * Application sidebar: workspace navigation, the user's recent projects
 * (real `GET /projects` data — never placeholders), Settings, and the
 * account menu. Rendered as the fixed desktop sidebar and inside the mobile
 * navigation drawer; `collapsed` switches to icon-only navigation with CSS
 * tooltips.
 */
export function AppSidebar({
  collapsed = false,
  onToggleCollapse,
  mobile = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** Mobile drawer: full-width layout, no collapse control. */
  mobile?: boolean;
  /** Close the mobile drawer after a navigation action. */
  onNavigate?: () => void;
}) {
  const recent = useAsync(() => listProjects({ page: 1, perPage: RECENT_PROJECTS_LIMIT }), []);
  const recentProjects = recent.data?.items ?? null;

  return (
    <div className="flex h-full flex-col">
      {/* Brand + collapse control */}
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b",
          collapsed ? "justify-center px-2" : "justify-between px-4"
        )}
      >
        <BrandLink collapsed={collapsed} />
        {!mobile && onToggleCollapse ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden="true" className="size-4" />
            ) : (
              <PanelLeftClose aria-hidden="true" className="size-4" />
            )}
          </Button>
        ) : null}
      </div>

      {/* Navigation */}
      <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
        {!collapsed ? (
          <p className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground/80">Workspace</p>
        ) : null}
        <ul className={cn("space-y-1", collapsed && "flex flex-col items-center")}>
          <li>
            <SidebarLink href="/dashboard" icon={LayoutDashboard} label="Dashboard" collapsed={collapsed} onNavigate={onNavigate} />
          </li>
          <li>
            <SidebarLink href="/projects/new" icon={FolderGit2} label="New project" collapsed={collapsed} onNavigate={onNavigate} />
          </li>
        </ul>

        {/* Recent projects — real data only; the section hides on error. */}
        {recentProjects && recentProjects.length > 0 ? (
          <div className="mt-6">
            {!collapsed ? (
              <p className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground/80">
                Recent projects
              </p>
            ) : (
              <div className="mx-auto my-3 h-px w-6 bg-border" aria-hidden="true" />
            )}
            <ul className={cn("space-y-0.5", collapsed && "flex flex-col items-center")}>
              {recentProjects.map((project) => (
                <li key={project.id}>
                  <Link
                    href={`/projects/${project.id}/overview`}
                    onClick={onNavigate}
                    title={collapsed ? project.name : undefined}
                    data-tip={collapsed ? project.name : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-muted",
                      collapsed && "nav-tooltip h-9 justify-center px-0"
                    )}
                  >
                    {project.source_provider === "github" ? (
                      <FolderGit2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <FileArchive aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    {!collapsed ? (
                      <span className="truncate text-muted-foreground">{project.name}</span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </nav>

      {/* Footer: Settings + account */}
      <div className="shrink-0 border-t p-3">
        <ul className={cn("mb-1 space-y-1", collapsed && "flex flex-col items-center")}>
          <li>
            <SidebarLink href="/settings" icon={Settings} label="Settings" collapsed={collapsed} onNavigate={onNavigate} />
          </li>
        </ul>
        <UserMenu collapsed={collapsed} onNavigate={onNavigate} />
      </div>
    </div>
  );
}
