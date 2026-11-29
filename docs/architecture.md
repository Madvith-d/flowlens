# FlowLens Architecture

**Status:** MVP phases complete; Upgrade 1 — Explainable Analysis complete
(all work on `main`).

## Overview

FlowLens is a two-tier application:

- **Backend** (`backend/`): FastAPI service providing authentication, GitHub App
  integration, source ingestion, static AST analysis, dependency resolution,
  graph construction, impact analysis, diff/coverage mapping and Markdown
  report generation.
- **Frontend** (`frontend/`): Next.js + React + TypeScript application consuming
  the versioned API in `contracts/openapi.yaml`.

The shared integration boundary is the OpenAPI contract. All cross-team payload
changes must be made there first, coordinated between contributors.

## Backend layers (owner: Madvith)

- `app/api/` — HTTP routes, request/response schemas, error envelope.
- `app/core/` — typed settings, logging, request IDs, security helpers.
- `app/db/` — SQLAlchemy session management and Alembic migrations.
- `app/models/` — ORM models: User, GitHubCredential, GitHubInstallation,
  GitHubRepositoryConnection, Project, SourceSnapshot, AnalysisRun, Symbol,
  DependencyEdge, Report.
- `app/repositories/` — data access with ownership checks.
- `app/services/` — domain services:
  - `auth/` — GitHub App user authorization, sessions, CSRF.
  - `github/` — installations, repository access verification, source fetch.
  - `ingestion/` — safe ZIP extraction and snapshot creation.
  - `analysis/` — AST parsing and symbol catalog.
  - `resolution/` — name/cross-file resolution (AST resolver, optional Jedi adapter).
  - `graph/` — NetworkX graph storage and query APIs.
  - `impact/` — BFS upstream/downstream traversal and risk scoring.
  - `diff/` — unified diff parsing and changed-symbol mapping.
  - `coverage/` — Coverage.py JSON mapping.
  - `reports/` — deterministic Markdown report generation.

## Frontend structure (owner: Sameeksha)

- `src/app/` — Next.js App Router pages/layouts. All authenticated pages
  render through a shared application shell (`src/components/layout/`):
  a fixed 256px sidebar (collapsible, slide-out drawer below `lg`), a
  sticky topbar with route-derived breadcrumbs, and a consistent
  max-width-1440px page container.
- `src/components/` — shared UI components: `layout/` (app shell, sidebar,
  topbar, page header/container, breadcrumb and project navigation) and
  `ui/` (shadcn-style primitives, including a keyboard-accessible tabs
  component used by the graph side panel and the change-review page).
- `src/features/` — feature modules (auth, projects, github, graph, impact,
  diff, coverage, reports, overview, source-evidence).
- `src/lib/` — API client, utilities.
- `src/types/` — TypeScript types generated from `contracts/openapi.yaml`.

## Upgrade 1 — Explainable Analysis (implemented on `main`)

Four additions make the stored analysis results interpretable without
changing the analysis algorithms:

- **Repository Overview** (`services/analysis/overview.py`,
  `GET /analyses/{id}/overview`). A deterministic summary computed from
  stored analysis data: file/module/class/function/method counts, unique
  dependency edges per kind (never `CONTAINS`), reference resolution
  counters from the run's authoritative resolver records (a persisted
  `resolved_reference_count` was added — migration `a9c4d1e2b3f5` —
  because only unresolved/ambiguous were previously stored), top-10
  dependency hotspots by degree, top modules by cross-module dependency
  count, aggregated module-to-module `module_edges` (bounded to the top
  50 pairs, per-kind breakdowns) for the architecture diagram, and
  diagnostics. Ownership and completion are enforced; empty
  repositories return zeroes, not errors.
- **Scoped graph navigation** (`graph.py`, `focus_node_id` on
  `GET /analyses/{id}/graph`). The scoped response serves the focus
  symbol, its lexical descendants at the requested view level, and direct
  external dependency partners as context, plus a `scope` block
  identifying the focus. Without the parameter the historical full-view
  response is unchanged. The frontend defaults to the module view and
  navigates Repository → module → class → function with breadcrumbs and a
  back action. Neighborhood expansion
  (`GET /analyses/{id}/nodes/{node_id}/neighbors`) is view-aware too: in
  module/class views the traversal seeds from the selected node's view
  representative plus its lexical descendants and collapses back to
  view-level nodes, so one view never mixes granularities.
- **Complete impact path steps** (`impact.py`). Paths keep their `edges`
  ID array (used for graph highlighting) and gain a `steps` array with
  per-hop symbol ids/names, relationship kind, and the representative
  edge's stored evidence (file, line, column, expression, confidence,
  resolver). Steps come from the same representative edge the traversal
  chose — evidence is never reconstructed from node names, and upstream
  paths run impacted→target while downstream run target→impacted. The
  frontend renders paths step-by-step independently of the visible graph,
  with an honest fallback for legacy responses.
- **Source preview** (`services/analysis/source.py`,
  `GET /analyses/{id}/source`). A bounded (≤200 lines) read-only preview
  from the stored snapshot: ownership and completion enforced, only
  catalogued snapshot paths, absolute/`..`/backslash paths and symlink
  escapes rejected via realpath containment, snapshot-relative paths only
  (server paths never leak). The frontend drawer opens from graph
  relationships, edge evidence, and impact path steps; when GitHub
  provenance exists it links to the exact file/line at the analyzed commit
  SHA (never the mutable default branch).

Frontend feature modules: `features/overview/` (analysis overview page —
the default destination after an analysis completes) and
`features/source-evidence/` (service, drawer, read-only Python viewer with
a lightweight highlighter — no code-editor dependency).

## Data flow

1. User signs in with GitHub (GitHub App user authorization, backend code exchange).
2. Project creation from a verified GitHub repository or a validated ZIP upload
   produces an immutable source snapshot.
3. An analysis run parses and resolves the snapshot, producing symbols and typed
   dependency edges with evidence and confidence.
4. Graph APIs serve bounded, filtered subgraphs; impact APIs compute
   upstream/downstream effects with explainable risk scoring.
5. Diff/coverage data can be attached to an analysis; reports export the
   results as Markdown.

## Ingestion and static analysis (implemented: Phases 3A + 4A)

- **Snapshots are provider-agnostic.** GitHub imports (`services/github`) and ZIP
  uploads (`services/ingestion/zip_archive.py`) both produce the same internal
  representation: an immutable `SourceSnapshot` row plus a snapshot directory
  under `STORAGE_ROOT/snapshots/{snapshot_id}/`. Analysis code never branches on
  the provider.
- **Extraction is bounded and safe.** Archive entries are normalized and
  validated (no absolute paths, no `..`, no links, no duplicates), then written
  with file-count, per-file, total-uncompressed, and compression-ratio limits.
  Excluded directories (`.git`, `__pycache__`, virtualenvs, …) are skipped and
  reported. Uploaded/GitHub source is never imported, executed, or installed.
- **Analysis is per-run and immutable.** `POST /snapshots/{id}/analyses` creates
  an `AnalysisRun` (`queued` → `running` → `completed` /
  `completed_with_warnings` / `failed`) and parses every `*.py` file with the
  standard library `ast` module: modules, classes (bases), functions, async
  functions, methods, nested definitions, decorators, imports, and call
  expressions, each with file-relative line/column spans.
- **Symbols are deterministic within a run.** IDs hash the structural key
  (analysis, file, kind, qualified name, span), qualified names use
  `module:Class.method` / `module:function` / `module:function.nested`, and
  catalogue queries are deterministically ordered by
  `(file_path, start_line, start_column, qualified_name)`.
- **Diagnostics, not guesses.** Syntax errors, encoding errors, oversized files,
  and the symbol budget are recorded as diagnostics per file; a broken file never
  stops the rest of the snapshot from being analysed. Call expressions are stored
  as expressions only — resolution (with evidence and confidence) is Phase 5A.

## Resolution and dependency graph (implemented: Phase 5A)

- **Resolution happens after extraction, on stored records.** The resolver
  (`services/analysis/resolver.py`) consumes plain symbol/call/import records —
  not ASTs and not ORM rows — so any future extraction pipeline can reuse it
  (`DependencyResolver` protocol). It resolves lexical module-local calls,
  imports and aliases (`import x as y`, `from m import n as z`, relative
  imports), module-qualified calls, `self.method()` against the lexical class,
  inherited methods through resolvable bases, unsuffixed class-method calls,
  and class bases (INHERITS). External imports (stdlib/third-party) are out of
  scope: they produce no edge and no diagnostic.
- **Every edge is typed, evidenced, and deduplicated.** Edges are unique per
  `(source, target, kind)` with a stable ID; each stores the producing resolver
  name, the most conservative contributing confidence, and bounded evidence
  locations (file, line, column, expression). Ambiguous references (duplicate
  symbol names) and unresolved references (dynamic calls, unknown receivers)
  are recorded as diagnostics with exact occurrence counters on the run —
  nothing is ever silently guessed.
- **`CONTAINS` is structural, never a dependency.** It is derived from
  `Symbol.parent_id` at graph-build time and excluded from traversals and
  metrics; `dependency_edges` stores only CALLS / IMPORTS / INHERITS /
  REFERENCES.
- **Graph queries are bounded and deterministic.** `services/analysis/graph.py`
  builds a per-analysis NetworkX graph and serves three views (`module`,
  `class`, `function` collapse, each documented in the service), node-kind and
  edge-kind filters, node limits with explicit `truncated`, node detail with
  in/out-degree and reachable counts, and depth/direction-limited neighborhood
  expansion. Reachability is computed via SCC condensation over the dependency
  graph (cycle-safe) and only while the graph is within the configured metrics
  budget (`GRAPH_METRICS_MAX_NODES`); beyond it, degrees are still served and
  reachability is omitted rather than estimated. Graph endpoints answer 409
  `ANALYSIS_NOT_READY` until the analysis completes.

## Impact and risk scoring (implemented: Phase 6A)

- **Impact is BFS with shortest-hop distances and cycle protection**
  (`services/analysis/impact.py`). `POST /analyses/{id}/impact` traverses
  only stored dependency edges (never `CONTAINS`) from one or more targets
  (1–10, deduplicated), in `upstream` (callers/dependents), `downstream`
  (dependencies), or `both` directions, bounded by `max_depth` (1–10).
  Impacted nodes are classified direct (hop distance 1) vs transitive, carry
  per-target attribution, an exact `min_hops`, and representative shortest
  paths — ordered sequences of the same edge IDs the graph API exposes, so
  clients can correlate them. Beyond `IMPACT_MAX_IMPACTED_NODES` the list is
  truncated, flagged, and warned about.
- **The risk score is a versioned, explainable prioritization heuristic**
  (`services/analysis/risk.py`) — explicitly not a failure probability, per
  the contract. Configurable weights (default 35/20/15/15/15) cover normalized
  upstream reachable dependents, in-degree centrality, downstream breadth, a
  structural public/entry-point indicator, and coverage deficiency; with no
  coverage attached the coverage factor is excluded, the remaining weights
  are renormalized, and the fact is disclosed via `coverage_included: false`
  plus caveats. Every factor reports its raw value, normalized value, and
  applied weight; unresolvable reachability (metrics budget exceeded) removes
  factors rather than estimating them.
- **Diff, coverage and reports complete the review loop (Phase 7A)**
  (`services/analysis/diffmap.py`, `coverage.py`, `reports.py`).
  `POST /analyses/{id}/diff` parses a unified diff and maps changed lines
  (new- and old-side) onto stored symbol spans — added/modified/deleted per
  symbol, module-level changes and paths missing from the snapshot reported
  unmapped with explicit reasons — then computes a combined impact (per-target
  attribution, capped to the 10-target contract bound).
  `POST /analyses/{id}/coverage` validates a Coverage.py JSON artifact
  with strict schema checks and conservative path matching, classifying each
  symbol covered / partially_covered / uncovered / unknown; missing coverage
  is `unknown`, never zero, and re-attachment atomically replaces the mapping.
  Attached coverage populates `coverage_summary` on impact responses, activates
  the risk coverage factor, and powers `coverage_status` on graph nodes.
  `POST /analyses/{id}/reports` renders deterministic Markdown from the stored
  analysis/impact/coverage data (escaped table cells, fixed ordering,
  metadata/targets/impact/risk/coverage/diagnostics/exclusions sections;
  identical inputs produce byte-identical documents) and stores it via
  `ReportStorage`; `GET /reports/{id}/download` streams the artifact with an
  attachment filename. All three enforce per-user analysis ownership and
  completion.

## Security invariants

- Analyzed source is never executed or imported.
- GitHub credentials stay server-side, encrypted at rest.
- Origin/CSRF validation for cookie-authenticated state-changing requests.
- Strict CORS origins; SSRF allowlist for GitHub API/archive hosts.
- Per-user ownership checks on every project/snapshot/analysis/report resource.
- No server paths, secrets, or stack traces in API responses.
- Every response carries `X-Content-Type-Options: nosniff`.

## Phase 8 hardening notes

- **Token refresh:** expired GitHub access tokens are refreshed transparently
  with the stored (encrypted) refresh token; the rotated pair replaces the
  stored credentials. A failed refresh surfaces the stable 401
  `GITHUB_TOKEN_ERROR` envelope so the client prompts a fresh sign-in.
- **URL hardening:** user-supplied refs are validated (no `..`, no control
  characters) and percent-encoded before being placed into GitHub API/archive
  URLs; repository `owner/name` values are shape-checked. A crafted ref cannot
  redirect an authenticated request to a different API path.
- **Archive redirects:** repository archive downloads follow redirects only
  within the SSRF allowlist, with a bounded hop count (matching the API
  client's behavior).
- **Analysis containment:** an unexpected error during analysis marks the run
  `failed` with the stable `INTERNAL_ERROR` code (plus a diagnostic row)
  instead of leaving it in `running` or leaking a 500; the wall-clock budget
  (`ANALYSIS_MAX_WALL_SECONDS`, default 120) stops runaway parses with an
  explicit `ANALYSIS_TIME_BUDGET_EXCEEDED` diagnostic.
- **Retention:** expired OAuth states and application sessions are purged
  opportunistically (24 h grace window) when new ones are created; both tables
  carry an index on `expires_at` (migration `f7a3b9c1d204`).


## Ask FlowLens — repository RAG assistant (implemented on `main`)

Ask FlowLens answers natural-language questions about an analyzed repository,
grounded in the indexed snapshot, with clickable citations that open the
existing source-evidence drawer.

### Components

- **AI providers** (`app/services/ai/`): Mistral chat and embeddings via
  LangChain's Mistral integration (`langchain-mistralai`: `ChatMistralAI`
  and `MistralAIEmbeddings`) behind the `ChatProvider`/`EmbeddingProvider`
  protocols (`langchain_client.py`). Chat model `MISTRAL_CHAT_MODEL`
  (default `mistral-small-latest`), embeddings
  `MISTRAL_EMBEDDING_MODEL` (default `codestral-embed`), temperature 0
  for deterministic grounded answers. LangChain handles tool binding and
  bounded retries; provider exceptions are translated to FlowLens'
  `Provider*` taxonomy (auth → 503 `AI_PROVIDER_NOT_CONFIGURED`,
  transient/5xx → retryable). The API key is a server-only secret and is
  never sent to the frontend. Note: `MistralAIEmbeddings` fetches a
  tokenizer from the HuggingFace Hub on first use (cached afterwards).
- **Vector store** (`app/services/rag/vector_store/`): Qdrant behind a
  `VectorStore` protocol. One collection (`QDRANT_COLLECTION`, default
  `flowlens_code_chunks`) holds point vectors keyed by deterministic chunk
  IDs (`uuid5(NAMESPACE_URL, chunk_id)`; Qdrant requires UUID point IDs).
  Chunk *text* is never stored in Qdrant — vectors carry metadata only and
  are hydrated from the relational `repository_chunks` rows at retrieval
  time, so the vector store can be wiped and rebuilt from the database at
  any time.
- **Indexing** (`app/services/rag/indexing_pipeline.py`,
  `indexing_service.py`): runs in a background thread after an analysis
  completes (hooked via `AnalysisService(on_completed=...)` when
  `MISTRAL_API_KEY` is configured). It reads the immutable snapshot through
  a traversal-safe reader (extension allowlist, secret-pattern exclusion,
  path-escape rejection), chunks Python files AST-aware (module headers,
  symbols, large-symbol fragments with overlap; markdown/rst/toml/ini/yaml
  sectioned; deterministic windows otherwise), embeds in batches, and
  records a persisted state machine: `queued → running → ready/failed`
  (`repository_indexes` row per analysis, unique constraint, restart
  recovery marks interrupted rows failed). Indexing is idempotent and
  retryable (`POST .../assistant/index/retry`, `?force=true` re-indexes a
  ready index).
- **Retrieval** (`app/services/rag/retrieval.py`, `reranking.py`,
  `graph_retrieval.py`, `context_builder.py`): hybrid — Qdrant semantic
  search plus relational keyword search, fused with Reciprocal Rank Fusion
  (k=60). Graph-aware expansion follows existing `DependencyEdge` rows from
  the top semantic symbol seeds. All retrieval is scoped to one analysis
  (Qdrant payload filter on `analysis_id`), and contexts are deduplicated
  and truncated to `RAG_MAX_CONTEXT_CHARS`.
- **Agent** (`app/services/rag/agent.py` + `tools/`): a read-only tool-calling
  loop bounded by `RAG_MAX_TOOL_CALLS` plus a round budget. Seven tools —
  `search_code`, `get_symbol`, `get_source`, `get_callers`,
  `get_dependencies`, `get_impact`, `get_file_outline` — reuse the existing
  symbol, source-preview, graph, and impact services with strict Pydantic
  argument validation and per-tool timeouts. Repeated identical calls are
  short-circuited. Answers stream as SSE with citations deduplicated and
  capped at 12.
- **API** (`app/api/v1/assistant.py`): index status/start/retry, chat CRUD,
  and `POST .../chats/{chat_id}/messages` streaming
  `status/tool_start/tool_result/token/citations/done/error` SSE events.
  Ownership and project/analysis scope re-validated on every request.
- **Frontend** (`frontend/src/features/ask/`, page
  `/projects/[project_id]/ask`): conversation sidebar, streaming chat with
  Markdown answers, tool-activity indicators (labels only, never raw tool
  JSON), suggested questions, an indexing status card with real persisted
  counters, and citations that open the shared `SourceEvidenceDrawer`.

### Operating notes

1. **Why Qdrant:** the assistant needs nearest-neighbor search over
   embedding vectors; SQLite (FlowLens's relational store) has no vector
   index. Qdrant runs as a separate stateless-API service with its own
   volume.
2. **Qdrant vs the relational database:** SQLite remains the source of
   truth — chunks, indexes, chats, and messages live in the relational
   schema (migration `d4b2a7c8e9f1`). Qdrant holds only derived,
   rebuildable vectors; losing it never loses data.
3. **Mistral API key:** set `MISTRAL_API_KEY` in `backend/.env`. Without it
   the feature stays dormant: completed analyses are not auto-indexed and
   chat requests return 503 `AI_PROVIDER_NOT_CONFIGURED` (the UI explains
   this instead of failing silently).
4. **Model configuration:** `MISTRAL_CHAT_MODEL` and
   `MISTRAL_EMBEDDING_MODEL` are settings; see `backend/.env.example`.
5. **Starting Qdrant locally:** `docker compose up qdrant` (image pinned to
   `qdrant/qdrant:v1.13.2`, port 6333, named volume `qdrant_data`), or any
   Qdrant instance via `QDRANT_URL`/`QDRANT_API_KEY`. The backend connects
   with `check_compatibility=False`, so an unreachable Qdrant only fails
   assistant requests (`VECTOR_STORE_UNAVAILABLE`), never the rest of the
   app.
6. **How indexing works:** after an analysis completes, a background thread
   reads the snapshot, chunks it, embeds batches, upserts vectors, and
   persists counters (`total_files`, `processed_files`, `total_chunks`,
   `embedded_chunks`, `failed_chunks`). Partial embedding failures yield a
   `ready` index with the failed-chunk count recorded; total failure yields
   `failed` with a retryable message.
7. **Reindexing:** "Re-index" in the UI (or
   `POST .../assistant/index/retry?force=true`) discards the existing
   chunks/vectors and re-runs the pipeline.
8. **Conversations:** `assistant_chats`/`assistant_messages` rows per
   user + project + analysis; listing, loading, and deletion are
   user-scoped, and history replays only within the same analysis.
9. **Vector scoping:** every Qdrant point carries the `analysis_id`;
   retrieval always filters on it, so answers can never mix snapshots —
   even though all analyses share one collection.
10. **Changed embedding model:** set
    `MISTRAL_EMBEDDING_MODEL` and force a re-index of each analysis (old
    vectors are replaced with the new model's). Switching models without
    re-indexing mixes incompatible vector spaces within an analysis.
11. **Reset/rebuild the vector index:** deleting the Qdrant collection
    (or wiping the volume) is safe — the next re-index recreates it from
    the relational chunk rows. Nothing else needs restoring.
12. **Persistent Qdrant storage:** the docker-compose `qdrant_data` named
    volume survives `docker compose down` (only `down -v` removes it).
13. **Security and privacy:** repository content is read from the local
    snapshot and sent only to the configured Mistral API
    (`MISTRAL_BASE_URL`) for embedding/chat; prompts embed an UNTRUSTED
    rule so repository text can't hijack the assistant; tools are
    read-only, bounded, and traversal-safe; analyzed code is still never
    executed; the API key, provider errors, and raw tool payloads never
    reach the frontend.
