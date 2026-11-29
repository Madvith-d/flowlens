import { API_BASE_URL, apiClient } from "@/lib/api-client";
import { ApiError, NetworkError, toApiError } from "@/lib/api-error";
import { errorMessage } from "@/lib/use-async";
import type {
  AssistantChat,
  AssistantMessage,
  AssistantStreamEvent,
  RepositoryIndex,
} from "@/types/api";

/**
 * Ask FlowLens service — typed wrappers for the assistant endpoint group in
 * `contracts/openapi.yaml`:
 *
 * - `GET/POST  /projects/{project_id}/analyses/{analysis_id}/assistant/index`
 * - `POST      /projects/{project_id}/analyses/{analysis_id}/assistant/index/retry`
 * - `GET/POST  /projects/{project_id}/analyses/{analysis_id}/assistant/chats`
 * - `GET/DELETE/projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}`
 * - `POST      /projects/{project_id}/analyses/{analysis_id}/assistant/chats/{chat_id}/messages`
 *
 * Indexing and conversations are always scoped to one project and analysis;
 * the backend re-validates ownership on every request.
 */

const assistantBase = (projectId: string, analysisId: string) =>
  `/api/v1/projects/${projectId}/analyses/${analysisId}/assistant`;

/** `GET .../assistant/index` — current indexing status. */
export function getAssistantIndexStatus(
  projectId: string,
  analysisId: string,
  signal?: AbortSignal
): Promise<RepositoryIndex> {
  return apiClient.get<RepositoryIndex>(
    `${assistantBase(projectId, analysisId)}/index`,
    undefined,
    signal
  );
}

/** `POST .../assistant/index` — start indexing (idempotent). */
export function startAssistantIndexing(
  projectId: string,
  analysisId: string
): Promise<RepositoryIndex> {
  return apiClient.post<RepositoryIndex>(`${assistantBase(projectId, analysisId)}/index`);
}

/** `POST .../assistant/index/retry` — retry failed indexing or force re-index. */
export function retryAssistantIndexing(
  projectId: string,
  analysisId: string,
  options: { force?: boolean } = {}
): Promise<RepositoryIndex> {
  const query = options.force ? "?force=true" : "";
  return apiClient.post<RepositoryIndex>(
    `${assistantBase(projectId, analysisId)}/index/retry${query}`
  );
}

/** `POST .../assistant/chats` — create a conversation. */
export function createAssistantChat(
  projectId: string,
  analysisId: string,
  options: { title?: string } = {}
): Promise<AssistantChat> {
  return apiClient.post<AssistantChat>(`${assistantBase(projectId, analysisId)}/chats`, {
    title: options.title ?? null,
  });
}

/** `GET .../assistant/chats` — list conversations for the analysis. */
export function listAssistantChats(
  projectId: string,
  analysisId: string,
  signal?: AbortSignal
): Promise<{ items: AssistantChat[]; pagination: { page: number; per_page: number; total: number } }> {
  return apiClient.get(
    `${assistantBase(projectId, analysisId)}/chats`,
    { per_page: 50 },
    signal
  );
}

/** `GET .../assistant/chats/{chat_id}` — conversation with messages. */
export function getAssistantChat(
  projectId: string,
  analysisId: string,
  chatId: string,
  signal?: AbortSignal
): Promise<{ chat: AssistantChat; messages: AssistantMessage[] }> {
  return apiClient.get(
    `${assistantBase(projectId, analysisId)}/chats/${chatId}`,
    undefined,
    signal
  );
}

/** `DELETE .../assistant/chats/{chat_id}` — delete a conversation. */
export function deleteAssistantChat(
  projectId: string,
  analysisId: string,
  chatId: string
): Promise<void> {
  return apiClient.delete(`${assistantBase(projectId, analysisId)}/chats/${chatId}`);
}

/**
 * `POST .../assistant/chats/{chat_id}/messages` — stream the assistant
 * answer as Server-Sent Events.
 *
 * Uses a dedicated fetch (not the buffered `apiClient.request`) so tokens
 * render as they arrive. Cookie auth matches the rest of the app; errors
 * are normalized through the shared `ApiError`/`NetworkError` mapping.
 */
export async function streamAssistantMessage(options: {
  projectId: string;
  analysisId: string;
  chatId: string;
  content: string;
  signal?: AbortSignal;
  onEvent: (event: AssistantStreamEvent) => void;
}): Promise<void> {
  const { projectId, analysisId, chatId, content, signal, onEvent } = options;
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}${assistantBase(projectId, analysisId)}/chats/${chatId}/messages`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
        signal,
      }
    );
  } catch {
    if (signal?.aborted) return;
    throw new NetworkError();
  }
  if (!response.ok || !response.body) {
    throw await toApiError(response);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = consumeEvents(buffer, onEvent);
  }
  consumeEvents(`${buffer}\n\n`, onEvent);
}

/** Parse complete SSE frames out of the buffer; returns the remainder. */
function consumeEvents(
  buffer: string,
  onEvent: (event: AssistantStreamEvent) => void
): string {
  let rest = buffer;
  for (;;) {
    const frameEnd = rest.indexOf("\n\n");
    if (frameEnd === -1) return rest;
    const frame = rest.slice(0, frameEnd);
    rest = rest.slice(frameEnd + 2);
    let eventName: string | null = null;
    const dataLines: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (!eventName || dataLines.length === 0) continue;
    let payload: unknown;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      continue; // ignore partial/malformed frames (duplicate-delivery safe)
    }
    if (typeof payload === "object" && payload !== null) {
      onEvent({ event: eventName, data: payload } as AssistantStreamEvent);
    }
  }
}

/** Map an API error to an assistant-specific, human-readable message. */
export function assistantError(cause: unknown): string {
  if (cause instanceof ApiError) {
    switch (cause.code) {
      case "INDEX_NOT_READY":
        return "This analysis has not been indexed yet. Start indexing first.";
      case "AI_PROVIDER_NOT_CONFIGURED":
        return "The assistant is not configured on the server (missing Mistral API key).";
      case "AI_PROVIDER_UNAVAILABLE":
        return "The AI provider is temporarily unavailable. Please retry.";
      case "VECTOR_STORE_UNAVAILABLE":
        return "The vector store is temporarily unavailable. Please retry.";
      case "ANALYSIS_NOT_READY":
        return "The analysis for this conversation is not complete yet.";
      case "CHAT_NOT_FOUND":
        return "Conversation not found.";
      default:
        return cause.message;
    }
  }
  return errorMessage(cause);
}
