"use client";

import { Sparkles } from "lucide-react";

/**
 * Generic suggested questions for the empty state. These are intentionally
 * repository-agnostic — no invented repository-specific insights.
 */
export const SUGGESTED_QUESTIONS: ReadonlyArray<{ label: string; question: string }> = [
  {
    label: "Architecture",
    question: "Explain the overall architecture of this repository.",
  },
  {
    label: "Authentication",
    question: "How does authentication work?",
  },
  {
    label: "Database flow",
    question: "Explain the database flow.",
  },
  {
    label: "Hotspots",
    question: "Find the most connected modules.",
  },
  {
    label: "Impact",
    question: "What could break if I changed a particular function?",
  },
  {
    label: "Tests",
    question: "Are there tests covering the main functionality?",
  },
];

export function SuggestedQuestions({
  onAsk,
}: {
  onAsk: (question: string) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
        <Sparkles aria-hidden="true" className="size-4" />
        Suggested questions
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {SUGGESTED_QUESTIONS.map((item) => (
          <button
            key={item.question}
            type="button"
            onClick={() => onAsk(item.question)}
            className="rounded-lg border bg-card p-3 text-left text-sm transition-colors hover:border-primary/60 hover:bg-accent"
            data-testid={`suggested-question-${item.label.toLowerCase()}`}
          >
            <span className="block text-xs uppercase tracking-wide text-muted-foreground">
              {item.label}
            </span>
            <span className="mt-1 block">{item.question}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
