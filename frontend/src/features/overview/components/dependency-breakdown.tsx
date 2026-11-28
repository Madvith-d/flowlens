import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AnalysisOverview } from "@/types/api";

/**
 * Section D — dependency breakdown by relationship type, with plain-language
 * explanations. Counts come verbatim from the backend.
 */
const KIND_EXPLANATIONS: ReadonlyArray<{
  kind: keyof AnalysisOverview["dependency_breakdown"];
  label: string;
  explanation: string;
}> = [
  {
    kind: "CALLS",
    label: "Function calls",
    explanation: "One symbol calls another (e.g. checkout() calls calculate_total()).",
  },
  {
    kind: "IMPORTS",
    label: "Imports",
    explanation: "A module imports names from another snapshot module.",
  },
  {
    kind: "INHERITS",
    label: "Inheritance",
    explanation: "A class inherits from another class.",
  },
  {
    kind: "REFERENCES",
    label: "References",
    explanation: "A symbol references another symbol without calling it (e.g. passing a function as a value).",
  },
];

export function DependencyBreakdown({
  breakdown,
  dependencies,
}: {
  breakdown: AnalysisOverview["dependency_breakdown"];
  dependencies: number;
}) {
  const total = Math.max(
    KIND_EXPLANATIONS.reduce((sum, item) => sum + breakdown[item.kind], 0),
    1
  );

  return (
    <section aria-labelledby="overview-breakdown">
      <Card>
        <CardHeader>
          <CardTitle id="overview-breakdown">Dependency breakdown</CardTitle>
          <CardDescription>
            The {dependencies} dependency {dependencies === 1 ? "edge" : "edges"} by
            relationship type. Structural containment is not counted as a dependency.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {KIND_EXPLANATIONS.map((item) => {
              const count = breakdown[item.kind];
              const percent = Math.round((count / total) * 100);
              return (
                <li key={item.kind}>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-medium">
                      {item.label}{" "}
                      <span className="text-xs text-muted-foreground">({item.kind})</span>
                    </p>
                    <p className="text-sm tabular-nums" data-testid={`breakdown-${item.kind}`}>
                      {count}
                      <span className="ml-1 text-xs text-muted-foreground">({percent}%)</span>
                    </p>
                  </div>
                  <div
                    className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"
                    role="presentation"
                  >
                    <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{item.explanation}</p>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}
