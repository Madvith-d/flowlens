"use client";

import * as React from "react";
import { ExternalLink, FileCode2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsync } from "@/lib/use-async";
import {
  getSourcePreview,
  githubSourceUrl,
  sourceLoadError,
} from "@/features/source-evidence/source-service";
import { SourceCodeViewer } from "@/features/source-evidence/components/source-code-viewer";
import { ErrorState } from "@/components/ui/states";

/**
 * Source evidence drawer (Upgrade 1, Phase 5).
 *
 * Opens from a graph edge, an impact path step, or a node relationship to
 * show the exact snapshot line that established a dependency: file path,
 * line numbers, highlighted evidence line with surrounding context, and the
 * relationship kind/confidence. A "View on GitHub" link (when commit
 * metadata is available) points at the immutable commit SHA — never the
 * mutable default branch. Closing returns to the previous analysis context.
 */
export interface SourceEvidenceTarget {
  file_path: string;
  line?: number | null;
  kind?: string | null;
  confidence?: string | null;
  resolver?: string | null;
}

const CONTEXT_LINES = 8;
const MAX_PREVIEW_LINES = 200;

export function SourceEvidenceDrawer({
  open,
  target,
  analysisId,
  githubProvenance,
  onClose,
}: {
  open: boolean;
  target: SourceEvidenceTarget | null;
  analysisId: string;
  /** Snapshot GitHub provenance; null for ZIP uploads (no GitHub link). */
  githubProvenance: { full_name: string; commit_sha: string } | null;
  onClose: () => void;
}) {
  const focusLine = typeof target?.line === "number" && target.line >= 1 ? target.line : null;

  // Bounded request window around the evidence line (or the file head).
  const range = React.useMemo(() => {
    if (!target) return { start_line: 1, end_line: MAX_PREVIEW_LINES };
    if (focusLine === null) return { start_line: 1, end_line: MAX_PREVIEW_LINES };
    const start = Math.max(1, focusLine - CONTEXT_LINES);
    const end = Math.min(focusLine + CONTEXT_LINES, start + MAX_PREVIEW_LINES - 1);
    return { start_line: start, end_line: end };
  }, [target, focusLine]);

  const preview = useAsync(
    () =>
      target
        ? getSourcePreview(analysisId, {
            file_path: target.file_path,
            start_line: range.start_line,
            end_line: range.end_line,
            highlight_line: focusLine ?? undefined,
          }).catch((cause) => {
            throw new Error(sourceLoadError(cause));
          })
        : Promise.resolve(null),
    [analysisId, target?.file_path, focusLine, range.start_line, range.end_line, open]
  );

  const data = preview.data;
  const githubUrl =
    data && githubProvenance
      ? githubSourceUrl({
          repositoryFullName: githubProvenance.full_name,
          commitSha: githubProvenance.commit_sha,
          filePath: data.file_path,
          startLine: focusLine,
          endLine: focusLine,
        })
      : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <FileCode2 aria-hidden="true" className="size-5" />
            Source evidence
            {target?.kind ? <Badge variant="secondary">{target.kind}</Badge> : null}
            {target?.confidence ? (
              <Badge variant={target.confidence === "low" ? "warning" : "outline"}>
                {target.confidence} confidence
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            The highlighted line is the stored source location that established this
            relationship.{" "}
            {target?.resolver ? `Resolved by the ${target.resolver} strategy. ` : ""}
            Source is read from the immutable snapshot — it is never executed.
          </DialogDescription>
        </DialogHeader>

        {target ? (
          <div className="space-y-3">
            <p className="font-mono text-xs" data-testid="source-evidence-file">
              {target.file_path}
              {focusLine !== null ? `:${focusLine}` : ""}
            </p>

            {preview.loading ? (
              <div className="space-y-2" aria-busy="true" aria-label="Loading source preview">
                <Skeleton className="h-40 w-full" />
              </div>
            ) : preview.error ? (
              <ErrorState
                title="Could not load the source preview"
                message={preview.error}
                onRetry={preview.reload}
              />
            ) : data && data.lines.length > 0 ? (
              <SourceCodeViewer
                lines={data.lines}
                highlightLines={data.highlight_lines}
                startLineLabel="lines"
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                No lines were returned for this range.
              </p>
            )}

            {data ? (
              <p className="text-xs text-muted-foreground">
                Showing lines {data.start_line}–{data.end_line} of {data.total_lines} in{" "}
                {data.file_path}.
              </p>
            ) : null}

            {githubUrl ? (
              <Button asChild variant="outline" size="sm">
                <a
                  href={githubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Opens the exact file and line at the analyzed commit on GitHub"
                >
                  <ExternalLink aria-hidden="true" className="size-4" />
                  View on GitHub
                </a>
              </Button>
            ) : githubProvenance ? null : (
              <p className="text-xs text-muted-foreground">
                This snapshot came from a ZIP upload, so no GitHub link is available.
              </p>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
