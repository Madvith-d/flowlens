"use client";

import * as React from "react";
import { Send } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Chat composer: textarea + send. Disabled while the assistant is
 * answering (prevents duplicate submissions) or when the index is not
 * ready. Enter sends; Shift+Enter inserts a newline.
 */
export function ChatComposer({
  disabled,
  sending,
  placeholder = "Ask something about this repository",
  onSend,
}: {
  /** Disabled when the index is not ready (separate from `sending`). */
  disabled?: boolean;
  sending?: boolean;
  placeholder?: string;
  onSend: (content: string) => void;
}) {
  const [value, setValue] = React.useState("");
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  const submit = () => {
    const content = value.trim();
    if (!content || disabled || sending) return;
    onSend(content);
    setValue("");
  };

  return (
    <div className="flex items-end gap-2">
      <label className="sr-only" htmlFor="chat-composer-input">
        Message
      </label>
      <textarea
        id="chat-composer-input"
        ref={textareaRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
        rows={2}
        maxLength={8000}
        placeholder={placeholder}
        disabled={disabled}
        className="min-h-[56px] w-full resize-none rounded-md border bg-background px-3 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
      />
      <Button
        type="button"
        size="icon"
        onClick={submit}
        disabled={disabled || sending || !value.trim()}
        aria-label="Send message"
        data-testid="chat-send"
      >
        <Send aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}
