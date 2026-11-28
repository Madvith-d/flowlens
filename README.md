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

FlowLens never executes analyzed source code.

## Repository layout

- `backend/` — FastAPI backend
- `frontend/` — Next.js frontend
- `contracts/openapi.yaml` — shared API contract (authoritative copy; changes coordinated)
- `docs/` — architecture and GitHub App setup documentation
- `sample-project/` — representative Python fixture project for exercising the analysis workflow (ZIP it and upload it through the workspace)

## Development setup

### Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env  # fill in values
uvicorn app.main:app --reload
```

Health check: `GET http://localhost:8000/api/v1/health`

Run tests:

```bash
pytest
```

### Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Frontend runs at `http://localhost:3000`.

### Docker Compose (optional baseline)

```bash
docker compose up
```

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
