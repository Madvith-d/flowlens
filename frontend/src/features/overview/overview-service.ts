import { apiClient } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";
import { errorMessage } from "@/lib/use-async";
import type { AnalysisOverview } from "@/types/api";

/**
 * Overview service — typed wrapper for the overview endpoint group in
 * `contracts/openapi.yaml`:
 *
 * - `GET /api/v1/analyses/{analysis_id}/overview`
 *
 * Every value is computed by the backend from stored analysis records; the
 * frontend never fabricates statistics, hotspots, or diagnostics.
 */

/** `GET /api/v1/analyses/{analysis_id}/overview` — analysis summary. */
export function getAnalysisOverview(
  analysisId: string,
  signal?: AbortSignal
): Promise<AnalysisOverview> {
  return apiClient.get<AnalysisOverview>(
    `/api/v1/analyses/${analysisId}/overview`,
    undefined,
    signal
  );
}

/**
 * Map an API error to an overview-specific message. `ANALYSIS_NOT_READY` is
 * the known case (overview requested for a still-pending analysis).
 */
export function overviewLoadError(cause: unknown): string {
  if (cause instanceof ApiError && cause.code === "ANALYSIS_NOT_READY") {
    return "The overview is not available yet — the analysis is still in progress.";
  }
  return errorMessage(cause);
}
