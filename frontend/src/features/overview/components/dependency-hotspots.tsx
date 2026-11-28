"use client";

import Link from "next/link";
import { Flame, ArrowDownLeft, ArrowUpRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import type { AnalysisOverview } from "@/types/api";

/**
 * Section E — dependency hotspots. The backend returns the top 10 most
 * connected symbols; these are potential change-impact hotspots, not
 * necessarily defective code. Selecting one opens the dependency graph with
 * that symbol selected.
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
            <ul className="space-y-2">
              {hotspots.map((hotspot) => (
                <li
                  key={hotspot.node_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  data-testid="overview-hotspot"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      <code className="text-sm" title={hotspot.qualified_name}>
                        {hotspot.qualified_name}
                      </code>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground" title={hotspot.file_path}>
                      {hotspot.file_path} · {hotspot.kind}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <ArrowDownLeft aria-hidden="true" className="size-3.5" />
                        {hotspot.in_degree} incoming
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ArrowUpRight aria-hidden="true" className="size-3.5" />
                        {hotspot.out_degree} outgoing
                      </span>
                      <span>{hotspot.total_degree} total connections</span>
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={`/projects/${projectId}/graph?analysis=${analysisId}&node=${encodeURIComponent(hotspot.node_id)}`}
                    >
                      View in graph
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
