import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AnalysisOverview } from "@/types/api";

/**
 * Section F — analysis health. Resolution counters and diagnostics are
 * reported honestly: unresolved and ambiguous references mean FlowLens could
 * not establish a reliable dependency edge, and warnings are never hidden.
 * Visually differentiated from the architecture sections so it reads as a
 * health check, not another data panel.
 */
export function AnalysisQuality({
  resolution,
  diagnostics,
}: {
  resolution: AnalysisOverview["resolution"];
  diagnostics: AnalysisOverview["diagnostics"];
}) {
  const rows: ReadonlyArray<{ label: string; value: number; hint: string; testId: string }> = [
    {
      label: "Resolved references",
      value: resolution.resolved,
      hint: "References resolved to a real dependency edge.",
      testId: "quality-resolved",
    },
    {
      label: "Unresolved references",
      value: resolution.unresolved,
      hint: "FlowLens could not resolve these to a symbol, so no dependency edge was created.",
      testId: "quality-unresolved",
    },
    {
      label: "Ambiguous references",
      value: resolution.ambiguous,
      hint: "These matched multiple symbols, so they were left unresolved rather than guessed.",
      testId: "quality-ambiguous",
    },
    {
      label: "Syntax errors",
      value: diagnostics.syntax_errors,
      hint: "Files that could not be parsed; their symbols are missing from the graph.",
      testId: "quality-syntax-errors",
    },
    {
      label: "Analysis warnings",
      value: diagnostics.warnings,
      hint: "Recorded warnings (skipped files, limits, unresolved references, …).",
      testId: "quality-warnings",
    },
  ];

  return (
    <section aria-labelledby="overview-quality" className="rounded-lg border bg-muted/30">
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader>
          <CardTitle id="overview-quality">Analysis health</CardTitle>
          <CardDescription>
            How reliably the analysis could map source references to dependencies.
            Unresolved and ambiguous references mean FlowLens could not establish a
            reliable dependency edge — they are reported, never guessed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {rows.map((row) => (
              <div
                key={row.testId}
                className="rounded-lg border bg-card p-3"
                data-testid={row.testId}
              >
                <dd className="text-2xl font-semibold tabular-nums">{row.value}</dd>
                <dt className="mt-0.5 text-xs font-medium" title={row.hint}>
                  {row.label}
                </dt>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </section>
  );
}
