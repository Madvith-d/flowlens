"use client";

import * as React from "react";
import { Database, RefreshCw, CircleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { RepositoryIndex } from "@/types/api";

/**
 * Indexing status card: shows the persisted lifecycle state and real
 * counters (never fabricated percentages), with start/retry actions.
 */
export function IndexingStatusCard({
  status,
  busy,
  onStart,
  onRetry,
  className,
}: {
  status: RepositoryIndex | null;
  /** True while a start/retry request is in flight. */
  busy?: boolean;
  onStart: () => void;
  onRetry: (force: boolean) => void;
  className?: string;
}) {
  const state = status?.status ?? "not_indexed";
  const active = state === "queued" || state === "running";
  const failed = state === "failed";
  const ready = state === "ready";

  return (
    <Card className={className}>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Database aria-hidden="true" className="size-4 text-muted-foreground" />
          Repository index
          <RepositoryIndexBadge state={state} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {state === "not_indexed" ? (
          <p className="text-muted-foreground">
            This analysis has not been indexed yet. Indexing extracts and embeds
            repository content so Ask FlowLens can answer grounded questions.
          </p>
        ) : null}
        {active ? (
          <p className="text-muted-foreground" aria-live="polite">
            Indexing repository content…
          </p>
        ) : null}
        {ready ? (
          <p className="text-muted-foreground">
            {status?.total_chunks ?? 0} chunks across {status?.processed_files ?? 0} files are
            indexed{status?.embedding_model ? ` (${status.embedding_model})` : ""}.
          </p>
        ) : null}
        {failed ? (
          <div role="alert" className="flex items-start gap-2 text-destructive">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">Indexing failed.</p>
              {status?.error_message ? (
                <p className="text-muted-foreground">{status.error_message}</p>
              ) : null}
            </div>
          </div>
        ) : null}
        {active && status ? (
          <dl className="grid grid-cols-3 gap-2 text-xs text-muted-foreground">
            <div>
              <dt className="sr-only">Files processed</dt>
              <dd data-testid="index-files-progress">
                {status.processed_files ?? 0} / {status.total_files ?? 0} files
              </dd>
            </div>
            <div>
              <dt className="sr-only">Embedded chunks</dt>
              <dd data-testid="index-chunks-progress">embedded {status.embedded_chunks ?? 0} chunks</dd>
            </div>
            <div>
              <dt className="sr-only">Failed chunks</dt>
              <dd>{(status.failed_chunks ?? 0) > 0 ? `${status.failed_chunks} failed` : "no failures"}</dd>
            </div>
          </dl>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {state === "not_indexed" || failed ? (
            <Button size="sm" onClick={onStart} disabled={busy} aria-label="Start indexing">
              {failed ? "Start indexing" : "Index this analysis"}
            </Button>
          ) : null}
          {failed ? (
            <Button size="sm" variant="outline" onClick={() => onRetry(false)} disabled={busy}>
              <RefreshCw aria-hidden="true" className="size-4" />
              Retry
            </Button>
          ) : null}
          {ready ? (
            <Button size="sm" variant="outline" onClick={() => onRetry(true)} disabled={busy}>
              <RefreshCw aria-hidden="true" className="size-4" />
              Re-index
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function RepositoryIndexBadge({ state }: { state: string }) {
  if (state === "ready") {
    return <Badge variant="success">Ready</Badge>;
  }
  if (state === "failed" || state === "retry") {
    return <Badge variant="destructive">Failed</Badge>;
  }
  if (state === "queued" || state === "running") {
    return <Badge variant="warning">Indexing</Badge>;
  }
  return <Badge variant="secondary">Not indexed</Badge>;
}
