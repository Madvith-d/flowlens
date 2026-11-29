import { ChevronDown, Info } from "lucide-react";

/**
 * Graph legend as a compact expandable disclosure (no permanent card).
 * Encodes every visual distinction in text next to a swatch — status is
 * never carried by color alone. Node kind colors/shapes mirror
 * `graph-canvas.tsx`.
 */
export function GraphLegend({
  showImpact = false,
  showCoverage = false,
}: {
  showImpact?: boolean;
  showCoverage?: boolean;
}) {
  return (
    <details className="group text-left">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        <Info aria-hidden="true" className="size-3.5" />
        Legend
        <ChevronDown
          aria-hidden="true"
          className="size-3.5 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="mt-2 grid gap-5 rounded-lg border bg-card p-4 sm:grid-cols-2 xl:grid-cols-3">
        <div>
          <p className="mb-1.5 text-sm font-medium">Node kinds</p>
          <ul className="space-y-1 text-sm">
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rounded bg-[#64748b]" />
              module — file/module level
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rounded-full bg-[#7c3aed]" />
              class
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rotate-45 bg-[#0e7490]" />
              function
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rounded-r-full rounded-l-sm bg-[#b45309]" />
              method
            </li>
          </ul>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">Edges</p>
          <ul className="space-y-1 text-sm">
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-0.5 w-6 bg-[#94a3b8]" />
              dependency edge — CALLS, IMPORTS, INHERITS, REFERENCES (arrow points to the dependency)
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-0.5 w-6 bg-[#cbd5e1]" />
              CONTAINS — structural containment, not a dependency
            </li>
            <li className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-0.5 w-6 border-t-2 border-dashed border-[#94a3b8]"
              />
              low-confidence resolution (see the details panel for evidence)
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-1 w-6 rounded bg-[#2563eb]" />
              selected node or edge
            </li>
          </ul>
        </div>
        {showImpact ? (
          <div>
            <p className="mb-1.5 text-sm font-medium">Impact highlighting</p>
            <ul className="space-y-1 text-sm">
              <li className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block size-3 rounded border-2 border-[#1d4ed8]"
                />
                impact target — solid blue outline
              </li>
              <li className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block size-3 rounded border-2 border-[#15803d]"
                />
                direct impact — solid green outline (1 hop from a target)
              </li>
              <li className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block size-3 rounded border-2 border-dashed border-[#b45309]"
                />
                indirect impact — dashed amber outline (2+ hops)
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="inline-block h-1 w-6 rounded bg-[#0e7490]" />
                edge on the focused representative path
              </li>
            </ul>
          </div>
        ) : null}
        {showCoverage ? (
          <div>
            <p className="mb-1.5 text-sm font-medium">
              Coverage overlay (text marker appended to node labels)
            </p>
            <ul className="space-y-1 text-sm">
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="font-mono">✓</span>
                covered — all executable lines of the symbol ran
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="font-mono">◑</span>
                partially covered — some executable lines ran
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="font-mono">✗</span>
                uncovered — no executable line ran
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="font-mono">?</span>
                unknown — no coverage information, never zero coverage
              </li>
            </ul>
            <p className="mt-1.5 text-xs text-muted-foreground">
              The same statuses appear as text badges in the table view and the node details
              panel. Execution coverage does not measure assertion quality.
            </p>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground sm:col-span-2 xl:col-span-3">
          Edges are statically inferred and some may be ambiguous or unresolved —
          FlowLens shows this uncertainty instead of inventing relationships.
        </p>
      </div>
    </details>
  );
}
