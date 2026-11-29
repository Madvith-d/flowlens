# FlowLens

Code dependency & change impact visualizer for Python projects. Sign in with
GitHub, import a repository (via the FlowLens GitHub App) or upload a ZIP,
analyze it statically, and understand the result through an explainable
workflow:

- **Analysis Overview** — repository statistics, dependency breakdown,
  resolution quality, and the most connected symbols, right after an
  analysis completes.
- **Progressive dependency graph** — module-first navigation with
  breadcrumbs; drill into a module, then a class, down to individual
  functions without drowning in the full function graph.
- **Explainable impact analysis** — plain-English summaries of who is
  affected (upstream callers vs downstream dependencies), an explainable
  risk score with its top contributing factors, and complete step-by-step
  impact paths that stay readable even when the graph is not loaded.
- **Source evidence** — jump from any relationship or impact path step to
  the exact snapshot line that established it, with a "View on GitHub" link
  pinned to the analyzed commit.
- **Reports** — export the impact analysis as a deterministic Markdown
  report; attach diffs and Coverage.py artifacts for change review.
- **Ask FlowLens** — a repository-grounded chat assistant (RAG): after an
  analysis completes, the snapshot is indexed (AST-aware chunking +
  Mistral Codestral Embed embeddings in Qdrant), and natural-language
  questions are answered with hybrid retrieval (semantic + keyword +
  dependency graph) through a bounded read-only tool-calling agent,
  powered by LangChain's Mistral integration (ChatMistralAI +
  MistralAIEmbeddings). Answers stream token-by-token with citations
  that open the source evidence viewer. Requires `MISTRAL_API_KEY` and a
  Qdrant instance — see `docs/architecture.md` ("Ask FlowLens") for
  setup and operating notes.

FlowLens never executes analyzed source code.

## Repository layout

- `backend/` — FastAPI backend
- `frontend/` — Next.js frontend
- `contracts/openapi.yaml` — shared API contract (authoritative copy; changes coordinated)
- `docs/` — architecture and GitHub App setup documentation
- `sample-project/` — representative Python fixture project for exercising the analysis workflow (ZIP it and upload it through the workspace)

## Running the project

### Prerequisites

- Python 3.12+ (backend) and Node.js 20+ (frontend)
- Docker (only for Qdrant, or for the full docker-compose stack)
- A GitHub App (for sign-in and repository import — see
  `docs/github-app-setup.md`); with a development GitHub App configured,
  importing via the FlowLens App or uploading a ZIP both work
- A Mistral API key (only for the Ask FlowLens assistant; everything else
  works without it)

### 1. Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env        # then fill in the values (secrets stay server-side)
alembic upgrade head        # apply schema migrations to the configured database
uvicorn app.main:app --reload
```

The API serves at `http://localhost:8000`. Verify it is up:

```bash
curl http://localhost:8000/api/v1/health   # {"status":"ok"}
```

Notes:

- The SQLite database (`flowlens.db`) and the snapshot/report storage
  (`./storage`) are created under `backend/` on first run.
- Run `alembic upgrade head` after pulling new commits that add
  migrations.
- Sign-in uses GitHub OAuth, which requires GitHub App credentials in
  `backend/.env` — see `docs/github-app-setup.md` to configure a
  development GitHub App.

### 2. Qdrant (only for Ask FlowLens)

```bash
docker compose up qdrant    # qdrant/qdrant v1.13.2 on http://localhost:6333
```

Data persists in the `qdrant_data` named volume. Any other Qdrant
instance works too — point `QDRANT_URL` at it in `backend/.env`.

### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

The app runs at `http://localhost:3000`.

### 4. First walkthrough

1. Open `http://localhost:3000` and sign in with GitHub.
2. Import a repository through the FlowLens GitHub App, or upload a ZIP
   (`sample-project/` is a ready-made fixture — ZIP it and upload it from
   the project workspace).
3. Start an analysis from the workspace and wait for it to complete.
4. Explore: Overview (statistics + module dependency diagram), Dependency
   graph (module → class → function drill-down), Change review (diff,
   coverage, impact reports), and Ask FlowLens (see below).

### Ask FlowLens (assistant) setup

The assistant needs a Mistral API key in `backend/.env` and the Qdrant
instance from step 2 running:

```env
MISTRAL_API_KEY=your_mistral_api_key
MISTRAL_CHAT_MODEL=mistral-small-latest
MISTRAL_EMBEDDING_MODEL=codestral-embed
QDRANT_URL=http://localhost:6333
```

Indexing starts automatically after each analysis completes; it can also
be started, retried, or forced from the "Ask FlowLens" project tab.
Answers stream with citations that open the source evidence viewer.
Without a key the feature stays dormant and the rest of FlowLens is
unaffected. Operating notes (reindexing, model changes, rebuilding the
vector index): `docs/architecture.md`, "Ask FlowLens".

### Tests

```bash
# Backend (hermetic: never reads your backend/.env)
cd backend && source .venv/bin/activate && pytest

# Frontend
cd frontend && npm test
```

### Full stack via Docker Compose (optional)

```bash
docker compose up
```

Brings up the backend, frontend, and Qdrant together (backend settings
come from the environment in `docker-compose.yml`; `QDRANT_URL` is
overridden to `http://qdrant:6333` inside the compose network).

## Documentation

- `product.md` — product requirements and behavior
- `scope.md` — MVP boundary and acceptance criteria
- `phases.md` — implementation phases and branch workflow
- `agent-madvith.md` / `agent-sameeksha.md` — contributor instructions
- `docs/architecture.md` — architecture overview
- `docs/github-app-setup.md` — GitHub App configuration guide

## Branching

All development lands directly on `main` (the historical per-contributor
feature branches were merged and retired after the MVP phases).
