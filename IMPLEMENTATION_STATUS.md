# FlowLens — Implementation Status

**Contributor:** Madvith (backend, GitHub integration, analysis engine)
**Current branch:** `main` (all development — including Upgrade 1 — lands
directly on `main`; the old per-contributor feature branches are history)
**Phase:** Upgrade 1 — Explainable Analysis complete (Phases 0–8 below)

## Completed work

### Phase 0 — Scaffold commit (on `main`, commit `9256538`) — done

Structure-only scaffold + shared `contracts/openapi.yaml`, verified: health
endpoints live, backend tests passed, frontend build/typecheck passed.

### Phase 2A — Backend foundation and account/session layer (merged to `main`) — done

FastAPI app factory with typed settings, JSON logging with credential
redaction, request IDs, stable error envelope, SQLAlchemy 2 models + Alembic,
Fernet token encryption, signed `HttpOnly` session cookies, Origin/CSRF
validation, GitHub App OAuth sign-in with one-time state, mocked-provider
tests. Commit `fbc4ec3`.

### Phase 3A — GitHub App installation and repository connection (merged to `main`) — done

RS256 app JWT, short-lived repository-scoped installation tokens, paginated
installations/repositories, ref→SHA resolution, allowlisted archive download
with SSRF guards, ownership-enforced import/refresh/disconnect. Migration
`a1c74f9d3e02`. Commit `439e6e6` (merged in `66ec9bc`).

### Phase 4A — Secure ZIP ingestion and AST analysis (merged to `main`) — done

Safe ZIP validation, streamed uploads, `ast` extraction with deterministic
symbol IDs, analysis runs and symbol catalogue APIs. Migration `b7f31c8e5a41`.
Commit `108b567` (merged in `11aafc6`).

### Phase 5A — Resolution, graph construction and graph APIs (merged to `main`) — done

`DependencyResolver` protocol + `StaticResolver` (lexical, imports/aliases,
relative imports, module-qualified calls, self/inherited methods, inheritance;
unresolved/ambiguous recorded, never guessed), `dependency_edges` with bounded
evidence, NetworkX graph service with module/class/function views, CONTAINS
kept structural, SCC-condensation reachability, bounded `/graph` + `/nodes` +
`/neighbors` APIs with ownership/409/404/400 envelopes. Migration
`c3d9e2ab5c71`. Commit `5976241` (merged in `34afcb2`).

### Phase 6A — Impact analysis and risk scoring (branch `madvith`)

**Traversal** (`app/services/analysis/impact.py`, new)
- `POST /api/v1/analyses/{analysis_id}/impact` per the frozen contract
  (`ImpactRequest`: 1–10 target IDs, direction `upstream`/`downstream`/`both`,
  `max_depth` 1–10 default 3).
- BFS over stored dependency edges only (never `CONTAINS`), visited-set cycle
  protection, shortest-hop distances, direct-vs-transitive classification.
- Multi-target: request IDs deduplicated; impacted nodes merged with exact
  `min_hops`, union `attributed_to`, no duplicates.
- Representative shortest paths: ordered sequences of the *same edge IDs the
  graph API exposes* (shared `view_edge_id`; representative kind per pair is
  CALLS > INHERITS > IMPORTS > REFERENCES), ordered target→impacted
  (downstream) or impacted→target (upstream), at most one per orientation.
- `IMPACT_MAX_IMPACTED_NODES` (500) bound with `truncated` flag + warning.
- Ownership enforced; 409 `ANALYSIS_NOT_READY` for unfinished runs; 404
  `ANALYSIS_NOT_FOUND`/`NOT_FOUND` (with `missing_target_ids` details) for
  missing analyses/targets; 400 `VALIDATION_ERROR` for bad requests.
- Warning strings disclose unresolved/ambiguous references excluded from the
  graph.

**Risk score** (`app/services/analysis/risk.py`, new)
- Versioned heuristic (`RISK_SCORE_VERSION`), configurable weights
  (default 35/20/15/15/15 per phases.md §20): upstream reachable dependents
  (normalized against `RISK_NORMALIZATION_CAP`), in-degree centrality
  (relative to graph max), downstream breadth, structural public/entry-point
  indicator (module-level def/module fraction), coverage deficiency.
- No coverage data exists before Phase 7A → factor excluded, weights
  renormalized over included factors, `coverage_included: false`, explicit
  caveat. Metrics-budget exemption removes reachability factors instead of
  estimating them. Every factor reports raw/normalized values and the applied
  (renormalized) weight; caveats state the score is a prioritization heuristic
  and NOT a failure probability.

## Files/modules added or changed (Phase 6A)

- Added: `app/services/analysis/impact.py`, `app/services/analysis/risk.py`,
  `app/api/v1/impact.py`, `tests/unit/test_impact_internals.py`,
  `tests/integration/test_impact_api.py`.
- Changed: `app/core/config.py` (impact/risk settings),
  `backend/.env.example`, `app/api/deps.py` (ImpactBundle),
  `app/main.py` (impact router), `app/services/analysis/graph.py`
  (extracted shared `view_edge_id` so impact path edge IDs match graph edge IDs),
  `docs/architecture.md`, `IMPLEMENTATION_STATUS.md`.
- No frontend files touched; no database changes; **no contract changes**
  (the impact route/schemas were already frozen in `contracts/openapi.yaml`).

## Exact commands executed and actual results

| Command | Result |
|---|---|
| `.venv/bin/python -m pytest -q` | **156 passed** (132 pre-existing + 24 new: 9 impact/risk unit, 15 impact API integration; 1 starlette deprecation warning). Baseline before this phase: 132 passed. |
| `.venv/bin/python -m compileall -q app tests` | clean |

(No migration this phase: impact is computed from stored analysis records.)

## Known issues, blockers, assumptions

- Risk is computed from *full*-graph metrics of the target set, independent of
  the requested direction/depth — by design: the factors characterize the
  targets, not the query. This is disclosed in factor descriptions.
- When the graph exceeds `GRAPH_METRICS_MAX_NODES`, reachability factors are
  excluded (score still served, with caveat) rather than estimated.
- Coverage deficiency is structurally wired but always excluded until Phase 7A
  attaches Coverage.py data; renormalization and disclosure are implemented and
  tested now.
- Impact runs on demand (no result persistence); `ImpactNode.paths` carries at
  most one representative path per orientation to keep payloads bounded.

## API/schema/database changes

- New endpoint (already in the frozen contract): `POST
  /api/v1/analyses/{analysis_id}/impact` → `ImpactResult` shape exactly per
  `contracts/openapi.yaml` (`targets`, `direction`, `max_depth`, `impacted`
  with `direct`/`min_hops`/`paths`/`attributed_to`, `truncated`, `risk` with
  factor breakdown and caveats, `warnings`, `coverage_summary: null`).
- Path edge IDs and graph edge IDs now come from one shared function, so
  clients can correlate impact paths with graph edges. No schema changes.


## Phase 7A — Diff, coverage and report services — done

- `app/services/analysis/diffmap.py`: unified diff parser (git-style headers
  or `---`/`+++` pairs, multiple files/hunks, added/deleted files) mapping
  changed lines (new- and old-side) onto stored symbol spans. Per-symbol
  classification added/modified/deleted; module symbols are deliberately not
  mapping targets so module-level changes are reported unmapped with an
  explicit reason; paths missing from the snapshot stay unmapped with a
  warning. Combined impact inherits the impact service (per-target
  attribution, deduplication, risk) with the mapped symbols capped to the
  10-target contract bound.
- `app/services/analysis/coverage.py`: strict Coverage.py JSON schema
  validation, conservative path normalization (exact, `a/`/`b/`/`./` prefixes,
  unique suffix match only) and per-symbol covered/partially_covered/
  uncovered/unknown classification. Missing coverage is `unknown`, never
  zero. Re-attachment replaces the previous mapping atomically.
- `coverage_files` / `symbol_coverage` tables (migration `e5b8f2a07c31`).
- `app/services/analysis/reports.py` + `ReportStorage`: deterministic
  Markdown reports generated from stored analysis/impact/coverage data with
  table-cell escaping (pipes/backslashes/newlines), deterministic ordering,
  metadata (project, provider, snapshot ref/commit, versions, direction,
  depth), targets, impacted nodes, risk factors and caveats, coverage
  section (summary + per-symbol rows, or explicit no-artifact state),
  diagnostics summary, exclusions/caveats. Same inputs produce
  byte-identical reports.
- Impact integration: `coverage_summary` is populated once coverage is
  attached; the risk `coverage_deficiency` factor (weight 0.15) activates,
  counting targets that are not fully covered (unknown stays deficient and is
  disclosed in a warning). Graph nodes expose real `coverage_status` (from
  `unknown` by default).
- New endpoints (frozen contract): `POST /analyses/{id}/diff` (422
  `DIFF_INVALID`), `POST /analyses/{id}/coverage` (400 `COVERAGE_INVALID`),
  `POST /analyses/{id}/reports` (201 `ReportInfo`),
  `GET /reports/{id}/download` (`text/markdown`, attachment filename). All
  enforce analysis ownership + completion; every existing test still passes.

## Next smallest actionable task

Phase 9 (merge + end-to-end integration): open the backend PR, then run the
integrated E2E journeys with Sameeksha on `main`.


## Phase 8 — Stabilization and security hardening (backend) — done

### Security audit results (reviewed, no defects found in these areas)

- Auth/session: one-time OAuth state (atomic conditional UPDATE), signed
  `HttpOnly` session cookie with server-side state, Origin validation on all
  unsafe methods, Fernet encryption at rest for access/refresh tokens,
  `secrets.compare_digest` signature checks. Existing tests already cover
  replayed/expired state, tampered cookies, revocation, and token leakage
  (`test_no_token_in_responses_or_cookies`).
- GitHub installation access: browser-supplied installation IDs are never
  trusted; every use re-verifies against the live user installation list.
  Installation tokens stay in memory only, are never persisted or returned.
- SSRF: API calls restricted to the configured API host with manually
  followed, allowlist-checked redirects (bounded); archive downloads were
  hardened this phase (below).
- Ownership: every project/snapshot/analysis/report route resolves ownership
  in the service layer and collapses "not yours" into "not found".
- Ingestion: ZIP/tar validation (traversal, symlinks, encrypted entries,
  duplicate names, count/size/ratio limits) was already complete and tested.

### Defects found and fixed

1. **Archive download redirects were dead code** — `download_archive` raised
   `ARCHIVE_DOWNLOAD_FAILED` for *every* redirect, even allowlisted ones,
   contradicting the documented behavior. Now follows redirects with the same
   bounded, allowlist-checked loop as API calls (`MAX_REDIRECT_HOPS`).
2. **User-supplied refs were interpolated into URLs unencoded** —
   `resolve_ref`/`download_archive` only replaced spaces, so `?`/`#` could
   alter the request URL and a `..` ref could walk the path to a different
   authenticated API endpoint. Refs are now validated (no `..`, no control
   chars, non-empty) and percent-encoded; `owner/repo` names are
   shape-checked before use.
3. **Expired credentials were used until GitHub rejected them** — the stored
   refresh token was never used. Added `refresh_token` to the provider
   interface (`grant_type=refresh_token`), and `active_access_token`
   (`services/auth/service.py`): expired access tokens are refreshed
   transparently and the rotated pair is re-encrypted and persisted; a failed
   refresh raises the stable 401 `GITHUB_TOKEN_ERROR` envelope.
4. **Unexpected analysis errors had no containment** — an exception mid-run
   aborted the request (500) and rolled the run row away. `_execute` now
   catches unexpected exceptions, records an `INTERNAL_ERROR` diagnostic, and
   finishes the run as `failed` with that stable error code.
5. **No retention for expired auth rows** — `oauth_states` and
   `user_sessions` grew without bound. Both repositories now purge rows
   expired beyond a 24 h grace window when new rows are created, backed by
   new `expires_at` indexes (migration `f7a3b9c1d204`).

### Additions

- Wall-clock analysis budget `ANALYSIS_MAX_WALL_SECONDS` (default 120 s):
  parsing stops with an explicit `ANALYSIS_TIME_BUDGET_EXCEEDED` diagnostic
  and the run finishes `completed_with_warnings` — results are never silently
  partial.
- `X-Content-Type-Options: nosniff` on every response.
- `.env.example`: documented that callback URLs derive from
  `BACKEND_PUBLIC_URL` (the previously listed `GITHUB_OAUTH_CALLBACK_URL`
  variable was never read); added `ANALYSIS_MAX_WALL_SECONDS`.
- `docs/architecture.md`: new "Phase 8 hardening notes" section.

### Profiling (synthetic 151-file / 1,801-symbol / 4,048-edge corpus, in-memory SQLite, mocked GitHub)

| Stage | Wall time |
|---|---|
| Upload + ZIP extraction (44 KiB zip) | ~28 ms |
| Analysis (parse + resolve + persist) | ~576–850 ms |
| Symbol search | ~7 ms |
| Graph API (filtered) | ~71 ms |
| Neighbor expansion | ~34 ms |
| Impact (hub symbol, 500-node cap hit, `truncated=true`) | ~95–170 ms |
| Report generation | ~52 ms |
| Report download | ~6 ms |

Analysis is the dominant cost and stays well inside the new wall-clock
budget; all query APIs are far below any latency concern. The impact/risk
path hit the configured `IMPACT_MAX_IMPACTED_NODES` bound correctly and
reported `truncated: true`.

### Files changed (Phase 8)

- `app/services/github/app_client.py` (redirect handling, URL hardening)
- `app/services/github/client.py` (provider `refresh_token`)
- `app/services/auth/service.py` (`active_access_token`)
- `app/services/github/service.py`, `app/services/projects/service.py`
  (refresh-aware token resolution; provider injection)
- `app/api/deps.py` (provider wiring for both bundles)
- `app/services/analysis/service.py` (failure containment, time budget)
- `app/core/config.py` (`analysis_max_wall_seconds`, docstring fix)
- `app/core/middleware.py` (nosniff header)
- `app/models/auth.py`, `app/repositories/auth.py` (retention + indexes)
- `alembic/versions/f7a3b9c1d204_phase8_expiry_indexes.py` (new migration)
- `.env.example`, `docs/architecture.md`, `IMPLEMENTATION_STATUS.md`
- Tests: `tests/unit/test_github_app_client.py` (+6),
  `tests/unit/test_oauth_state.py` (+2),
  `tests/integration/test_analysis_hardening.py` (new, 4),
  `tests/integration/test_token_refresh.py` (new, 3),
  `tests/conftest.py` (mock refresh support)

### Contract changes

None. No route, schema, or error-code changes; the new diagnostics are stored
rows only (the `diagnostics_summary` contract shape is unchanged).

## Exact commands executed and actual results (Phase 8)

| Command | Result |
|---|---|
| `.venv/bin/python -m pytest -q` | **227 passed** (212 pre-existing + 15 new), 1 starlette deprecation warning |
| `.venv/bin/python -m compileall -q app tests alembic/versions` | clean |
| `DATABASE_URL=sqlite:////tmp/fl_migrate_test.db .venv/bin/alembic upgrade head` | all 6 migrations applied cleanly on a fresh DB |
| `... alembic downgrade -1 && ... upgrade head` | new migration downgrades and re-upgrades cleanly; both indexes present |
| profiling scripts (scratchpad, mocked GitHub) | timings table above |

No lint/type-check tooling is configured for the backend (plain `pytest` +
`compileall` are the project's checks; `pyproject.toml` defines no ruff/mypy
config).

## Known issues, blockers, assumptions (Phase 8)

- Token refresh is verified against the mocked provider only; it follows
  GitHub's documented `grant_type=refresh_token` endpoint but has not been
  exercised against a real GitHub App (same caveat as all GitHub integration
  in this repo — mocked-provider tests only).
- Analysis remains synchronous in-request (documented MVP simplification);
  cancellation is therefore not applicable — the wall-clock budget bounds
  runtime instead. A worker-based runner can replace `_execute` without
  contract changes.
- Manual smoke test with a real development GitHub App remains outstanding
  (tracked since Phase 3A; requires real app credentials).



---

# Upgrade 1 — Explainable Analysis (branch `main`)

## Phase 0 — Reconnaissance and baseline (done)

**Branch:** `main` (clean tree; only untracked `upgrade1.md`). Phase 1–8
below all land directly on `main`.

**Architecture assessment.** Backend: FastAPI + SQLAlchemy 2 + Alembic +
NetworkX; request-scoped service "bundles" in `app/api/deps.py`;
repositories in `app/repositories/`; analysis pipeline in
`app/services/analysis/` (parser → resolver → graph/impact/risk/reports);
graph views collapse symbols via a `representative` mapping and expose
deterministic `view_edge_id` payloads shared by graph + impact; `CONTAINS`
is structural and never stored. Frontend: Next.js App Router with typed
services per feature, Cytoscape.js canvas, shared UI components, Vitest +
RTL tests under `frontend/tests/`. Contract: single `contracts/openapi.yaml`
mirrored by `frontend/src/types/api.ts`.

**Baseline (before any Upgrade 1 change):**

| Command | Result |
|---|---|
| `backend: .venv/bin/python -m pytest -q` | 227 passed |
| `backend: python -m compileall -q app tests` | clean |
| `frontend: npm test` | 142 passed (19 files) |
| `frontend: npm run typecheck` | clean |
| `frontend: npm run build` | clean |

(No pre-existing failures. Node required `env -u LD_LIBRARY_PATH` in this
environment — an IDE-injected libstdc++ conflict, unrelated to the repo.)

**Planned files.** Backend: resolver/service/graph/impact extensions, new
`overview.py` + source-preview service/route, `AnalysisRun` migration
(resolved-reference counter), tests. Frontend: new `features/overview/` and
`features/source-evidence/`, extended graph (scoped navigation,
breadcrumbs), impact (summary, risk redesign, step paths), types, tests.
Contract + docs updated alongside each phase.


## Phase 1 — Repository Analysis Overview (done)

**Backend.** `GET /api/v1/analyses/{analysis_id}/overview`
(`app/api/v1/overview.py`, service `app/services/analysis/overview.py`,
`OverviewBundle` in `app/api/deps.py`). Computed from stored analysis data
only: repository statistics (files/modules/classes/functions/methods,
dependency edges excluding `CONTAINS`), dependency breakdown by kind
(CALLS/IMPORTS/INHERITS/REFERENCES), resolution statistics from the run's
authoritative resolver counters, top-10 dependency hotspots (in/out/total
degree, deterministic ordering), top modules by cross-module dependency
count, and diagnostics (syntax errors, warnings). 409 `ANALYSIS_NOT_READY`
while incomplete; ownership enforced; empty repositories return zeroes.
Migration `a9c4d1e2b3f5` adds `resolved_reference_count` to `analysis_runs`
(the smallest persisted metric that makes the resolution summary
verifiable; previously only unresolved/ambiguous were persisted).

**Frontend.** `frontend/src/features/overview/` (`overview-service.ts` plus
`analysis-overview`, `repository-stats`, `architecture-summary`,
`dependency-breakdown`, `dependency-hotspots`, `analysis-quality`), page
`src/app/(protected)/projects/[project_id]/overview/page.tsx`. Loading
skeletons, empty/failed states, no sample data; hotspots deep-link into the
graph (`?node=`), the architecture summary links into scoped module graphs.
The workspace's completed-analysis CTA opens the overview first.

**Contract.** `AnalysisOverview`, `OverviewHotspot`, `OverviewModule`
schemas; `resolved_references` added to `DiagnosticsSummary`; TS types in
`frontend/src/types/api.ts`.

**Tests.** `backend/tests/integration/test_overview_api.py` (11: statistics,
breakdown, resolution counters, hotspot ordering, cross-module counts,
diagnostics, empty repository, not-ready, ownership, provider variants).
`frontend/tests/analysis-overview.test.tsx` (5).

## Phase 2 — Progressive Dependency Graph Navigation (done)

**Backend.** Optional `focus_node_id` on `GET /analyses/{id}/graph`
(`services/analysis/graph.py`). The scoped response serves the focus symbol,
its lexical descendants at the requested view level, and direct external
dependency partners as context; truncation prefers scoped nodes. The
response gains a `scope` block (focus id, qualified name, kind, file path).
Without `focus_node_id` the historical full view is unchanged
(backward compatible). Containment stays structural; no duplicated node
IDs; cycles unaffected.

**Frontend.** Default view is now `module` (`graph-filters.tsx`).
`graph-workspace.tsx` maintains a scope trail with breadcrumbs
(Repository → module → class → function), a "Back to …" action, and
`drillIntoSelected()` (module→class, class→function, with a class-probe
fallback to function view for modules without classes). Manual view
changes reset the scope; selection survives scope changes; node/edge
counts and truncation notes preserved. Deep links `?view=`/`?node=` are
supported via `initialView`/`initialSelectedNodeId`.

**Tests.** `backend/tests/integration/test_graph_scope_api.py` (9),
`frontend/tests/graph-scope-navigation.test.tsx` (4), two updated
assertions in `tests/graph-workspace.test.tsx`.

## Phase 3 — Explainable Change Impact Analysis (done)

**Frontend only (backend algorithm untouched).** New
`impact-summary.tsx`: plain-English, direction-aware wording generated from
the returned paths (upstream = callers that may be affected; downstream =
dependencies the target uses — never conflated), direct vs indirect
callers, longest path, reachable totals, truncation/unresolved warnings.
`risk-score-card.tsx` redesigned: score/100 with interpretation tiers,
direct/indirect counts, top contributors ranked by
`weight × normalized value × 100` points, explicit coverage status
(absent coverage is stated, never labelled uncovered), and the full factor
table (raw/normalized/weight, included/excluded, version, caveats) moved
into a collapsible "How is this score calculated?" section.

**Tests.** `frontend/tests/impact-panel.test.tsx` (12, incl. summary and
contributor rendering).

## Phase 4 — Complete Dependency Path Visualization (done)

**Backend.** Impact paths keep their `edges` array (graph highlighting)
and gain `steps`: per-hop `{source_id, source_name, target_id,
target_name, kind, file_path, line, column, expression, confidence,
resolver}` taken from the representative edge's stored evidence
(`services/analysis/impact.py`: `_step_payload`, `_steps_toward_target`
for upstream ordering impacted→target, `_steps_from_target` for
downstream). Evidence is never reconstructed from node names; missing
evidence stays missing.

**Frontend.** `impact-path-details.tsx` rewritten: step-by-step vertical
path (symbol buttons that select in the graph, kind badge, file:line
evidence button, confidence badge, expression), direction-aware. Legacy
responses without `steps` fall back to edge-ID resolution against the
visible graph; unresolvable edges show an honest "not loaded in the
current graph view" note — a raw edge ID is never the only explanation.

**Tests.** Unit additions in `backend/tests/unit/test_impact_internals.py`,
integration `test_impact_steps_api.py` (6), frontend path-step tests in
`tests/impact-panel.test.tsx`.

## Phase 5 — Source Code Evidence Navigation (done)

**Backend.** `GET /api/v1/analyses/{analysis_id}/source`
(`app/api/v1/source.py`, service `app/services/analysis/source.py`,
`SourceBundle`): bounded (max 200 lines) preview from the stored snapshot.
Ownership + completed-state enforced; only catalogued snapshot paths
accepted; absolute paths, `..`, backslashes, and symlink escapes rejected
(realpath containment); snapshot-relative paths only — server paths never
leak. Errors: 404 `SOURCE_FILE_NOT_FOUND`, 400 `VALIDATION_ERROR`.

**Frontend.** `frontend/src/features/source-evidence/`:
`source-service.ts` (`getSourcePreview`, `sourceLoadError`,
`githubSourceUrl` — immutable commit SHA, URL-encoded segments, `#L`
fragments), `source-code-viewer.tsx` (lightweight regex Python
highlighter — no new dependency), `source-evidence-drawer.tsx` (8 context
lines around the evidence line, relationship kind/confidence badges,
"View on GitHub" when provenance exists, explicit ZIP-upload note
otherwise). Opened from node relationship lists, edge evidence, and
impact path steps (`onSelectSource` wired through `node-details-panel`,
`impact-panel`, `impact-path-details`, and the workspace).

**Tests.** `backend/tests/integration/test_source_api.py` (11),
`frontend/tests/source-evidence.test.tsx` (10).

## Phase 6 — Full Frontend Integration (done)

Project destinations are Overview → Dependency Graph → Change Review →
Reports, integrated into the existing Next.js routes. The completed-
analysis block in the workspace links the Overview first; the overview
header deep-links the graph with the current analysis; the graph workspace
header links back to the overview and review pages. Existing GitHub
import, ZIP upload, diff review, coverage, and report flows untouched
(all covered by the suites below).

## Phase 7 — Testing and Validation (done)

New suites: overview (11), scoped graph (9), impact steps (6+3 unit),
source preview (11), and a full end-to-end walkthrough
`backend/tests/integration/test_upgrade1_e2e.py` that zips the real
on-disk `sample-project/` fixture and drives upload → analysis →
overview → module graph → scoped class graph → scoped function graph →
upstream impact with step verification → source evidence at the exact
step line → Markdown report — every value from stored analysis data.
The sample fixture (`sample-project/app/`) exercises cross-module calls,
module-alias calls, a class hierarchy, a nested function, cross-module
inheritance with inherited-method calls, a deliberate import cycle, a
deliberate syntax error, and a dynamic dispatch that stays visible as an
unresolved reference.

**Final validation results (actual runs):**

| Command | Result |
|---|---|
| `backend: .venv/bin/python -m pytest -q` | 268 passed |
| `backend: python -m compileall -q app tests alembic/versions` | clean |
| `frontend: npm test -- --run` | 162 passed (22 files) |
| `frontend: npm run typecheck` | clean |
| `frontend: npm run build` | clean (all routes compiled) |
| `contracts/openapi.yaml` (yaml.safe_load) | valid; 30 paths, 49 schemas |
| `alembic upgrade head` on a fresh DB | clean (incl. `a9c4d1e2b3f5`) |
| `alembic upgrade f7a3b9c1d204 → head` on an existing DB | clean |
| `alembic downgrade -1` → `upgrade head` round-trip | clean |

## Phase 8 — Documentation (done)

README, product.md, scope.md, phases.md, docs/architecture.md, this file,
and `contracts/openapi.yaml` updated for Upgrade 1; stale
"main is scaffold-only" branch notes removed.

## Upgrade 1 — Known issues and limitations

- A bare-name reference that collides with a module name (e.g. a function
  `checkout()` inside `app/checkout.py`) is honestly reported ambiguous by
  the resolver and excluded from the graph; the sample fixture avoids the
  collision by naming the module `app/orders.py`.
- Resolution counters on the overview are occurrence-based (per reference),
  while dependency edges are deduplicated per (source, target, kind) —
  the two are reported separately and never derived from each other.
- The source evidence drawer fetches analysis + snapshot metadata eagerly
  on the graph workspace to resolve GitHub provenance (two small GETs).
- Live manual smoke testing against a real GitHub App remains outstanding
  (pre-existing caveat; mocked-provider integration tests cover the flow).

---

# Post-review fixes — CI, graph granularity, architecture diagram

Follow-up to an external review of `9290198`; all four findings fixed and
verified (see commands below).

## P0 — GitHub Actions CI (fixed)

`.github/workflows/ci.yml` previously had triggers but no `jobs:` section
(every run failed). It now defines three jobs:

- **backend** — `pip install -e ".[dev]"`, `compileall`, fresh-database
  Alembic up/down/up, `pytest -q`.
- **frontend** — `npm ci`, `npm run typecheck`, `npm test`, `npm run build`.
- **contract** — `contracts/openapi.yaml` parsed and sanity-checked
  (`yaml.safe_load`, version/paths/schemas asserted).

The migration step's required settings (`DATABASE_URL`,
`SESSION_SIGNING_SECRET`, `TOKEN_ENCRYPTION_KEY`) are provided as job env;
the exact steps were re-verified in a clean environment locally.

## P1 — Graph granularity mixing (fixed)

`neighbors()` always built responses at `view="function"`, and the
workspace fetched neighbors for any selection — so selecting a module could
merge function-level nodes into the module view. Fixed on both sides:

- `services/analysis/graph.py`: `neighbors()` takes a validated `view`
  parameter. In module/class views the traversal seeds from the selected
  node's view representative plus its lexical descendants (a module seeds
  from all of its symbols), so the served neighborhood collapses back to
  view-level nodes — one view never mixes granularities. `_neighborhood`
  is multi-seed.
- `GET /analyses/{id}/nodes/{node_id}/neighbors` accepts `view`
  (contract + TS updated).
- `graph-workspace.tsx` passes the current view to both the automatic
  1-hop fetch and the manual expansion control.
- Regression guards: `test_neighbors_view_granularity` (backend — a
  module-level query serves module nodes only, with collapsed module→module
  edges) and a workspace test asserting the neighbor request carries
  `view=module`.

## P1 — Architecture summary is now a real dependency diagram

The overview backend now computes `module_edges`: aggregated cross-module
dependency relationships (module pairs with per-kind breakdowns, internal
relationships excluded, bounded to the top 50 pairs, deterministic order).
Contract: `OverviewModuleEdge` schema + `module_edges` on `AnalysisOverview`
(50 schemas total). The frontend `architecture-summary.tsx` renders a
deterministic, cycle-safe layered SVG diagram — every arrow shows which
module depends on which other module with the aggregated count (hover for
the kind breakdown), and every module box deep-links into the module-level
graph. An accessible edge list mirrors the diagram for screen readers.
Backend test: `test_overview_module_edges`; frontend: diagram navigation
test in `tests/analysis-overview.test.tsx`.

## P2 — Backend/contract default view aligned to module

`GET /analyses/{id}/graph` and the neighbors endpoint default to
`view=module` (matching the module-first frontend); the OpenAPI contract
documents the same default. Tests that depended on the function default now
request it explicitly, and `test_graph_defaults_to_module_view` pins the
new default.

## P2 — Migration metadata

`a9c4d1e2b3f5` carried a future-dated `Create Date` header (2026-12-04 vs
the actual 2026-11-28); corrected in the migration file (identifier and
chain unchanged — no database impact).

## Validation (actual runs)

| Command | Result |
|---|---|
| `backend: .venv/bin/python -m pytest -q` | 271 passed |
| `backend: python -m compileall -q app tests alembic/versions` | clean |
| `backend: alembic up/down/up on a fresh DB (clean env)` | clean |
| `frontend: npm test -- --run` | 163 passed (22 files) |
| `frontend: npm run typecheck` | clean |
| `frontend: npm run build` | clean |
| `contracts/openapi.yaml` | valid; 30 paths, 50 schemas |

Outstanding (unchanged): the real-GitHub-App manual smoke test still
requires live app credentials; the mocked-provider integration suites
cover the flow until then.

## UI Revamp — Complete frontend redesign (on `main`, uncommitted)

Full UI/UX revamp per `uidesign.md`: a unified authenticated application
shell and consistent, restrained developer-tool visual language
(light neutral palette, indigo accent, subtle borders over shadows).
Backend, API contracts and all analysis semantics untouched.

### Application shell (new `frontend/src/components/layout/`)

- `app-shell.tsx` — the single authenticated layout: sidebar + topbar +
  page container. Every route under `(protected)/` renders through it.
- `app-sidebar.tsx` — 256px fixed sidebar (collapsible to 64px icon-only
  with CSS tooltips, state persisted in `localStorage`); Workspace nav
  (Dashboard, Projects), recent projects loaded from the real projects
  API (first page, 5 items, linking to project overviews), Settings and
  user menu at the bottom. Below `lg` it becomes a slide-out drawer
  (overlay, Escape-to-close, body scroll lock).
- `app-topbar.tsx` — sticky 56px bar: mobile menu trigger, breadcrumbs,
  backend-unreachable indicator.
- `breadcrumb-nav.tsx` — route-derived breadcrumbs (UUID segments
  skipped); `page-container.tsx` (max-w-1440 content container; `full`
  variant for the graph page); `page-header.tsx` (PageHeader +
  SectionHeader); `app-navigation.tsx` (SidebarLink with active
  highlighting); `user-menu.tsx`; `flowlens-mark.tsx` (brand mark);
  `project-navigation.tsx` — shared project identity header (name,
  provider badge, analysis state badge, repo/ref line) plus
  Overview | Workspace | Dependency graph | Change review tabs,
  preserving the `?analysis=` query parameter across tabs.
- Deleted the old `components/layout/app-header.tsx`.

### Routes redesigned

- `/dashboard` — "Your workspace" header, real pagination-derived counts,
  redesigned project cards (provider, ref, snapshot date, analysis state,
  commit SHA; opens the overview when an analysis completed, otherwise
  the workspace).
- `/projects/[id]/workspace` — three clear areas: repository/snapshot
  identity with compact snapshot selector, prominent analysis lifecycle
  action with real polled states (no fabricated progress), symbol
  browser as a secondary section.
- `/projects/[id]/overview` — analytics dashboard: context row with
  analysis status and actions, compact statistics grid, the module
  dependency diagram as a focal point (2/3 width on xl), hotspots as a
  table with "inspect in graph" links, analysis health in a subdued
  expandable section.
- `/projects/[id]/graph` — compact toolbar (view level, search dropdown,
  filters disclosure with active-count badge, canvas/table toggle),
  breadcrumb scope trail, full-width 600px canvas with floating zoom
  controls, 340px collapsible side panel with Details | Impact tabs,
  compact expandable legend in a status bar; on narrow screens the side
  panel becomes a slide-in drawer. All Cytoscape.js logic (scope drill,
  expansion merge, impact highlighting, source evidence) preserved.
- `/projects/[id]/review` — unified review workspace with tabs:
  Diff analysis | Test coverage | Impact report (all panels stay mounted
  so the diff→report flow state is preserved). New `ui/tabs.tsx`
  (keyboard arrow-key support) replaces the previous three stacked cards.
- `/projects/new`, `/settings`, `/projects/[id]` (project settings) —
  same page container/header system.

### Fixes found during visual validation

- `sr-only` (absolutely positioned) table captions/headers inside
  `overflow-x-auto` wrappers escaped their scroll container when no
  positioned ancestor existed, widening the page on mobile
  (the hotspots table pushed `/overview` to 703px on a 390px viewport).
  Fixed by making every such wrapper a containing block (`relative`).
- Responsive-only `grid gap-* lg:grid-cols-*` containers without a base
  `grid-cols-1` sized implicit tracks to content width; fixed in the
  overview, graph list view, and project settings pages.

### Known limitations

- Sidebar "recent projects" shows the first page of projects from the
  list API (no last-accessed metadata exists in the API); ordering is
  the API's default (newest first).
- No tablet-specific breakpoints beyond Tailwind defaults (`lg` switch
  point for the sidebar, `xl` for graph side panel and overview columns).
- Visual inspection was automated: headless Chrome (Playwright) visited
  all nine authenticated routes at 1440x900 and 390x844 against a real
  seeded backend, recording computed layout metrics (horizontal
  overflow, sidebar width, topbar height, canvas height, tab
  availability) and full-page screenshots to `/tmp/flowlens-screenshots`.
  All metrics passed; screenshots were captured for human review rather
  than manually inspected pixel-by-pixel.

### Validation (actual runs)

| Command | Result |
|---|---|
| `frontend: npm test -- --run` | 172 passed (24 files) |
| `frontend: npm run typecheck` | clean |
| `frontend: npm run lint` | clean |
| `frontend: npm run build` | clean |
| Playwright layout probe (9 routes x 2 viewports) | 0 horizontal overflow everywhere; sidebar 256px desktop / drawer on mobile; topbar 56px; graph canvas 600px; Details/Impact tabs present; legend collapsed by default |

Frontend tests updated where UI structure changed (all `next/navigation`
mocks, graph display-mode queries, review tab queries, new
`app-shell.test.tsx` and `project-navigation.test.tsx`); no tests deleted.

---

# Ask FlowLens — repository RAG assistant (on `main`)

Built end to end per `rag-implementation.md` (all 23 sections): a
repository-grounded chat assistant with Mistral chat + Codestral Embed
embeddings, Qdrant vector storage, AST-aware chunking, hybrid retrieval
(semantic + keyword, RRF fusion, dependency-graph expansion), a bounded
read-only 7-tool agent, SSE streaming API, and a Next.js chat UI whose
citations open the existing source-evidence drawer.

## Backend

- **AI providers** (`app/services/ai/`): `ChatProvider`/`EmbeddingProvider`
  protocols + a thin Mistral client over `httpx` with bounded retries
  (429/5xx/network/timeout only, exponential backoff); 401/403 map to 503
  `AI_PROVIDER_NOT_CONFIGURED`. Models: `mistral-small-latest`,
  `codestral-embed` (configurable).
- **Vector store** (`app/services/rag/vector_store/`): `VectorStore`
  protocol + Qdrant implementation. Vectors carry metadata only; chunk
  text is hydrated from relational `repository_chunks` rows, so the
  collection is fully rebuildable. Point IDs are deterministic
  `uuid5(NAMESPACE_URL, chunk_id)`. `check_compatibility=False` so a down
  Qdrant never breaks app startup.
- **Indexing** (`app/services/rag/indexing_pipeline.py`,
  `indexing_service.py`): background thread, persisted
  `queued → running → ready/failed` state machine with a unique
  `analysis_id`, idempotent start, retry (`?force=true`), restart
  recovery (interrupted rows → `failed` via FastAPI lifespan), wall-clock
  budget, partial-failure accounting. Traversal-safe snapshot reader with
  an extension allowlist and secret-pattern exclusion. AST-aware
  chunking: module headers, symbols, large-symbol fragments (8-line
  overlap), markdown/rst/toml/ini/yaml sections, deterministic windows;
  deterministic 40-hex chunk IDs. Auto-triggered by analysis completion
  via `AnalysisService(on_completed=...)` when `MISTRAL_API_KEY` is set.
- **Retrieval**: semantic (Qdrant, analysis-scoped filter) + keyword
  (relational LIKE) fused with RRF (k=60); graph expansion over stored
  `DependencyEdge` rows from the top semantic seeds; context deduped and
  truncated to `RAG_MAX_CONTEXT_CHARS`.
- **Agent** (`app/services/rag/agent.py`, `tools/`): generator-based
  streaming loop, bounded by `RAG_MAX_TOOL_CALLS` (+4 rounds), repeated
  identical tool calls short-circuited, strict Pydantic tool-arg
  validation, per-tool timeouts. Tools: `search_code`, `get_symbol`,
  `get_source`, `get_callers`, `get_dependencies`, `get_impact`,
  `get_file_outline` — all read-only and reusing existing services
  (symbols, source preview, graph, impact). Citations deduped, capped 12.
  Prompt-injection safeguards: repository content is UNTRUSTED in the
  system prompt; repo text can never enter the system role.
- **API** (`app/api/v1/assistant.py`): index status/start/retry, chat
  CRUD, `POST .../chats/{chat_id}/messages` SSE stream
  (`status/tool_start/tool_result/token/citations/done/error`).
  Ownership + project/analysis scope validated on every request.
- **Schema**: `repository_indexes`, `repository_chunks`,
  `assistant_chats`, `assistant_messages` (migration `d4b2a7c8e9f1`,
  upgrade/downgrade/upgrade verified on SQLite). SQLite retained; connect
  timeout raised to 30 s for the background writer.
- **Contract**: `contracts/openapi.yaml` — assistant tag, 8 paths, 5 new
  schemas (35 paths, 55 schemas total; YAML validated).
- **Infra**: `qdrant-client>=1.12` added; docker-compose `qdrant` service
  (v1.13.2, healthcheck, `qdrant_data` volume) with backend
  `QDRANT_URL=http://qdrant:6333`; `backend/.env.example` Mistral/Qdrant/RAG
  blocks.

## Frontend

- Page `/projects/[project_id]/ask` ("Ask FlowLens" tab in the shared
  project navigation, `?analysis=` context preserved); `features/ask/`:
  ask-service (typed API wrappers + fetch-based SSE parser with
  chunk-boundary-safe frame consumption), `use-assistant-index` hook
  (bounded 2 s polling while queued/running), and components:
  ask-workspace (orchestrator), indexing-status-card (persisted counters
  only, never fabricated progress), chat-sidebar, chat-message
  (react-markdown, new dependency), chat-composer, citation-card,
  tool-activity (labels only), suggested-questions. Citations open the
  shared `SourceEvidenceDrawer`.

## Tests (all passing)

| Command | Result |
|---|---|
| `backend: .venv/bin/python -m pytest tests/ -q` | **311 passed** (was 271; +40 new: chunking 11, Mistral client 9, agent 11, assistant API integration 9) |
| `frontend: npx vitest run` | **185 passed** (was 172; +13 `tests/ask-flowlens.test.tsx`) |
| `frontend: npm run typecheck` | clean |
| `frontend: npm run lint` | clean |
| `frontend: npm run build` | clean (`/ask` route 44.6 kB) |
| `backend: alembic upgrade/downgrade/upgrade` (SQLite) | clean for `d4b2a7c8e9f1` |

Integration coverage includes: auto-index after analysis, no-key
dormancy, full index → chat → SSE → citations → persist → delete flow,
`INDEX_NOT_READY` 409, cross-user isolation, force retry, restart
recovery, snapshot isolation (two analyses of one project never mix).

## Known issues and limitations (honest disclosure)

- **Live verification update (post-commit):** with a real Mistral API key
  configured, a live smoke test through the app's own provider/store
  classes confirmed: a real `mistral-small-latest` chat completion,
  real `codestral-embed` embeddings (1536 dimensions), and a full Qdrant
  roundtrip (collection creation, upsert, analysis-scoped semantic search
  with correct ordering, cleanup) against the local docker-compose Qdrant
  (v1.13.2). The full §20 end-to-end scenario through the UI (index a
  real analysis, ask a question, follow citations) was still exercised
  only against fakes in the automated suites.
- **Automated tests use fakes throughout** (scripted chat rounds,
  `httpx.MockTransport`, deterministic fake embeddings, in-memory Qdrant
  client) — the suite makes no live API calls and stays hermetic.
- **Qdrant persistence across a container restart** has not been
  exercised (the named volume is configured and the live smoke test ran
  against the running container, but it was never restarted mid-test).
- The spec §20 acceptance scenario has now been executed live against a
  real analysis (GitHub-imported project, 5 files): manual index start →
  6 chunks embedded with codestral-embed (1536-dim) → a streamed,
  cited conversation through the SSE endpoint with the real Mistral API.
  The initial live pass exposed and fixed three provider-side defects
  (unmigrated dev DB, agent passing tool dicts to a dataclass-typed
  client, `with httpx.Response` in the stream iterator) — all covered by
  regression tests now; commit `644f6ae`.
- Qdrant cleanup for deleted analyses exists as a service method
  (`delete_for_analysis`), but FlowLens has no analysis-deletion
  endpoint today, so no route calls it; orphaned vectors are impossible
  until deletion exists.
- Indexing runs in an in-process background thread (consistent with the
  synchronous MVP analysis runner); a queue/worker can replace it later
  without contract changes.

---

# Ask FlowLens — Mistral provider rebuilt on LangChain (on `main`)

The hand-rolled httpx Mistral client was replaced with LangChain's Mistral
integration per the user's request (the linked doc was the JS
`@langchain/mistralai` integration; FlowLens' provider must live in the
Python backend so the API key never reaches the browser, so the equivalent
Python package `langchain-mistralai` is used — same LangChain Mistral
integration surface).

## What changed

- `app/services/ai/langchain_client.py` (new): `LangChainMistralClient`
  implements the existing `ChatProvider`/`EmbeddingProvider` protocols on
  top of `ChatMistralAI` (chat, OpenAI-format tool binding, SSE streaming,
  built-in bounded retries, temperature 0 for deterministic grounded
  answers) and `MistralAIEmbeddings`. FlowLens' provider-neutral
  `ChatMessage`/`ToolDefinition`/`ChatResult` shapes are unchanged, so the
  agent, retrieval, indexing, API, and SSE contract are untouched.
  Provider exceptions (LangChain `MistralAI*Error`, `httpx` status/
  transport errors) are translated to the shared `Provider*` taxonomy;
  unknown exceptions propagate (bugs stay visible). LangChain models are
  built lazily: `MistralAIEmbeddings` rejects a keyless construction, and
  keyless app startup must stay dormant, not crash.
- `app/services/ai/mistral_client.py` removed (httpx implementation
  superseded), together with its 10 unit tests; `base.py` protocols gained
  the `configured` property; `ChatService`/`EmbeddingService` now type
  against the protocols.
- `main.py` wires `LangChainMistralClient` by default; test injection
  (`mistral_client=` fakes) unchanged.
- `langchain-mistralai>=0.2.9` added to backend dependencies (installed:
  1.2.0; pulls `langchain-core`).

## Tests (all passing)

- New `tests/unit/test_langchain_client.py` (13) + `tests/unit/fake_langchain.py`:
  message conversion (system/user/assistant-with-tool-calls/tool),
  OpenAI-format tool payloads, result/usage mapping, streamed token
  deltas, fragmented tool-call argument assembly, empty-stream error,
  auth/5xx/unknown exception mapping, embeddings delegation + error
  mapping, lazy keyless dormancy, and a construction test pinning the
  LangChain field names against upstream API drift.
- `backend: pytest tests/ -q` — **316 passed** (313 − 10 removed httpx
  tests + 13 new). Frontend untouched.

## Live verification (real API key, real Qdrant)

Through `LangChainMistralClient` with the configured models
(`deepseek-v4-1-flash-1017` chat, `codestral-embed` embeddings):

- chat completion, tool binding (model returned two `search_code` calls
  with valid JSON args), streaming, and 1536-dim embeddings — all OK;
- full backend SSE flow: agent answered a question with 3 bounded
  `search_code` tool rounds and a cited, grounded answer.

## Notes / limitations

- `MistralAIEmbeddings` downloads a tokenizer from the HuggingFace Hub on
  first use (unauthenticated request, then cached); offline first-use
  embedding would fail. Recorded in `docs/architecture.md`.
- Embedding dimension is unchanged (1536), so existing indexes remain
  compatible — no re-indexing needed.
