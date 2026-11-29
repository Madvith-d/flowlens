"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";

import { CitationList } from "@/features/ask/components/citation-card";
import { ToolActivityList } from "@/features/ask/components/tool-activity";
import type { AssistantMessage, Citation, ToolActivity } from "@/types/api";
import { cn } from "@/lib/utils";

/**
 * One chat message: user bubble (plain text) or assistant answer (Markdown
 * with citations and tool activity indicators). `streaming` renders the
 * partial answer with a subtle caret.
 */
export function ChatMessage({
  message,
  streaming,
  activities,
  runningTool,
  onSelectCitation,
}: {
  message: Pick<AssistantMessage, "role" | "content" | "citations">;
  /** True while tokens for this assistant message are still arriving. */
  streaming?: boolean;
  /** Live tool activity for the in-flight assistant turn. */
  activities?: ToolActivity[];
  runningTool?: string | null;
  onSelectCitation: (citation: Citation) => void;
}) {
  const isUser = message.role === "user";
  return (
    <div className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-lg border px-4 py-3 text-sm",
          isUser
            ? "bg-primary text-primary-foreground"
            : "bg-card text-card-foreground"
        )}
        data-testid={isUser ? "chat-user-message" : "chat-assistant-message"}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        ) : (
          <>
            <div className="prose-chat space-y-2 break-words [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs">
              <ReactMarkdown>{message.content || (streaming ? "" : "(no answer)")}</ReactMarkdown>
              {streaming ? (
                <span
                  className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-foreground align-middle"
                  aria-hidden="true"
                />
              ) : null}
            </div>
            <ToolActivityList activities={activities ?? []} runningTool={runningTool} />
            <CitationList citations={message.citations ?? []} onSelect={onSelectCitation} />
          </>
        )}
      </div>
    </div>
  );
}
