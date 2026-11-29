import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "sonner";

import { AskWorkspace } from "@/features/ask/components/ask-workspace";
import { IndexingStatusCard } from "@/features/ask/components/indexing-status-card";
import { assistantError, streamAssistantMessage } from "@/features/ask/ask-service";
import { ApiError } from "@/lib/api-error";
import type {
  AnalysisRun,
  AssistantChat,
  AssistantMessage,
  Project,
  RepositoryIndex,
  Snapshot,
  SourcePreview,
} from "@/types/api";

/**
 * Ask FlowLens tests: indexing lifecycle card, the chat workspace flow
 * (create chat → SSE stream → citations → source evidence drawer),
 * conversation history actions, stream error handling, and the SSE
 * parser's chunk-boundary behavior. All API responses are mocked.
 */

function json(body: unknown, status = 200): Response {
  return {
    ok: status < 400,
    status,
    clone() {
      return json(body, status);
    },
    json: async () => body,
  } as unknown as Response;
}

// ------------------------------------------------------------- SSE fixtures

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** A 200 response whose body yields the given raw chunks. */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        if (chunk.length > 0) controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

/**
 * A 200 SSE response that yields `firstChunks` immediately and holds the
 * stream open until `release()` is called, which then yields `restChunks`
 * and closes. This lets tests observe the live streaming render between
 * events instead of only the finalized state.
 */
function gatedSseResponse(firstChunks: string[], restChunks: () => string[]) {
  let release: () => void = () => {};
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of firstChunks) {
        if (chunk.length > 0) controller.enqueue(encoder.encode(chunk));
      }
      release = () => {
        for (const chunk of restChunks()) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      };
    },
  });
  const response = { ok: true, status: 200, body } as unknown as Response;
  return { response, release: () => release() };
}

// ---------------------------------------------------------------- fixtures

const PROJECT: Project = {
  id: "p1",
  name: "Service A",
  source_provider: "github",
  created_at: "2025-06-01T10:00:00Z",
  updated_at: "2025-06-01T10:00:00Z",
  github_connection: null,
  latest_snapshot: null,
  latest_analysis: null,
};

const ANALYSIS: AnalysisRun = {
  id: "a1",
  snapshot_id: "s1",
  state: "completed",
  created_at: "2025-06-02T11:00:00Z",
  graph_schema_version: "v1",
};

const SNAPSHOT: Snapshot = {
  id: "s1",
  project_id: "p1",
  provider: "github",
  created_at: "2025-06-02T10:00:00Z",
  content_hash: "cafebabedeadbeef1234",
  file_count: 12,
};

function repositoryIndex(overrides: Partial<RepositoryIndex> = {}): RepositoryIndex {
  return {
    status: "not_indexed",
    project_id: "p1",
    snapshot_id: "s1",
    analysis_id: "a1",
    embedding_model: "codestral-embed",
    embedding_dimension: 1024,
    total_files: 10,
    processed_files: 10,
    total_chunks: 40,
    embedded_chunks: 40,
    failed_chunks: 0,
    error_message: null,
    started_at: "2025-06-02T12:00:00Z",
    finished_at: "2025-06-02T12:00:30Z",
    created_at: "2025-06-02T12:00:00Z",
    updated_at: "2025-06-02T12:00:30Z",
    ...overrides,
  };
}

function chat(overrides: Partial<AssistantChat> = {}): AssistantChat {
  return {
    id: "c1",
    project_id: "p1",
    analysis_id: "a1",
    title: "How does authentication work?",
    created_at: "2025-06-03T10:00:00Z",
    updated_at: "2025-06-03T10:00:00Z",
    ...overrides,
  };
}

function message(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    id: "m1",
    chat_id: "c1",
    role: "assistant",
    content: "A previous answer.",
    citations: [],
    tool_metadata: [],
    created_at: "2025-06-03T10:00:05Z",
    ...overrides,
  };
}

function sourcePreview(filePath: string, line: number): SourcePreview {
  const start = Math.max(1, line - 3);
  const lines = Array.from({ length: 8 }, (_, index) => ({
    line_number: start + index,
    content: start + index === line ? "def authenticate(token):" : "# context",
  }));
  return {
    analysis_id: "a1",
    file_path: filePath,
    start_line: start,
    end_line: start + lines.length - 1,
    total_lines: 120,
    highlight_lines: [line],
    lines,
  };
}

// ------------------------------------------------- shared backend simulation

type BackendOptions = {
  index?: RepositoryIndex;
  chats?: AssistantChat[];
  chatDetail?: { chat: AssistantChat; messages: AssistantMessage[] };
  messageStream?: () => Response;
};

let fetchMock: ReturnType<typeof vi.fn>;
let indexCalls: { method: string; path: string }[];
let deletedChats: string[];
let chatsState: AssistantChat[];

function mockBackend(options: BackendOptions = {}) {
  const index = options.index ?? repositoryIndex({ status: "ready" });
  indexCalls = [];
  deletedChats = [];
  chatsState = [...(options.chats ?? [])];

  fetchMock.mockImplementation(async (url: URL | string, init?: RequestInit) => {
    const path = String(url);
    const method = init?.method ?? "GET";

    if (path.endsWith("/api/v1/analyses/a1")) return json(ANALYSIS);
    if (path.includes("/api/v1/projects/p1/snapshots")) {
      return json({ items: [SNAPSHOT], pagination: { page: 1, per_page: 100, total: 1 } });
    }
    if (path.includes("/assistant/index/retry")) {
      indexCalls.push({ method, path });
      return json(repositoryIndex({ status: "queued" }), 202);
    }
    if (path.includes("/assistant/index")) {
      if (method === "POST") {
        indexCalls.push({ method, path });
        return json(repositoryIndex({ status: "queued", processed_files: 0 }), 202);
      }
      return json(index);
    }
    if (path.includes("/assistant/chats")) {
      // Deeper routes first: chats/{chat_id}/messages and chats/{chat_id}.
      const chatMatch = path.match(/\/assistant\/chats\/([^/?]+)/);
      if (chatMatch) {
        const chatId = chatMatch[1];
        if (path.includes("/messages")) {
          return options.messageStream
            ? options.messageStream()
            : sseResponse([
                sse("status", { message: "Preparing your question…" }),
                sse("done", { answer: "OK", tool_metadata: [] }),
              ]);
        }
        if (method === "DELETE") {
          deletedChats.push(chatId);
          chatsState = chatsState.filter((item) => item.id !== chatId);
          return json(null, 204);
        }
        return json(options.chatDetail ?? { chat: chat({ id: chatId }), messages: [] });
      }
      if (method === "POST") {
        return json(chat({ id: "c-new" }), 201);
      }
      return json({
        items: [...chatsState],
        pagination: { page: 1, per_page: 50, total: chatsState.length },
      });
    }
    if (path.includes("/analyses/a1/source")) {
      const filePath = new URL(path).searchParams.get("file_path") ?? "app/auth.py";
      return json(sourcePreview(filePath, 10));
    }
    throw new Error(`unexpected request: ${method} ${path}`);
  });
}

beforeEach(() => {
  // jsdom does not implement scrolling; the workspace auto-scrolls on
  // new messages.
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function mountWorkspace() {
  return render(
    <>
      <AskWorkspace project={PROJECT} projectId="p1" analysisId="a1" />
      <Toaster />
    </>
  );
}

// ------------------------------------------------------- indexing status card

describe("IndexingStatusCard", () => {
  it("shows the start action and explanation when not indexed", () => {
    const onStart = vi.fn();
    render(
      <IndexingStatusCard
        status={repositoryIndex({ status: "not_indexed" })}
        busy={false}
        onStart={onStart}
        onRetry={vi.fn()}
      />
    );
    expect(screen.getByText(/has not been indexed yet/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start indexing" }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("renders persisted counters while indexing is running", () => {
    render(
      <IndexingStatusCard
        status={repositoryIndex({
          status: "running",
          processed_files: 3,
          total_files: 10,
          embedded_chunks: 12,
          failed_chunks: 0,
        })}
        busy={false}
        onStart={vi.fn()}
        onRetry={vi.fn()}
      />
    );
    expect(screen.getByTestId("index-files-progress")).toHaveTextContent("3 / 10 files");
    expect(screen.getByTestId("index-chunks-progress")).toHaveTextContent("embedded 12 chunks");
    // No start/retry actions while a job is active.
    expect(screen.queryByRole("button", { name: /index/i })).not.toBeInTheDocument();
  });

  it("shows the error message and both recovery actions after failure", () => {
    const onStart = vi.fn();
    const onRetry = vi.fn();
    render(
      <IndexingStatusCard
        status={repositoryIndex({ status: "failed", error_message: "Embedding failed." })}
        busy={false}
        onStart={onStart}
        onRetry={onRetry}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Indexing failed.");
    expect(screen.getByText("Embedding failed.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start indexing" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(false);
  });

  it("summarizes a ready index and offers re-index", () => {
    const onRetry = vi.fn();
    render(
      <IndexingStatusCard
        status={repositoryIndex({
          status: "ready",
          total_chunks: 40,
          processed_files: 10,
        })}
        busy={false}
        onStart={vi.fn()}
        onRetry={onRetry}
      />
    );
    expect(screen.getByText(/40 chunks across 10 files/i)).toBeInTheDocument();
    expect(screen.getByText(/codestral-embed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    expect(onRetry).toHaveBeenCalledWith(true);
  });
});

// ---------------------------------------------------------------- workspace

describe("AskWorkspace", () => {
  it("disables sending until the repository index exists and starts indexing on demand", async () => {
    mockBackend({ index: repositoryIndex({ status: "not_indexed" }) });
    mountWorkspace();

    await screen.findByText("Index this analysis");
    expect(
      screen.getByText(/Sending is disabled until the repository index is ready/i)
    ).toBeInTheDocument();
    // No suggested questions until the index is ready.
    expect(screen.queryByTestId("suggested-question-architecture")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Ask something about this repository")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Start indexing" }));
    await waitFor(() => expect(indexCalls).toHaveLength(1));
    expect(indexCalls[0].method).toBe("POST");
    expect(indexCalls[0].path).toContain("/assistant/index");
  });

  it("streams a live answer with tool activity, then opens the cited source in the evidence drawer", async () => {
    const gated = gatedSseResponse(
      [
        sse("status", { message: "Preparing your question…" }),
        sse("tool_start", { tool: "search_code", label: "Searching the codebase…" }),
        sse("tool_result", { tool: "search_code", status: "ok", ok: true }),
        sse("token", { text: "Authentication is handled" }),
      ],
      () => [
        sse("token", { text: " by `app/auth.py`." }),
        sse("citations", {
          citations: [
            {
              file_path: "app/auth.py",
              start_line: 10,
              end_line: 18,
              symbol_name: "authenticate",
              evidence_type: "semantic",
            },
          ],
        }),
        sse("done", {
          answer: "Authentication is handled by `app/auth.py`.",
          tool_metadata: [
            { tool: "search_code", status: "ok", summary: "Searching the codebase…" },
          ],
        }),
      ]
    );
    mockBackend({ messageStream: () => gated.response });
    mountWorkspace();

    // Ready index → suggested questions.
    fireEvent.click(await screen.findByTestId("suggested-question-authentication"));

    // Live streaming state: partial tokens, tool activity, status cleared.
    const live = await screen.findByTestId("chat-assistant-message");
    await waitFor(() => expect(live).toHaveTextContent("Authentication is handled"));
    expect(screen.getByTestId("tool-activity")).toHaveTextContent("Searching the codebase…");
    expect(screen.getByTestId("chat-user-message")).toHaveTextContent(
      "How does authentication work?"
    );

    // Release the rest of the stream: citations + done finalize the answer.
    await act(async () => {
      gated.release();
    });

    const finalized = await screen.findByTestId("chat-assistant-message");
    await waitFor(() =>
      expect(finalized).toHaveTextContent("Authentication is handled by app/auth.py.")
    );
    expect(screen.queryByTestId("chat-status")).not.toBeInTheDocument();

    // Citation rendered and opens the shared source evidence drawer.
    const citation = screen.getByTestId("citation-auth.py");
    expect(citation).toHaveAttribute("aria-label", "Open source: app/auth.py, lines 10 to 18");
    fireEvent.click(citation);
    expect(await screen.findByTestId("source-evidence-file")).toHaveTextContent("app/auth.py");
  });

  it("keeps a partial answer visible when the stream ends without a done event", async () => {
    mockBackend({
      messageStream: () => sseResponse([sse("token", { text: "Partial answer" })]),
    });
    mountWorkspace();

    fireEvent.click(await screen.findByTestId("suggested-question-architecture"));
    await waitFor(() =>
      expect(screen.getByTestId("chat-assistant-message")).toHaveTextContent("Partial answer")
    );
  });

  it("surfaces a stream error event as a toast without losing the user message", async () => {
    mockBackend({
      messageStream: () =>
        sseResponse([sse("error", { message: "The AI provider is temporarily unavailable." })]),
    });
    mountWorkspace();

    fireEvent.click(await screen.findByTestId("suggested-question-tests"));
    expect(await screen.findByText(/AI provider is temporarily unavailable/i)).toBeInTheDocument();
    expect(screen.getByTestId("chat-user-message")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-assistant-message")).not.toBeInTheDocument();
  });

  it("maps an INDEX_NOT_READY HTTP error to an assistant-specific toast", async () => {
    mockBackend({
      messageStream: () =>
        json({ error: { code: "INDEX_NOT_READY", message: "Repository index not ready." } }, 409),
    });
    mountWorkspace();

    fireEvent.click(await screen.findByTestId("suggested-question-impact"));
    expect(await screen.findByText(/This analysis has not been indexed yet/i)).toBeInTheDocument();
  });

  it("lists conversations, loads the selected one, and deletes it", async () => {
    const existing = chat({ id: "c2", title: "Old conversation" });
    mockBackend({
      chats: [existing],
      chatDetail: {
        chat: existing,
        messages: [
          message({ id: "m1", chat_id: "c2", role: "user", content: "Earlier question" }),
        ],
      },
    });
    mountWorkspace();

    // Sidebar lists the persisted conversation (exact name; the delete
    // button's aria-label also contains the title).
    fireEvent.click(await screen.findByRole("button", { name: "Old conversation" }));

    // Selecting it loads its messages (empty state gone).
    await screen.findByText("Earlier question");
    expect(screen.queryByTestId("suggested-question-architecture")).not.toBeInTheDocument();

    // New chat clears the view back to the empty state.
    fireEvent.click(screen.getByTestId("new-chat-button"));
    expect(await screen.findByTestId("suggested-question-architecture")).toBeInTheDocument();
    expect(screen.queryByText("Earlier question")).not.toBeInTheDocument();

    // Deleting a conversation calls the API and refreshes the list.
    fireEvent.click(screen.getByTestId("delete-chat-c2"));
    await waitFor(() => expect(deletedChats).toEqual(["c2"]));
    expect(await screen.findByText(/no conversations yet/i)).toBeInTheDocument();
  });
});

// ------------------------------------------------------------- SSE parsing

describe("streamAssistantMessage", () => {
  it("parses frames split across chunk boundaries and skips malformed frames", async () => {
    const events: { event: string; data: Record<string, unknown> }[] = [];
    fetchMock.mockImplementation(async () =>
      sseResponse([
        'event: token\ndata: {not json}\n\n', // malformed JSON → skipped
        'event: stat', // frame split mid-field across chunks
        'us\ndata: {"message": "Preparing…"}\n\n',
        'event: token\nda', // frame split mid data field
        'ta: {"text": "hello"}\n\n',
        'event: done\ndata: {"an', // frame split mid-JSON
        'swer": "hello world", "tool_metadata": []}\n\n',
      ])
    );

    await streamAssistantMessage({
      projectId: "p1",
      analysisId: "a1",
      chatId: "c1",
      content: "hi",
      onEvent: (event) => events.push(event as { event: string; data: Record<string, unknown> }),
    });

    expect(events.map((event) => event.event)).toEqual(["status", "token", "done"]);
    expect(events[1].data).toEqual({ text: "hello" });
    expect(events[2].data).toEqual({ answer: "hello world", tool_metadata: [] });
  });

  it("sends the message content as JSON with cookie credentials", async () => {
    fetchMock.mockImplementation(
      async () => sseResponse([sse("done", { answer: "ok", tool_metadata: [] })])
    );

    await streamAssistantMessage({
      projectId: "p1",
      analysisId: "a1",
      chatId: "c1",
      content: "What is this?",
      onEvent: vi.fn(),
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/api/v1/projects/p1/analyses/a1/assistant/chats/c1/messages");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
    expect(JSON.parse(String(init?.body))).toEqual({ content: "What is this?" });
  });
});

// --------------------------------------------------------- error mapping

describe("assistantError", () => {
  it("maps assistant error codes to actionable messages", () => {
    expect(
      assistantError(new ApiError(409, "INDEX_NOT_READY", "Repository index not ready."))
    ).toContain("Start indexing first");
    expect(
      assistantError(new ApiError(503, "AI_PROVIDER_NOT_CONFIGURED", "missing key"))
    ).toContain("missing Mistral API key");
    expect(assistantError(new Error("boom"))).toBe("boom");
  });
});
