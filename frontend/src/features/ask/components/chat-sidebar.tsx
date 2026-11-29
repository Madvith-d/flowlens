"use client";

import { MessageSquare, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AssistantChat } from "@/types/api";
import { cn } from "@/lib/utils";

/**
 * Conversation history: new-chat action plus the persisted list for the
 * selected analysis. Only the authenticated user's conversations are ever
 * loaded (enforced server-side, filtered client-side by scope).
 */
export function ChatSidebar({
  chats,
  activeChatId,
  loading,
  onSelect,
  onDelete,
  onNewChat,
  disabled,
}: {
  chats: AssistantChat[];
  activeChatId: string | null;
  loading?: boolean;
  onSelect: (chat: AssistantChat) => void;
  onDelete: (chat: AssistantChat) => void;
  onNewChat: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex h-full flex-col gap-3">
      <Button
        variant="outline"
        size="sm"
        onClick={onNewChat}
        disabled={disabled}
        aria-label="New conversation"
        data-testid="new-chat-button"
      >
        <Plus aria-hidden="true" className="size-4" />
        New chat
      </Button>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto" aria-label="Conversation history">
        {loading ? (
          <p className="px-1 text-xs text-muted-foreground">Loading conversations…</p>
        ) : chats.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">No conversations yet.</p>
        ) : (
          chats.map((chat) => (
            <div
              key={chat.id}
              className={cn(
                "group flex items-center gap-1 rounded-md border px-2 py-1.5 text-sm transition-colors",
                chat.id === activeChatId
                  ? "border-primary/60 bg-accent"
                  : "border-transparent hover:border-border hover:bg-accent/50"
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(chat)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                aria-current={chat.id === activeChatId ? "page" : undefined}
              >
                <MessageSquare aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{chat.title}</span>
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => onDelete(chat)}
                aria-label={`Delete conversation ${chat.title}`}
                data-testid={`delete-chat-${chat.id}`}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
