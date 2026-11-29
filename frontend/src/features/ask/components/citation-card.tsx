"use client";

import { ExternalLink } from "lucide-react";

import type { Citation } from "@/types/api";
import { cn } from "@/lib/utils";

/**
 * One clickable source citation. Clicking opens the shared source evidence
 * drawer at the cited line range — never a second source viewer.
 */
export function CitationCard({
  citation,
  onSelect,
  className,
}: {
  citation: Citation;
  onSelect: (citation: Citation) => void;
  className?: string;
}) {
  const fileName = citation.file_path.split("/").pop() ?? citation.file_path;
  const sameLine = citation.end_line === citation.start_line;
  return (
    <button
      type="button"
      onClick={() => onSelect(citation)}
      data-testid={`citation-${fileName}`}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-left text-xs transition-colors hover:border-primary/60 hover:bg-accent",
        className
      )}
      aria-label={`Open source: ${citation.file_path}, lines ${citation.start_line} to ${citation.end_line}`}
    >
      <ExternalLink aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate font-mono">{fileName}</span>
      <span className="shrink-0 font-mono text-muted-foreground">
        {citation.start_line}
        {sameLine ? "" : `–${citation.end_line}`}
      </span>
    </button>
  );
}

/** Grouped "Sources" block for an assistant answer. */
export function CitationList({
  citations,
  onSelect,
}: {
  citations: Citation[];
  onSelect: (citation: Citation) => void;
}) {
  if (!citations.length) return null;
  return (
    <div className="mt-3 space-y-1.5" data-testid="citation-list">
      <p className="text-xs font-medium text-muted-foreground">Sources</p>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((citation, index) => (
          <CitationCard
            key={`${citation.file_path}-${citation.start_line}-${citation.end_line}-${index}`}
            citation={citation}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}
