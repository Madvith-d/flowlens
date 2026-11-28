"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ImpactResult } from "@/types/api";

/**
 * Plain-English change impact summary (Upgrade 1, Phase 3).
 *
 * Every statement is derived from the returned graph paths and counters —
 * nothing is hardcoded. Upstream and downstream keep their contract
 * semantics: upstream symbols are callers/dependents that may be affected
 * when the target changes; downstream symbols are dependencies the target
 * uses — they are never described as affected callers.
 */
export function ImpactSummary({ result }: { result: ImpactResult }) {
  const { targets, direction, impacted, max_depth } = result;
  const targetNames = targets.map((target) => target.qualified_name);
  const targetLabel = targetNames.join(", ");
  const direct = impacted.filter((item) => item.direct);
  const indirect = impacted.filter((item) => !item.direct);
  const longestPath = impacted.reduce((max, item) => Math.max(max, item.min_hops), 0);

  return (
    <Card aria-label="Change impact summary">
      <CardHeader>
        <CardTitle>Change impact summary</CardTitle>
        <CardDescription>
          A plain-language reading of the impact result for{" "}
          <code>{targetLabel}</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {impacted.length === 0 ? null : direction === "upstream" ? (
          <p data-testid="impact-summary-text">
            <strong>
              {impacted.length} upstream {impacted.length === 1 ? "symbol" : "symbols"} may be
              affected
            </strong>{" "}
            by a change to <code>{targetLabel}</code> — these are callers and dependents that
            (transitively) depend on the target.
          </p>
        ) : direction === "downstream" ? (
          <p data-testid="impact-summary-text">
            <code>{targetLabel}</code> uses{" "}
            <strong>
              {impacted.length} downstream {impacted.length === 1 ? "dependency" : "dependencies"}
            </strong>
            . These are functions and modules the target depends on — they are context for
            understanding the change, not callers affected by it.
          </p>
        ) : (
          <p data-testid="impact-summary-text">
            <strong>
              {impacted.length} {impacted.length === 1 ? "symbol is" : "symbols are"} connected
              to <code>{targetLabel}</code>
            </strong>{" "}
            within {max_depth ?? longestPath} {max_depth === 1 ? "hop" : "hops"}. This includes
            upstream callers that may be affected by a change and downstream dependencies the
            target uses — review the paths to tell them apart.
          </p>
        )}

        {direction !== "downstream" && direct.length > 0 ? (
          <p>
            Directly connected caller{direct.length === 1 ? "" : "s"}:{" "}
            <code>{direct.map((item) => item.qualified_name).join(", ")}</code>
          </p>
        ) : null}
        {direction !== "downstream" && indirect.length > 0 ? (
          <p>
            Indirect caller{indirect.length === 1 ? "" : "s"} (reachable only through other
            symbols):{" "}
            <code>{indirect.map((item) => item.qualified_name).join(", ")}</code>
          </p>
        ) : null}
        {direction === "downstream" && direct.length > 0 ? (
          <p>
            Direct {direct.length === 1 ? "dependency" : "dependencies"}:{" "}
            <code>{direct.map((item) => item.qualified_name).join(", ")}</code>
          </p>
        ) : null}
        {direction === "downstream" && indirect.length > 0 ? (
          <p>
            Indirect {indirect.length === 1 ? "dependency" : "dependencies"}:{" "}
            <code>{indirect.map((item) => item.qualified_name).join(", ")}</code>
          </p>
        ) : null}

        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>
            Total reachable {direction === "both" ? "symbols" : direction === "upstream" ? "callers" : "dependencies"}
            : {impacted.length}
            {result.truncated ? " (truncated — more exist beyond the server bound)" : ""}.
          </li>
          <li>
            Longest displayed path: {longestPath} {longestPath === 1 ? "hop" : "hops"}; the
            traversal was limited to {max_depth} {max_depth === 1 ? "hop" : "hops"}.
          </li>
        </ul>
        <p className="text-xs text-muted-foreground">
          Static reachability shows which symbols reference the target in the dependency graph —
          it does not prove any path executes at runtime. File and line evidence is available on
          the representative paths below.
        </p>
      </CardContent>
    </Card>
  );
}
