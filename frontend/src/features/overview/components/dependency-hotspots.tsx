"use client";

import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Flame } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import type { AnalysisOverview } from "@/types/api";

/**
 * Section E — dependency hotspots as an organized table. The backend returns
 * the top 10 most connected symbols; these are potential change-impact
 * hotspots, not necessarily defective code. Selecting one opens the
 * dependency graph with that symbol selected.
 */
export function DependencyHotspots({
  projectId,
  analysisId,
  hotspots,
}: {
  projectId: string;
  analysisId: string;
  hotspots: AnalysisOverview["hotspots"];
}) {
  return (
    <section aria-labelledby="overview-hotspots">
      <Card>
        <CardHeader>
          <CardTitle id="overview-hotspots" className="flex items-center gap-2">
            <Flame aria-hidden="true" className="size-5" />
            Dependency hotspots
          </CardTitle>
          <CardDescription>
            The most connected symbols in this analysis. Highly connected symbols are
            potential change-impact hotspots — a signal to review carefully — not
            necessarily defective code.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {hotspots.length === 0 ? (
            <EmptyState
              title="No dependency hotspots"
              description="This analysis found no dependency edges, so no connectivity hotspots exist."
            />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">
                  Most connected symbols with incoming and outgoing dependency counts
                </caption>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">Symbol</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Kind</th>
                    <th scope="col" className="py-2 pr-4 font-medium">File</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Incoming</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Outgoing</th>
                    <th scope="col" className="py-2 text-right font-medium">
                      <span className="sr-only sm:not-sr-only">Inspect</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {hotspots.map((hotspot) => (
                    <tr
                      key={hotspot.node_id}
                      className="border-b last:border-b-0 hover:bg-muted/40"
                      data-testid="overview-hotspot"
                    >
                      <td className="max-w-56 truncate py-2.5 pr-4">
                        <code title={hotspot.qualified_name}>{hotspot.qualified_name}</code>
                      </td>
                      <td className="py-2.5 pr-4 text-muted-foreground">{hotspot.kind}</td>
                      <td className="max-w-48 truncate py-2.5 pr-4 text-muted-foreground" title={hotspot.file_path}>
                        {hotspot.file_path}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <ArrowDownLeft aria-hidden="true" className="size-3.5 text-muted-foreground" />
                          {hotspot.in_degree}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                          {hotspot.out_degree}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link
                            href={`/projects/${projectId}/graph?analysis=${analysisId}&node=${encodeURIComponent(hotspot.node_id)}`}
                          >
                            View in graph
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
