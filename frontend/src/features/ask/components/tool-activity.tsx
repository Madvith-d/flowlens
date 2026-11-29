"use client";

import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";

import type { ToolActivity } from "@/types/api";
import { cn } from "@/lib/utils";

/**
 * Tool activity indicators — friendly progress descriptions only; raw tool
 * JSON is never shown to users.
 */
export function ToolActivityRow({
  activity,
  running,
}: {
  activity: ToolActivity;
  running?: boolean;
}) {
  const isError = activity.status === "error";
  const pending = running && activity.status === "ok";
  return (
    <li className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="tool-activity">
      {pending ? (
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
      ) : isError ? (
        <CircleAlert aria-hidden="true" className="size-3.5 text-destructive" />
      ) : (
        <CheckCircle2 aria-hidden="true" className="size-3.5 text-emerald-600" />
      )}
      <span className={cn(isError && "text-destructive")}>
        {activity.summary || `Tool ${activity.tool} ${activity.status}`}
      </span>
    </li>
  );
}

export function ToolActivityList({
  activities,
  runningTool,
}: {
  activities: ToolActivity[];
  runningTool?: string | null;
}) {
  if (!activities.length && !runningTool) return null;
  return (
    <ul className="mt-2 space-y-1" aria-label="Assistant tool activity">
      {activities.map((activity, index) => (
        <ToolActivityRow key={`${activity.tool}-${index}`} activity={activity} />
      ))}
      {runningTool ? (
        <ToolActivityRow
          activity={{ tool: runningTool, status: "ok", summary: runningTool }}
          running
        />
      ) : null}
    </ul>
  );
}
