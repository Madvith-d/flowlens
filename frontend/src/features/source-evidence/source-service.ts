import { apiClient } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";
import { errorMessage } from "@/lib/use-async";
import type { SourcePreview } from "@/types/api";

/**
 * Source evidence service — typed wrapper for the source endpoint group in
 * `contracts/openapi.yaml`:
 *
 * - `GET /api/v1/analyses/{analysis_id}/source`
 *
 * Content comes from the stored snapshot only; the backend enforces
 * ownership, catalog membership, path safety, and the 200-line bound.
 */

/** `GET /api/v1/analyses/{analysis_id}/source` — bounded source preview. */
export function getSourcePreview(
  analysisId: string,
  params: {
    file_path: string;
    start_line?: number;
    end_line?: number;
    highlight_line?: number;
  },
  signal?: AbortSignal
): Promise<SourcePreview> {
  return apiClient.get<SourcePreview>(
    `/api/v1/analyses/${analysisId}/source`,
    {
      file_path: params.file_path,
      start_line: params.start_line,
      end_line: params.end_line,
      highlight_line: params.highlight_line,
    },
    signal
  );
}

/** Map an API error to a source-preview-specific message. */
export function sourceLoadError(cause: unknown): string {
  if (cause instanceof ApiError && cause.code === "SOURCE_FILE_NOT_FOUND") {
    return "This file is not part of the analyzed snapshot (or is no longer available).";
  }
  if (cause instanceof ApiError && cause.code === "VALIDATION_ERROR") {
    return "The requested source range is invalid — it may exceed the 200-line preview limit.";
  }
  return errorMessage(cause);
}

/**
 * Immutable GitHub source URL for the exact file and line range, built from
 * the snapshot's commit SHA (never the mutable default branch). Returns
 * null when the provenance needed for a stable link is unavailable.
 */
export function githubSourceUrl(options: {
  repositoryFullName: string;
  commitSha: string;
  filePath: string;
  startLine?: number | null;
  endLine?: number | null;
}): string | null {
  const { repositoryFullName, commitSha, filePath, startLine, endLine } = options;
  if (!repositoryFullName || !commitSha || !filePath) return null;
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const lineFragment =
    typeof startLine === "number" && typeof endLine === "number" && endLine > startLine
      ? `#L${startLine}-L${endLine}`
      : typeof startLine === "number"
        ? `#L${startLine}`
        : "";
  return `https://github.com/${repositoryFullName}/blob/${commitSha}/${encodedPath}${lineFragment}`;
}
