"use client";

import * as React from "react";

import type { SourceLine } from "@/types/api";

/**
 * Read-only Python source viewer (Upgrade 1, Phase 5).
 *
 * Lightweight token highlighting for a bounded preview — deliberately no
 * code-editor dependency. Tokens are decorative only: meaning (highlighted
 * evidence line) is carried by the line number and background, never by
 * color alone.
 */

type Token = { text: string; className: string };

const PATTERNS: ReadonlyArray<{ re: RegExp; className: string }> = [
  { re: /^#.*$/, className: "text-muted-foreground italic" },
  { re: /^(def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|pass|break|continue|and|or|not|in|is|lambda|yield|async|await|global|nonlocal|assert|del)\b/, className: "text-purple-700 dark:text-purple-400 font-medium" },
  { re: /^(True|False|None)\b/, className: "text-red-700 dark:text-red-400" },
  { re: /^([bBfFrRuU]{0,2})("""|''')/, className: "text-emerald-700 dark:text-emerald-400" },
  { re: /^([bBfFrRuU]{0,2})(["'])/, className: "text-emerald-700 dark:text-emerald-400" },
  { re: /^\d[\d_.]*([eE][+-]?\d+)?[jJ]?/, className: "text-cyan-700 dark:text-cyan-400" },
  { re: /^@[\w.]+/, className: "text-amber-700 dark:text-amber-400" },
];

function tokenizeLine(content: string): Token[] {
  const tokens: Token[] = [];
  let rest = content;
  let guard = 0;
  while (rest.length > 0 && guard < 2000) {
    guard += 1;
    let matched = false;
    for (const { re, className } of PATTERNS) {
      const match = rest.match(re);
      if (match && match[0]) {
        tokens.push({ text: match[0], className });
        rest = rest.slice(match[0].length);
        matched = true;
        break;
      }
    }
    if (!matched) {
      // Consume the next chunk of plain code up to the next symbol boundary.
      const plain = rest.match(/^[^\w"'#@\d]+|^[\w]+/);
      const chunk = plain?.[0] ?? rest[0];
      tokens.push({ text: chunk, className: "" });
      rest = rest.slice(chunk.length);
    }
  }
  return tokens;
}

export function SourceCodeViewer({
  lines,
  highlightLines,
  startLineLabel = "Lines",
}: {
  lines: readonly SourceLine[];
  highlightLines: readonly number[];
  startLineLabel?: string;
}) {
  const highlightSet = React.useMemo(() => new Set(highlightLines), [highlightLines]);
  const maxNumber = lines.reduce((max, line) => Math.max(max, line.line_number), 0);
  const gutterWidth = String(maxNumber).length;

  return (
    <div
      className="relative overflow-x-auto rounded-md border bg-muted/30"
      role="group"
      aria-label={`Source preview — ${startLineLabel} ${lines[0]?.line_number ?? "?"} to ${lines[lines.length - 1]?.line_number ?? "?"}`}
    >
      <table className="w-full border-collapse font-mono text-xs">
        <tbody>
          {lines.map((line) => {
            const highlighted = highlightSet.has(line.line_number);
            return (
              <tr
                key={line.line_number}
                className={highlighted ? "bg-amber-100 dark:bg-amber-950/60" : undefined}
              >
                <td
                  className="select-none border-r px-2 py-0.5 text-right align-top text-muted-foreground tabular-nums"
                  style={{ minWidth: `${gutterWidth + 2}ch` }}
                >
                  {line.line_number}
                </td>
                <td className="whitespace-pre px-3 py-0.5" data-testid={`source-line-${line.line_number}`}>
                  {line.content.length === 0 ? (
                    <span aria-label="empty line"> </span>
                  ) : (
                    tokenizeLine(line.content).map((token, index) => (
                      <span key={index} className={token.className || undefined}>
                        {token.text}
                      </span>
                    ))
                  )}
                  {highlighted ? (
                    <span className="sr-only"> (evidence line)</span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
