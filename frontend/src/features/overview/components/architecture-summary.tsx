"use client";

import Link from "next/link";
import { Boxes } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import type { AnalysisOverview } from "@/types/api";

/**
 * Section C — architecture summary. A compact, textual view of which modules
 * depend on which other modules (cross-module relationships only; internal
 * module relationships are excluded by the backend). Selecting a module
 * navigates to the module-level dependency graph.
 */
export function ArchitectureSummary({
  projectId,
  analysisId,
  topModules,
}: {
  projectId: string;
  analysisId: string;
  topModules: AnalysisOverview["top_modules"];
}) {
  return (
    <section aria-labelledby="overview-architecture">
      <Card>
        <CardHeader>
          <CardTitle id="overview-architecture" className="flex items-center gap-2">
            <Boxes aria-hidden="true" className="size-5" />
            Architecture summary
          </CardTitle>
          <CardDescription>
            Modules with the most cross-module dependency relationships — which modules
            depend on which other modules. Internal relationships are excluded from these
            counts.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {topModules.length === 0 ? (
            <EmptyState
              title="No cross-module relationships"
              description="This analysis found no dependency relationships between different modules."
            />
          ) : (
            <ul className="space-y-2">
              {topModules.map((module) => (
                <li
                  key={module.node_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium" title={module.qualified_name}>
                      <code className="text-sm">{module.qualified_name}</code>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground" title={module.file_path}>
                      {module.file_path} · {module.incoming} incoming · {module.outgoing} outgoing
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={`/projects/${projectId}/graph?analysis=${analysisId}&view=module&node=${encodeURIComponent(module.node_id)}`}
                    >
                      Open in graph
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
