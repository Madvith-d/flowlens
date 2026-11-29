"use client";

import * as React from "react";

import { getAssistantIndexStatus } from "@/features/ask/ask-service";
import type { RepositoryIndex } from "@/types/api";

/**
 * Index status with bounded polling while indexing is in progress
 * (modeled on `useAnalysisStatus`): 2s interval, capped attempts, manual
 * refresh. Never fabricates progress — it renders persisted counters only.
 */
export function useAssistantIndex(projectId: string, analysisId: string) {
  const [status, setStatus] = React.useState<RepositoryIndex | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);

  const refresh = React.useCallback(() => setNonce((n) => n + 1), []);

  React.useEffect(() => {
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      attempts += 1;
      try {
        const result = await getAssistantIndexStatus(projectId, analysisId);
        if (!active) return;
        setStatus(result);
        setError(null);
        setLoading(false);
        if (result.status === "queued" || result.status === "running") {
          if (attempts < 600) {
            timer = setTimeout(load, 2000);
          }
        }
      } catch (cause) {
        if (!active) return;
        setLoading(false);
        setError(cause instanceof Error ? cause.message : "Could not load index status.");
      }
    };

    setLoading(true);
    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [projectId, analysisId, nonce]);

  return { status, loading, error, refresh };
}
