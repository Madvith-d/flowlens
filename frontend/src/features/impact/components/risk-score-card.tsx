"use client";

import * as React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { RiskScore } from "@/types/api";

/**
 * Risk score display (Upgrade 1, Phase 3 redesign).
 *
 * The primary view answers "what does this score mean and what drove it":
 * the score out of 100, its interpretation as a prioritization heuristic,
 * the directly/indirectly impacted counts, and the top contributing factors
 * ranked by their actual score contribution (applied weight × normalized
 * value). The full technical breakdown (raw values, weights, included /
 * excluded status, version, caveats) stays available under the collapsible
 * "How is this score calculated?" section — transparency is never hidden.
 *
 * All numbers come verbatim from the backend `RiskScore` response; the
 * frontend never recalculates or re-weights anything.
 */
export function RiskScoreCard({
  risk,
  targetLabel,
  directCount,
  indirectCount,
}: {
  risk: RiskScore;
  targetLabel: string;
  /** Directly impacted symbols (hop distance 1) from the impact result. */
  directCount: number;
  /** Indirectly impacted symbols from the impact result. */
  indirectCount: number;
}) {
  const [detailsOpen, setDetailsOpen] = React.useState(false);

  const contributors = risk.factors
    .filter((factor) => factor.included && factor.normalized_value !== null)
    .map((factor) => ({
      key: factor.key,
      label: factor.label,
      description: factor.description ?? "",
      // Score points this factor contributed: applied weight × normalized
      // value (both backend-reported), expressed on the 0–100 scale.
      points: Math.round(factor.weight * (factor.normalized_value ?? 0) * 1000) / 10,
      rawValue: factor.raw_value,
    }))
    .sort((a, b) => b.points - a.points);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-baseline gap-2">
          Risk score
          {/* Not a probability — encoded in text, never left to color alone. */}
          <Badge variant="secondary">heuristic · not a failure probability</Badge>
          <Badge variant="outline">score version {risk.version}</Badge>
          {risk.coverage_included ? (
            <Badge variant="success">includes coverage</Badge>
          ) : (
            <Badge variant="warning">computed without coverage</Badge>
          )}
        </CardTitle>
        <CardDescription>
          Versioned, explainable heuristic computed by the backend for {targetLabel}. It
          prioritizes where a change deserves the most care — it does not predict failure.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Primary display: score + interpretation + impact counts. */}
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-4xl font-semibold tabular-nums" data-testid="risk-score-value">
            {risk.score}
          </span>
          <span className="text-sm text-muted-foreground">/ 100</span>
          <span className="text-sm text-muted-foreground" data-testid="risk-impacted-counts">
            · {directCount} directly impacted · {indirectCount} indirectly impacted
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {risk.score >= 70
            ? "High change-impact priority: many symbols depend on this target or its public surface — review and test broadly."
            : risk.score >= 40
              ? "Moderate change-impact priority: a meaningful set of symbols depends on this target — focused review is worthwhile."
              : "Lower change-impact priority: few symbols depend on this target — a change is less likely to ripple far."}{" "}
          This is a prioritization heuristic, not a probability of failure.
        </p>

        {/* Top contributing factors, ranked by actual score contribution. */}
        <div>
          <p className="mb-2 text-sm font-medium">Top contributing factors</p>
          {contributors.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No factors were included in this score — see the caveats below.
            </p>
          ) : (
            <ul className="space-y-2">
              {contributors.map((factor) => (
                <li
                  key={factor.key}
                  className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border p-2.5"
                  data-testid="risk-contributor"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{factor.label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground" title={factor.description}>
                      {factor.description}
                      {typeof factor.rawValue === "number" ? ` (measured value: ${factor.rawValue})` : ""}
                    </p>
                  </div>
                  <p className="text-sm tabular-nums" data-testid="risk-contributor-points">
                    +{factor.points} points
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Coverage status, stated explicitly. */}
        <p className="text-sm text-muted-foreground" data-testid="risk-coverage-status">
          {risk.coverage_included
            ? "Coverage data was attached and the coverage factor is included in this score."
            : "Coverage was not included: no Coverage.py data is attached to this analysis, so the remaining weights were renormalized."}
        </p>

        {/* Expandable technical details — full transparency retained. */}
        <div className="border-t pt-3">
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
            className="flex items-center gap-1.5 text-sm font-medium underline-offset-2 hover:underline"
          >
            {detailsOpen ? (
              <ChevronDown aria-hidden="true" className="size-4" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-4" />
            )}
            How is this score calculated?
          </button>
          {detailsOpen ? (
            <div className="mt-3 space-y-3">
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">
                    Risk score factor breakdown (backend-reported values)
                  </caption>
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-2 pr-4 font-medium">Factor</th>
                      <th scope="col" className="py-2 pr-4 font-medium">Applied weight</th>
                      <th scope="col" className="py-2 pr-4 font-medium">Raw value</th>
                      <th scope="col" className="py-2 pr-4 font-medium">Normalized</th>
                      <th scope="col" className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {risk.factors.map((factor) => {
                      const description = factor.description ? ` ${factor.description}` : "";
                      return (
                        <tr key={factor.key} className="border-b">
                          <td className="py-2 pr-4 align-top">
                            <p className="font-medium" title={`${factor.key}${description}`}>
                              {factor.label}
                            </p>
                            {factor.description ? (
                              <p className="text-xs text-muted-foreground">{factor.description}</p>
                            ) : null}
                          </td>
                          <td className="py-2 pr-4 align-top tabular-nums">
                            {/* Backend weights are renormalized fractions; shown as percent. */}
                            {(factor.weight * 100).toFixed(1)}%
                          </td>
                          <td className="py-2 pr-4 align-top tabular-nums">
                            {factor.raw_value === undefined || factor.raw_value === null
                              ? "—"
                              : factor.raw_value}
                          </td>
                          <td className="py-2 pr-4 align-top tabular-nums">
                            {factor.normalized_value === null ? "—" : factor.normalized_value}
                          </td>
                          <td className="py-2 align-top">
                            {factor.included ? (
                              <Badge variant="success">included</Badge>
                            ) : (
                              <Badge variant="warning">excluded</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {risk.caveats && risk.caveats.length > 0 ? (
                <div>
                  <p className="mb-1 text-sm font-medium">Caveats</p>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {risk.caveats.map((caveat) => (
                      <li key={caveat}>{caveat}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
