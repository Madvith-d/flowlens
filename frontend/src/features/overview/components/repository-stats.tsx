import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AnalysisOverview } from "@/types/api";

/**
 * Section B — repository statistics. One surface with hairline dividers:
 * compact, scannable metric cells. Every number comes from the backend
 * overview payload.
 */
export function RepositoryStats({ summary }: { summary: AnalysisOverview["summary"] }) {
  const stats: ReadonlyArray<{ key: string; label: string; value: number; hint: string }> = [
    { key: "files", label: "Python files", value: summary.files, hint: "Files parsed by the analysis" },
    { key: "modules", label: "Modules", value: summary.modules, hint: "Module/file definitions" },
    { key: "classes", label: "Classes", value: summary.classes, hint: "Class definitions" },
    { key: "functions", label: "Functions", value: summary.functions, hint: "Module-level functions" },
    { key: "methods", label: "Methods", value: summary.methods, hint: "Methods inside classes" },
    {
      key: "dependencies",
      label: "Dependencies",
      value: summary.dependencies,
      hint: "Unique dependency edges (structural containment excluded)",
    },
  ];

  return (
    <section aria-labelledby="overview-stats">
      <Card>
        <CardHeader>
          <CardTitle id="overview-stats">Repository statistics</CardTitle>
          <CardDescription>
            Composition of the analyzed snapshot, counted from stored analysis records.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3 xl:grid-cols-6">
            {stats.map((stat) => (
              <div key={stat.key} className="bg-card p-4" data-testid={`overview-stat-${stat.key}`}>
                <dd className="text-2xl font-semibold tabular-nums">{stat.value}</dd>
                <dt className="mt-0.5 text-xs font-medium" title={stat.hint}>
                  {stat.label}
                </dt>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </section>
  );
}
