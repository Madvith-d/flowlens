import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * FlowLens brand mark: a lens over the code under inspection. Simple vector
 * geometry (circle + handle + focus dot) in the primary color — no gradient,
 * no decoration beyond the one shape.
 */
export function FlowLensMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground",
        className
      )}
    >
      <svg viewBox="0 0 20 20" fill="none" className="size-[18px]">
        <circle cx="9" cy="9" r="5.25" stroke="currentColor" strokeWidth="1.75" />
        <path d="M13.1 13.1 L17 17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        <circle cx="9" cy="9" r="1.75" fill="currentColor" />
      </svg>
    </span>
  );
}

/** Brand lockup (mark + wordmark) linking to the dashboard. */
export function BrandLink({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <Link
      href="/dashboard"
      className={cn(
        "flex h-9 items-center gap-2.5 rounded-md font-semibold tracking-tight",
        collapsed ? "justify-center px-0" : "px-1.5"
      )}
      aria-label="FlowLens home"
      data-tip={collapsed ? "FlowLens" : undefined}
    >
      <FlowLensMark className={collapsed ? "size-8" : "size-7"} />
      {!collapsed ? <span className="text-[15px]">FlowLens</span> : null}
    </Link>
  );
}
