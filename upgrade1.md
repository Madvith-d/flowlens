# FlowLens — Upgrade 1: Explainable Analysis

## Full-Stack Implementation Agent Instructions

## 1. Your Role

Act as a senior full-stack software engineer responsible for implementing the complete Explainable Analysis upgrade in the existing FlowLens repository.

Repository: https://github.com/Madvith-d/flowlens

You are responsible for the entire implementation, including:

- Backend architecture and API development.
- Python static analysis and graph-processing enhancements.
- Frontend architecture and UI implementation.
- API contract updates.
- Testing and integration.
- Documentation updates.

**Important: You are the sole implementation agent for this upgrade. Do not divide work between contributors or wait for another developer. Complete the backend and frontend integration yourself.**

## 2. Git Workflow — Strict Rules

Work directly on the existing `main` branch.

- Verify the currently checked-out branch before modifying anything.
- Do not create feature branches.
- Do not create worktrees.
- Do not create separate branches for frontend and backend.
- Do not create pull requests.
- Do not cherry-pick or merge feature branches.
- Do not overwrite existing work or reset the repository.
- Keep all implementation changes on `main`.
- Do not push to the remote unless explicitly instructed.

If the current branch is not `main`, stop before making changes and report the current branch. Do not switch branches automatically.

Make coherent, incremental changes and verify each implementation stage before proceeding.

## 3. Understand the Existing Repository First

Before implementing anything, inspect the complete repository.

Important existing directories:

```text
backend/
  app/
    api/
    core/
    db/
    models/
    repositories/
    schemas/
    services/
      analysis/
        parser.py
        resolver.py
        graph.py
        impact.py
        risk.py
        diffmap.py
        coverage.py
        reports.py
      ingestion/
      github/
      auth/
  tests/

frontend/
  src/
    app/
    components/
    features/
      analysis/
      graph/
      impact/
      projects/
      reports/
      diff/
      github/
    lib/
    types/
  tests/

contracts/
  openapi.yaml

docs/
```

Important existing frontend components:

```text
frontend/src/features/graph/components/
  graph-workspace.tsx
  graph-canvas.tsx
  graph-filters.tsx
  graph-legend.tsx
  graph-list-view.tsx
  graph-search.tsx
  node-details-panel.tsx

frontend/src/features/impact/components/
  impact-panel.tsx
  impact-results.tsx
  impact-path-details.tsx
  risk-score-card.tsx
```

Important existing backend components:

```text
backend/app/services/analysis/
  parser.py
  resolver.py
  graph.py
  impact.py
  risk.py
  reports.py
```

These are existing implementation areas, not files to replace wholesale.

Read their implementations and identify the existing methods, repositories, schemas and API routes before extending them.

### Existing functionality that must be preserved

FlowLens already supports:

- GitHub authentication.
- GitHub App repository installation and import.
- ZIP ingestion.
- Python AST parsing.
- Cross-file dependency resolution.
- Module, class and function graph views.
- NetworkX graph processing.
- BFS-based impact analysis.
- Upstream/downstream traversal.
- Explainable heuristic risk scoring.
- Unified diff analysis.
- Coverage.py integration.
- Markdown report generation.

Do not unnecessarily rebuild these capabilities.

The goal is to improve the usability and interpretability of existing analysis results.

Some repository documentation and implementation-status notes may contain outdated branch descriptions. Verify the actual code and Git history instead of treating old status text as authoritative.

## 4. Upgrade Objectives

Implement five major improvements:

1. Repository Analysis Overview.
2. Progressive Dependency Graph Navigation.
3. Explainable Change Impact Analysis.
4. Complete Dependency Path Visualization.
5. Source Code Evidence Navigation.

All five must work together as one cohesive user experience.

---

# PHASE 0 — Repository Reconnaissance and Baseline

## Objectives

Understand the existing implementation and establish a reliable baseline.

### Tasks

1. Verify that the current branch is `main`.
2. Inspect the working tree and existing uncommitted changes.
3. Inspect the API contract and existing frontend TypeScript models.
4. Inspect backend database models and repositories.
5. Inspect the analysis pipeline and graph construction.
6. Inspect existing UI routes and navigation.
7. Identify available backend and frontend tests.
8. Run the existing test, build and type-check commands.
9. Record existing failures before making changes.

Do not spend time rewriting working infrastructure.

### Deliverables

- A short architecture assessment.
- A list of files that need modification.
- Baseline test results.
- An updated `IMPLEMENTATION_STATUS.md` plan.

### Exit criteria

The project can be built and tested using its existing documented setup, or pre-existing failures are clearly recorded.

---

# PHASE 1 — Repository Analysis Overview

## Problem

Currently, after a repository finishes analysis, users must explore the dependency graph and various panels to understand the repository.

This creates unnecessary onboarding overhead.

Introduce a dedicated Analysis Overview page that presents the most important findings immediately after analysis.

## 1.1 Backend: Overview API

Create:

```http
GET /api/v1/analyses/{analysis_id}/overview
```

The endpoint must return a structured summary generated from actual stored analysis data.

Suggested response:

```json
{
  "analysis_id": "analysis-id",
  "project": {
    "name": "example-project",
    "provider": "github",
    "repository": "owner/repository",
    "commit_sha": "commit-sha"
  },
  "summary": {
    "files": 42,
    "modules": 18,
    "classes": 26,
    "functions": 75,
    "methods": 39,
    "dependencies": 164
  },
  "dependency_breakdown": {
    "CALLS": 96,
    "IMPORTS": 42,
    "INHERITS": 8,
    "REFERENCES": 18
  },
  "resolution": {
    "resolved": 140,
    "unresolved": 15,
    "ambiguous": 9
  },
  "hotspots": [],
  "top_modules": [],
  "diagnostics": {
    "syntax_errors": 0,
    "warnings": 4
  }
}
```

The values above illustrate the desired response structure only. Never hardcode sample results.

### Required calculations

**Repository statistics**

Calculate:

- Number of analyzed Python files.
- Number of modules.
- Number of classes.
- Number of functions.
- Number of methods.
- Number of unique dependency edges.

Do not count structural `CONTAINS` edges as dependency relationships.

**Dependency breakdown**

Count relationships by type:

- CALLS
- IMPORTS
- INHERITS
- REFERENCES

**Resolution statistics**

Calculate resolved, unresolved and ambiguous reference counts using authoritative parser/resolver records and analysis diagnostics.

Do not derive a resolved-reference count from unrelated edge counts.

If the current persistence model does not preserve the exact total number of extracted references, introduce the smallest appropriate persisted metric or expose clearly named counts that can actually be verified.

**Dependency hotspots**

Return the top 10 symbols based on dependency connectivity.

For each hotspot include:

```json
{
  "node_id": "symbol-id",
  "qualified_name": "services.auth.authenticate",
  "file_path": "services/auth.py",
  "kind": "function",
  "in_degree": 12,
  "out_degree": 4,
  "total_degree": 16
}
```

Include a clear explanation that highly connected symbols are potential change-impact hotspots, not necessarily defective code.

**Top modules**

Identify modules with significant cross-module dependency relationships.

Calculate their connections from actual graph data. Exclude internal relationships from cross-module counts.

**Diagnostics**

Include syntax errors and other available analysis warnings.

### Engineering requirements

- Reuse existing repositories and graph services.
- Avoid unnecessary database migrations.
- Enforce user ownership.
- Return `ANALYSIS_NOT_READY` when the analysis is incomplete.
- Handle empty repositories and partial analyses.
- Keep results deterministic.
- Bound the number of hotspots and returned summaries.

Add the endpoint to `contracts/openapi.yaml`.

## 1.2 Frontend: Analysis Overview

Create:

```text
frontend/src/features/overview/

  components/
    analysis-overview.tsx
    repository-stats.tsx
    architecture-summary.tsx
    dependency-hotspots.tsx
    analysis-quality.tsx
    dependency-breakdown.tsx

  overview-service.ts
```

### Design requirements

The overview should be the default landing page when a repository analysis completes.

Use the existing project design system, UI components, typography and spacing conventions.

Do not introduce an unrelated visual design system.

### Section A: Repository header

Display:

- Repository name.
- GitHub owner/repository where applicable.
- Source provider.
- Analyzed branch or commit SHA.
- Analysis completion status.
- Last analysis timestamp.

For ZIP imports, display the uploaded project name and snapshot metadata instead.

### Section B: Repository statistics

Use clear statistic cards for:

- Python files.
- Modules.
- Classes.
- Functions.
- Methods.
- Dependencies.

Cards should be compact and visually consistent.

### Section C: Architecture Summary

Provide a simplified overview of the repository architecture using actual module-level relationships.

Use a compact visualization or diagram.

The purpose is to show which modules depend on which other modules, not to display every function.

Allow a user to select a module and navigate to its graph details.

### Section D: Dependency Breakdown

Visualize dependency types using a small chart or distribution component.

Show:

- Function calls.
- Imports.
- Inheritance.
- References.

Display actual counts and explain what each relationship means.

### Section E: Dependency Hotspots

Display the top 5–10 most connected symbols.

Each entry should show:

- Symbol name.
- File path.
- Incoming dependencies.
- Outgoing dependencies.
- A navigation action.

Selecting a hotspot should open the dependency graph with that symbol selected.

### Section F: Analysis Quality

Display:

- Resolved references.
- Unresolved references.
- Ambiguous references.
- Syntax errors.
- Analysis warnings.

Clearly explain that unresolved and ambiguous relationships mean FlowLens could not establish a reliable dependency edge.

### UX requirements

- Provide loading skeletons.
- Handle empty and failed analysis states.
- Make cards navigable where appropriate.
- Do not present sample data.
- Do not hide analysis warnings.
- Use actual API values.

### Exit criteria

A user can open an analyzed project and understand its overall composition and major dependency hotspots without opening the detailed graph.

---

# PHASE 2 — Progressive Dependency Graph Navigation

## Problem

The current graph defaults to function-level visualization, which can display too many nodes at once.

This makes it difficult to understand the architecture of an unfamiliar codebase.

The initial graph experience must be module-first.

## 2.1 Change the default graph view

In:

```text
frontend/src/features/graph/components/graph-filters.tsx
```

Change the default view from:

```ts
view: "function";
```

to:

```ts
view: "module";
```

However, changing the default alone is insufficient.

Implement actual scoped navigation through the repository hierarchy.

## 2.2 Three levels of exploration

### Level 1: Module view

Display:

- Python modules/files.
- Cross-module dependency relationships.
- Module names.
- Dependency counts.

Do not display every function at this level.

Users should be able to understand the broad structure of the repository.

### Level 2: Class view

When a user selects a module, allow them to drill into it.

Display:

- Classes within that module.
- Module-level functions.
- Relationships among the displayed symbols.
- Relevant external dependencies where useful.

Keep the selected module visible as the current context.

### Level 3: Function view

When a user selects a class, display:

- Methods.
- Nested functions where supported.
- Calls between these symbols.
- Relevant relationships to other symbols.

For modules containing functions but no classes, allow users to enter function view directly.

## 2.3 Navigation and breadcrumbs

Implement navigation similar to:

```text
Repository
   └── backend/
         └── services/
               └── auth.py
                     └── AuthService
                           └── authenticate_user()
```

Users must be able to move back to previous levels without losing the repository context.

Use breadcrumbs and an appropriate back action.

Selecting a node at a lower level should never unexpectedly reset the whole graph.

## 2.4 Backend changes

Inspect:

```text
backend/app/services/analysis/graph.py
```

The existing graph API supports:

- module view
- class view
- function view

It also has node representation and neighborhood expansion logic.

Extend this architecture to support scoped graph navigation.

A suggested API extension is an optional scope parameter:

```http
GET /api/v1/analyses/{analysis_id}/graph
    ?view=class
    &focus_node_id={module_id}
```

For example:

- `view=module` with no focus ID: complete module overview.
- `view=class` with a module focus ID: contents and relationships within that module.
- `view=function` with a class focus ID: methods and function-level relationships within the class.

This is a suggested interface. Inspect the current graph-building architecture and implement the smallest maintainable extension that achieves the behavior.

The existing graph API must remain backward-compatible when no focus ID is supplied.

Make sure:

- Containment and dependency relationships remain separate.
- Nodes are not duplicated.
- Graph limits are respected.
- Relationships outside the focused scope are handled explicitly.
- Cyclic dependencies continue to work.
- Truncation is reported accurately.

Update the OpenAPI contract and TypeScript types.

## 2.5 Frontend changes

Extend the existing:

```text
frontend/src/features/graph/components/

  graph-workspace.tsx
  graph-canvas.tsx
  graph-filters.tsx
  graph-legend.tsx
  graph-list-view.tsx
```

Requirements:

- Default to module view.
- Maintain a selected scope.
- Add breadcrumbs.
- Support module-to-class-to-function navigation.
- Preserve selected-node state where appropriate.
- Provide back navigation.
- Show the number of displayed nodes and edges.
- Preserve filtering and graph truncation behavior.

Use the existing Cytoscape.js renderer.

Do not replace it with React Flow.

### Exit criteria

A user can explore a repository from module level down to an individual function without being overwhelmed by the full function graph.

---

# PHASE 3 — Explainable Change Impact Analysis

## Problem

The existing impact engine produces technically useful results, but users must interpret the traversal data themselves.

The interface must translate graph results into understandable explanations.

## 3.1 Impact summary

Inspect:

```text
frontend/src/features/impact/components/impact-panel.tsx
frontend/src/features/impact/components/impact-results.tsx
frontend/src/features/impact/components/impact-path-details.tsx
```

After impact analysis completes, show an explanation before the detailed result table.

The summary should contain:

- Selected target symbols.
- Traversal direction.
- Directly connected callers.
- Indirect callers.
- Downstream dependencies.
- Total reachable symbols.
- Maximum traversal depth.
- Truncation or unresolved-reference warnings.

### Example

If the selected symbol is:

```text
services.payment.calculate_total()
```

And the backend returns these paths:

```text
checkout()
    → calculate_total()

submit_order()
    → checkout()
    → calculate_total()
```

Display:

**Change impact summary**

Two upstream symbols may be affected by a change to `calculate_total()`.

- Direct caller: `checkout()`
- Indirect caller: `submit_order()`
- Longest displayed path: 2 hops.

Show the exact file paths and line numbers when available.

This explanation must be generated from the returned graph paths, not hardcoded examples.

### Important semantic distinction

Keep upstream and downstream meanings accurate:

- Upstream: callers or dependents that may be affected when the target changes.
- Downstream: functions and dependencies used by the target.

Do not automatically describe downstream dependencies as affected callers.

Use wording that clearly distinguishes impact from dependency context.

## 3.2 Risk score redesign

Inspect:

```text
frontend/src/features/impact/components/risk-score-card.tsx
backend/app/services/analysis/risk.py
```

The backend risk-scoring algorithm is already implemented.

Do not rewrite or arbitrarily change its weights.

Redesign the presentation.

### Primary risk display

Show:

1. Risk score out of 100.
2. A clear interpretation as a prioritization heuristic.
3. Number of directly impacted symbols.
4. Number of indirectly impacted symbols.
5. Top contributing risk factors.
6. Coverage status, when available.

### Top risk contributors

Derive the score contribution for each included factor using its applied weight and normalized value.

Conceptually:

```text
factor contribution = applied weight × normalized value
```

Rank the factors by their contribution to the total score.

Explain the actual contributing factors in readable terms.

### Expandable details

Move the existing detailed scoring table into a collapsible section:

`How is this score calculated?`

Retain:

- Raw values.
- Normalized values.
- Applied weights.
- Included/excluded status.
- Scoring version.
- Caveats.

Do not remove technical transparency.

### Coverage handling

- If coverage is absent, explicitly say that coverage was not included.
- If coverage is unknown, do not label it as uncovered.
- Preserve existing risk-scoring behavior.

### Exit criteria

A user should understand why FlowLens assigns a particular risk score without needing to interpret normalized mathematical factors first.

---

# PHASE 4 — Complete Dependency Path Visualization

## Problem

There is an existing limitation in:

```text
frontend/src/features/impact/components/impact-path-details.tsx
```

The impact API returns edge IDs.

The frontend attempts to resolve those IDs against the graph edges currently loaded in memory.

If an edge is missing from the visible graph, the interface displays its raw edge ID.

This breaks the understanding of the complete impact path.

Fix this properly.

## 4.1 Backend path enhancement

Inspect:

```text
backend/app/services/analysis/impact.py
backend/app/services/analysis/graph.py
```

Currently, impact paths contain ordered edge IDs.

Preserve the existing `edges` field for backward compatibility because the graph uses those IDs for highlighting.

Extend each path to include complete step information.

Suggested response:

```json
{
  "edges": ["edge-1", "edge-2"],
  "steps": [
    {
      "source_id": "symbol-1",
      "source_name": "checkout",
      "target_id": "symbol-2",
      "target_name": "calculate_total",
      "kind": "CALLS",
      "file_path": "services/checkout.py",
      "line": 24,
      "column": 12,
      "expression": "calculate_total(cart)",
      "confidence": "high",
      "resolver": "static"
    },
    {
      "source_id": "symbol-2",
      "source_name": "calculate_total",
      "target_id": "symbol-3",
      "target_name": "apply_discount",
      "kind": "CALLS",
      "file_path": "services/cart.py",
      "line": 41,
      "column": 10,
      "expression": "apply_discount(cart)",
      "confidence": "high",
      "resolver": "static"
    }
  ]
}
```

All values must come from the actual stored edge evidence and symbol records.

### Important constraints

- Preserve path ordering.
- Preserve edge IDs.
- Do not reconstruct edges from node-name similarity.
- Do not invent missing evidence.
- Support multiple edge types.
- Preserve confidence and resolver information.
- Keep response sizes bounded.
- Ensure source and target IDs form a valid connected sequence.
- Support upstream and downstream orientations.
- Retain multi-target attribution behavior.

If multiple relationship records exist between the same symbol pair, use the actual representative edge chosen by the impact algorithm and retain its matching evidence.

## 4.2 Frontend path visualization

Extend:

```text
impact-path-details.tsx
```

Display complete paths independently of the graph canvas.

Use a step-by-step visual representation:

```text
checkout()
    |
    | CALLS
    | checkout.py:24
    |
    v

calculate_total()
    |
    | CALLS
    | cart.py:41
    |
    v

apply_discount()
```

For each step display:

- Source symbol.
- Target symbol.
- Relationship type.
- Source file.
- Line number.
- Confidence.
- Resolver, when useful.

Selecting a symbol should navigate to it in the graph.

Selecting a source location should open the source evidence drawer from Phase 5.

The graph canvas should highlight matching edge IDs whenever those edges are present.

If complete step information is unavailable for an older response, provide an honest fallback. Never display a raw edge ID as the only explanation.

### Exit criteria

An entire representative path remains understandable even when none of its edges are currently loaded in the visible graph.

---

# PHASE 5 — Source Code Evidence Navigation

## Problem

A dependency relationship should be verifiable in the actual source code.

When a user sees:

```text
checkout() → calculate_total()
```

They should be able to inspect the line that established this relationship.

## 5.1 Backend source preview endpoint

Implement a bounded, ownership-protected source preview API.

Suggested interface:

```http
GET /api/v1/analyses/{analysis_id}/source
    ?file_path=services/checkout.py
    &start_line=24
    &end_line=30
```

Suggested response:

```json
{
  "analysis_id": "analysis-id",
  "file_path": "services/checkout.py",
  "start_line": 22,
  "end_line": 32,
  "highlight_lines": [24],
  "lines": [
    {
      "line_number": 22,
      "content": "def checkout(cart):"
    },
    {
      "line_number": 23,
      "content": "    validate_cart(cart)"
    },
    {
      "line_number": 24,
      "content": "    total = calculate_total(cart)"
    }
  ]
}
```

The example is illustrative; the actual content must come from the stored snapshot.

### Security requirements

- Verify that the authenticated user owns the analysis.
- Verify that the analysis is complete.
- Accept only paths belonging to the analyzed snapshot.
- Reject absolute paths and path traversal attempts.
- Resolve storage paths safely within the snapshot root.
- Never expose absolute server-side file paths.
- Bound the requested line range.
- Set a reasonable maximum number of returned lines, such as 200.
- Handle missing files and invalid ranges with stable API errors.
- Never execute repository source code.

Reuse the existing ingestion/storage abstractions. Do not introduce a second unrelated storage system.

Add this endpoint to the OpenAPI contract.

## 5.2 Frontend source evidence drawer

Create:

```text
frontend/src/features/source-evidence/

  components/
    source-evidence-drawer.tsx
    source-code-viewer.tsx

  source-service.ts
```

The drawer should open when a user selects source evidence from:

- A graph edge.
- An impact path step.
- A node detail relationship.

### UI behavior

Display:

- File path.
- Line numbers.
- Highlighted source line.
- Relevant surrounding context.
- Relationship type and confidence.

Use syntax highlighting appropriate for Python.

The user must be able to close the drawer and return to the previous analysis context.

Do not introduce a large code-editor dependency for a simple read-only preview unless the existing project already uses one.

### GitHub integration

Where repository and commit metadata are available, optionally provide:

`View on GitHub`

Generate links to the exact source file and line range using the immutable commit SHA, not the mutable default branch.

Correctly URL-encode file paths.

For ZIP imports, do not show a GitHub link.

### Exit criteria

A user can navigate from an impact path or graph relationship to the exact source location that establishes the dependency.

---

# PHASE 6 — Full Frontend Integration

Ensure all features work together.

## Expected user workflow

The complete journey must be:

1. User signs in with GitHub.
2. User selects an existing connected repository or uploads a ZIP.
3. FlowLens analyzes the repository.
4. Analysis completes.
5. User lands on the Repository Overview.
6. User reviews repository statistics, architecture summary, hotspots and analysis quality.
7. User opens the dependency graph.
8. User starts at module level.
9. User drills into a module, class and function.
10. User selects a function as an impact target.
11. FlowLens calculates upstream/downstream impact.
12. User reads the plain-English explanation.
13. User reviews the risk score and its main contributors.
14. User opens a complete dependency path.
15. User inspects the exact source evidence.
16. User returns to the graph without losing context.
17. User can still generate and download the existing Markdown impact report.

No existing core workflow should break.

## Navigation recommendation

Keep the repository workspace organized around these destinations:

```text
Project
  ├── Overview
  ├── Dependency Graph
  ├── Change Review
  └── Reports
```

Integrate these into the existing Next.js route structure instead of duplicating the entire project dashboard.

The Overview should be the default destination after a successful analysis.

---

# PHASE 7 — Testing and Validation

Do not consider this upgrade complete merely because the UI looks correct.

## 7.1 Backend tests

Add unit and integration tests for:

### Overview API

- Correct repository statistics.
- Correct relationship counts.
- Correct hotspot ordering.
- Correct diagnostics.
- Empty repository handling.
- Partial analysis behavior.
- User ownership.
- Analysis-not-ready responses.

### Graph navigation

- Module-level graph.
- Scoped module graph.
- Scoped class graph.
- Nested definitions.
- Empty modules.
- Multiple classes in one module.
- Cyclic dependencies.
- Node limits and truncation.
- Existing graph behavior without scope parameters.

### Impact paths

- Correct source and target IDs.
- Correct path ordering.
- Correct relationship kinds.
- Multiple evidence records.
- Missing evidence.
- Upstream orientation.
- Downstream orientation.
- Multi-target analysis.
- Cyclic dependency graphs.

### Source preview

- Valid source requests.
- Invalid paths.
- Path traversal.
- Absolute paths.
- Missing files.
- Invalid line ranges.
- Maximum range enforcement.
- Unauthorized requests.
- Incomplete analyses.

## 7.2 Frontend tests

Add tests for:

- Overview loading and rendering.
- Statistic cards using real API responses.
- Dependency hotspot navigation.
- Module/class/function navigation.
- Breadcrumb navigation.
- Impact explanation generation.
- Risk score contributors.
- Expandable risk details.
- Complete path rendering.
- Missing evidence fallback.
- Source drawer opening and closing.
- Source line highlighting.
- Existing graph interactions.
- Existing report download functionality.

Use the existing Vitest and React Testing Library setup.

## 7.3 End-to-end validation

Use the existing `sample-project/` or expand it with representative test fixtures.

Run this complete workflow:

```text
Upload sample repository
       |
       v
Run static analysis
       |
       v
Open repository overview
       |
       v
Inspect module architecture
       |
       v
Drill down into a class
       |
       v
Select a function
       |
       v
Run impact analysis
       |
       v
Inspect impact explanation
       |
       v
Open a representative path
       |
       v
Navigate to source evidence
       |
       v
Return to graph
       |
       v
Generate impact report
```

Verify that each step uses actual backend results.

There must be no demo data or fabricated analysis results in the real application.

## 7.4 Final validation commands

Inspect the actual project scripts and use the appropriate commands.

At minimum:

Backend:

```bash
cd backend
pytest -q
python -m compileall -q app tests
```

Frontend:

```bash
cd frontend
npm test -- --run
npm run typecheck
npm run build
```

If the repository uses different scripts, use those instead.

Also validate:

- OpenAPI YAML syntax.
- Frontend/API contract compatibility.
- Database migrations on a fresh database.
- Database migrations against an existing database.

Do not claim success unless commands have actually completed successfully.

---

# PHASE 8 — Documentation and Finalization

Update:

- `README.md`
- `product.md`
- `scope.md`
- `phases.md`
- `docs/architecture.md`
- `IMPLEMENTATION_STATUS.md`
- `contracts/openapi.yaml`

### Documentation must describe

- The new Overview experience.
- Progressive graph navigation.
- Overview API response.
- Scoped graph API behavior.
- Extended impact path response.
- Source preview API.
- New frontend feature structure.
- Known limitations.

Remove stale branch instructions that incorrectly describe `main` as scaffold-only.

Update implementation status with:

- Completed functionality.
- Files added or modified.
- Database migrations, if any.
- API contract changes.
- Tests executed and actual results.
- Known issues.
- Deferred work.

---

# Engineering Standards

Follow these requirements throughout the implementation.

## 1. Preserve existing architecture

- Keep FastAPI as the backend.
- Keep Next.js and TypeScript as the frontend.
- Keep Cytoscape.js as the graph renderer.
- Keep NetworkX for graph algorithms.
- Continue using the existing SQLAlchemy repositories and services.
- Reuse the existing API client.
- Reuse the existing UI component system.

Avoid unnecessary new dependencies.

## 2. Backend quality

- Use typed Python.
- Follow existing service/repository separation.
- Use Pydantic response models.
- Apply ownership checks.
- Use stable API errors.
- Avoid duplicated graph-processing logic.
- Keep expensive operations bounded.
- Preserve deterministic results.

## 3. Frontend quality

- Use TypeScript types rather than `any`.
- Keep API calls inside the established service layer.
- Use reusable components.
- Handle loading, error and empty states.
- Ensure responsive layouts.
- Preserve keyboard navigation and accessible labels.
- Avoid unnecessarily large components.
- Keep graph and source-preview state synchronized.

## 4. Analysis integrity

- Never fabricate dependency edges.
- Never infer confidence without evidence.
- Do not execute analyzed Python code.
- Do not claim static analysis proves runtime behavior.
- Keep unresolved and ambiguous references visible.
- Distinguish actual dependencies from structural containment.
- Preserve snapshot-relative source paths.
- Never silently omit truncated results.

## 5. Scope discipline

Implement Upgrade 1 only.

Do not implement Architecture Drift, dead-code detection, LLM-based codebase Q&A, PR automation, multi-language support, or unrelated infrastructure changes in this task.

These are future upgrades.

Do not introduce Redis, microservices, a separate graph database, or an LLM unless a concrete requirement in this upgrade proves one necessary.

---

# Final Definition of Done

Upgrade 1 is complete only when all of the following are true:

- [ ] Repository Overview API returns accurate statistics.
- [ ] Repository Overview UI displays actual analysis results.
- [ ] Dependency hotspots are displayed and navigable.
- [ ] Analysis quality and resolution diagnostics are visible.
- [ ] Module view is the default graph experience.
- [ ] Users can navigate module → class → function.
- [ ] Breadcrumbs and back navigation work.
- [ ] Impact results have readable plain-English explanations.
- [ ] Risk scoring is understandable without hiding technical details.
- [ ] Impact paths include complete step information.
- [ ] Paths remain understandable when graph edges are not loaded.
- [ ] Source evidence endpoint is secure and bounded.
- [ ] Source evidence drawer displays the exact highlighted line.
- [ ] GitHub source links use immutable commit references when available.
- [ ] Existing GitHub import and ZIP upload work.
- [ ] Existing diff analysis works.
- [ ] Existing coverage integration works.
- [ ] Existing Markdown report generation works.
- [ ] Backend tests pass.
- [ ] Frontend tests pass.
- [ ] Frontend type checking passes.
- [ ] Production frontend build passes.
- [ ] OpenAPI contract is updated.
- [ ] README and implementation documentation are current.
- [ ] All changes are made directly on `main`.

# Execution Instructions

Work through the phases in order.

Do not stop after writing an implementation plan or creating placeholder files.

Implement real functionality in both backend and frontend.

After each phase:

1. Summarize the changes.
2. Run the relevant tests.
3. Fix any regressions.
4. Update `IMPLEMENTATION_STATUS.md`.
5. Proceed to the next phase.

If a technical detail is ambiguous, inspect the existing implementation and choose the smallest maintainable solution that preserves the current API and architecture.

If a requirement cannot be completed, explain the exact blocker and provide the completed portions. Do not replace it with fake behavior.

**Start now with Phase 0 reconnaissance, then implement all remaining phases sequentially on the existing `main` branch.**
