"use client";

import * as React from "react";
import { toast } from "sonner";

import { ChatComposer } from "@/features/ask/components/chat-composer";
import { ChatMessage } from "@/features/ask/components/chat-message";
import { ChatSidebar } from "@/features/ask/components/chat-sidebar";
import { IndexingStatusCard } from "@/features/ask/components/indexing-status-card";
import { SuggestedQuestions } from "@/features/ask/components/suggested-questions";
import {
  assistantError,
  createAssistantChat,
  deleteAssistantChat,
  getAssistantChat,
  listAssistantChats,
  retryAssistantIndexing,
  startAssistantIndexing,
  streamAssistantMessage,
} from "@/features/ask/ask-service";
import { useAssistantIndex } from "@/features/ask/hooks/use-assistant-index";
import { getAnalysis } from "@/features/analysis/analysis-service";
import { listSnapshots } from "@/features/projects/projects-service";
import { SourceEvidenceDrawer } from "@/features/source-evidence/components/source-evidence-drawer";
import type { SourceEvidenceTarget } from "@/features/source-evidence/components/source-evidence-drawer";
import { useAsync } from "@/lib/use-async";
import type { AssistantChat, AssistantMessage, Citation, ToolActivity } from "@/types/api";
import type { Project } from "@/types/api";

/**
 * Ask FlowLens workspace: conversation history sidebar + chat area with
 * streaming answers, grounded citations (opened in the shared source
 * evidence drawer), and the indexing lifecycle card for the selected
 * analysis.
 */
export function AskWorkspace({
  project,
  projectId,
  analysisId,
}: {
  project: Project;
  projectId: string;
  analysisId: string;
}) {
  const index = useAssistantIndex(projectId, analysisId);
  const analysisRun = useAsync(() => getAnalysis(analysisId), [analysisId]);
  const snapshots = useAsync(
    () => listSnapshots(projectId, { page: 1, perPage: 100 }),
    [projectId]
  );
  const githubProvenance = React.useMemo(() => {
    const snapshotId = analysisRun.data?.snapshot_id;
    if (!snapshotId || !snapshots.data) return null;
    const snapshot = snapshots.data.items.find((item) => item.id === snapshotId);
    const provenance = snapshot?.github_provenance;
    return provenance
      ? { full_name: provenance.full_name, commit_sha: provenance.commit_sha }
      : null;
  }, [analysisRun.data, snapshots.data]);

  const [chats, setChats] = React.useState<AssistantChat[]>([]);
  const [currentChatId, setCurrentChatId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<AssistantMessage[]>([]);
  const [sending, setSending] = React.useState(false);
  const [streamText, setStreamText] = React.useState<string | null>(null);
  const [activities, setActivities] = React.useState<ToolActivity[]>([]);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [runningTool, setRunningTool] = React.useState<string | null>(null);
  const [pendingCitations, setPendingCitations] = React.useState<Citation[]>([]);
  const [indexBusy, setIndexBusy] = React.useState(false);
  const [drawerTarget, setDrawerTarget] = React.useState<SourceEvidenceTarget | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const bottomRef = React.useRef<HTMLDivElement | null>(null);

  const indexReady = index.status?.status === "ready";
  const indexFailed = index.status?.status === "failed";

  const loadChats = React.useCallback(async () => {
    try {
      const result = await listAssistantChats(projectId, analysisId);
      setChats(result.items);
      return result.items;
    } catch (cause) {
      toast.error(assistantError(cause));
      return [];
    }
  }, [projectId, analysisId]);

  React.useEffect(() => {
    void loadChats();
  }, [loadChats]);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, streamText, activities.length]);

  const openChat = React.useCallback(
    async (chatId: string) => {
      abortRef.current?.abort();
      try {
        const result = await getAssistantChat(projectId, analysisId, chatId);
        setCurrentChatId(chatId);
        setMessages(result.messages);
        setStreamText(null);
        setActivities([]);
        setStatusMessage(null);
        setPendingCitations([]);
      } catch (cause) {
        toast.error(assistantError(cause));
      }
    },
    [projectId, analysisId]
  );

  const handleSelectChat = React.useCallback(
    (chat: AssistantChat) => {
      if (chat.id !== currentChatId && !sending) void openChat(chat.id);
    },
    [currentChatId, sending, openChat]
  );

  const handleNewChat = React.useCallback(() => {
    if (sending) return;
    abortRef.current?.abort();
    setCurrentChatId(null);
    setMessages([]);
    setStreamText(null);
    setActivities([]);
    setStatusMessage(null);
    setPendingCitations([]);
  }, [sending]);

  const handleDeleteChat = React.useCallback(
    async (chat: AssistantChat) => {
      try {
        await deleteAssistantChat(projectId, analysisId, chat.id);
        if (chat.id === currentChatId) handleNewChat();
        await loadChats();
      } catch (cause) {
        toast.error(assistantError(cause));
      }
    },
    [projectId, analysisId, currentChatId, handleNewChat, loadChats]
  );

  const handleIndexAction = React.useCallback(
    async (action: "start" | "retry" | "force") => {
      setIndexBusy(true);
      try {
        if (action === "start") {
          await startAssistantIndexing(projectId, analysisId);
        } else {
          await retryAssistantIndexing(projectId, analysisId, { force: action === "force" });
        }
        index.refresh();
      } catch (cause) {
        toast.error(assistantError(cause));
      } finally {
        setIndexBusy(false);
      }
    },
    [projectId, analysisId, index]
  );

  const handleAsk = React.useCallback(
    async (content: string) => {
      if (sending || !indexReady) return;
      setSending(true);
      setStreamText("");
      setActivities([]);
      setPendingCitations([]);
      setStatusMessage("Preparing your question…");
      setMessages((prev) => [
        ...prev,
        {
          id: `local-user-${Date.now()}`,
          chat_id: currentChatId ?? "local",
          role: "user",
          content,
          citations: [],
          tool_metadata: [],
        },
      ]);
      const controller = new AbortController();
      abortRef.current = controller;
      let chatId = currentChatId;
      let accumulated = "";
      try {
        if (!chatId) {
          const chat = await createAssistantChat(projectId, analysisId, { title: content.slice(0, 80) });
          chatId = chat.id;
          setCurrentChatId(chat.id);
        }
        let finalCitations: Citation[] = [];
        let finalTools: ToolActivity[] = [];
        await streamAssistantMessage({
          projectId,
          analysisId,
          chatId,
          content,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.event === "token") {
              accumulated += event.data.text;
              setStreamText(accumulated);
            } else if (event.event === "status") {
              setStatusMessage(event.data.message);
            } else if (event.event === "tool_start") {
              setRunningTool(event.data.label);
              setActivities((prev) => [
                ...prev,
                { tool: event.data.tool, status: "ok", summary: event.data.label },
              ]);
            } else if (event.event === "tool_result") {
              setRunningTool(null);
              setActivities((prev) =>
                prev.map((activity, position) =>
                  position === prev.length - 1 && !event.data.ok
                    ? { ...activity, status: "error", summary: `Tool ${event.data.tool} failed` }
                    : activity
                )
              );
            } else if (event.event === "citations") {
              finalCitations = event.data.citations;
              setPendingCitations(event.data.citations);
            } else if (event.event === "done") {
              finalTools = event.data.tool_metadata;
              accumulated = event.data.answer;
              setStreamText(event.data.answer);
            } else if (event.event === "error") {
              setStatusMessage(null);
              setRunningTool(null);
              toast.error(event.data.message);
            }
          },
        });
        // Finalize the streamed answer into the message list.
        const answer = accumulated.trim();
        if (answer) {
          setMessages((prev) => [
            ...prev,
            {
              id: `local-assistant-${Date.now()}`,
              chat_id: chatId ?? "local",
              role: "assistant",
              content: answer,
              citations: finalCitations,
              tool_metadata: finalTools,
            },
          ]);
        }
        setStreamText(null);
        void loadChats();
      } catch (cause) {
        if (!controller.signal.aborted) toast.error(assistantError(cause));
        // Keep the partial answer visible as a finalized message.
        const partial = accumulated.trim();
        setStreamText(null);
        if (partial) {
          setMessages((prev) => [
            ...prev,
            {
              id: `local-assistant-${Date.now()}`,
              chat_id: chatId ?? "local",
              role: "assistant",
              content: partial,
              citations: [],
              tool_metadata: [],
            },
          ]);
        }
      } finally {
        setSending(false);
        setStatusMessage(null);
        setRunningTool(null);
        abortRef.current = null;
      }
    },
    [sending, indexReady, projectId, analysisId, currentChatId, loadChats]
  );

  const handleSelectCitation = React.useCallback((citation: Citation) => {
    setDrawerTarget({
      file_path: citation.file_path,
      line: citation.start_line,
      kind: citation.symbol_name ?? null,
      confidence: null,
      resolver: null,
    });
    setDrawerOpen(true);
  }, []);

  const showEmptyState = messages.length === 0 && streamText === null && !sending;

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]" data-testid="ask-workspace">
      <aside className="order-2 lg:order-1" aria-label="Conversations">
        <div className="rounded-lg border bg-card/50 p-3 lg:h-[calc(100vh-260px)]">
          <ChatSidebar
            chats={chats}
            activeChatId={currentChatId}
            onSelect={handleSelectChat}
            onDelete={(chat) => void handleDeleteChat(chat)}
            onNewChat={handleNewChat}
            disabled={sending}
          />
        </div>
      </aside>
      <div className="order-1 min-w-0 space-y-4 lg:order-2">
        <IndexingStatusCard
          status={index.status}
          busy={indexBusy}
          onStart={() => void handleIndexAction("start")}
          onRetry={(force) => void handleIndexAction(force ? "force" : "retry")}
        />
        <div className="flex min-h-[420px] flex-col rounded-lg border bg-card/50">
          <div
            className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
            data-testid="chat-messages"
            aria-live="polite"
          >
            {showEmptyState ? (
              <div className="space-y-6 py-6">
                <div className="space-y-2">
                  <h2 className="text-lg font-semibold">Ask FlowLens</h2>
                  <p className="text-sm text-muted-foreground">
                    Ask natural-language questions about{" "}
                    <span className="font-medium text-foreground">{project.name}</span>. Answers
                    are grounded in the indexed snapshot with clickable source citations.
                  </p>
                </div>
                {indexReady ? (
                  <SuggestedQuestions onAsk={(question) => void handleAsk(question)} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {indexFailed
                      ? "Fix or retry indexing to start asking questions."
                      : "Index this analysis to start asking questions."}
                  </p>
                )}
              </div>
            ) : (
              <>
                {messages.map((message) => (
                  <ChatMessage
                    key={message.id}
                    message={message}
                    onSelectCitation={handleSelectCitation}
                  />
                ))}
                {streamText !== null ? (
                  <ChatMessage
                    message={{
                      role: "assistant",
                      content: streamText,
                      citations: pendingCitations,
                    }}
                    streaming={sending}
                    activities={activities}
                    runningTool={runningTool}
                    onSelectCitation={handleSelectCitation}
                  />
                ) : null}
                {sending && statusMessage && streamText === null ? (
                  <p className="text-xs text-muted-foreground" data-testid="chat-status">
                    {statusMessage}
                  </p>
                ) : null}
              </>
            )}
            <div ref={bottomRef} />
          </div>
          <div className="border-t p-3">
            <ChatComposer disabled={!indexReady} sending={sending} onSend={(content) => void handleAsk(content)} />
            {!indexReady ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Sending is disabled until the repository index is ready.
              </p>
            ) : null}
          </div>
        </div>
      </div>
      <SourceEvidenceDrawer
        open={drawerOpen}
        target={drawerTarget}
        analysisId={analysisId}
        githubProvenance={githubProvenance}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
