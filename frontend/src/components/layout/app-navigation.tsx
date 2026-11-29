"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Sidebar navigation link with active-route highlighting. When collapsed, the
 * label hides and a CSS tooltip (data-tip) carries it instead.
 */
export function SidebarLink({
  href,
  icon: Icon,
  label,
  collapsed = false,
  exact = false,
  onNavigate,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  collapsed?: boolean;
  /** Match only the exact route (e.g. Dashboard highlights nowhere else). */
  exact?: boolean;
  /** Close the mobile drawer after following the link. */
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = exact
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      title={collapsed ? label : undefined}
      data-tip={collapsed ? label : undefined}
      className={cn(
        "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors",
        collapsed && "nav-tooltip justify-center px-0",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {!collapsed ? <span className="truncate">{label}</span> : null}
    </Link>
  );
}
