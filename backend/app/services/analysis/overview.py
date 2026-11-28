"""Repository analysis overview service (Upgrade 1, Phase 1).

Builds a structured summary of one completed analysis from stored records
only: repository statistics, dependency-kind breakdown, exact resolution
counters, connectivity hotspots, and cross-module architecture counts.

Integrity rules shared with the graph service apply here too:

* only real dependency edges (CALLS / IMPORTS / INHERITS / REFERENCES) count
  as relationships — structural ``CONTAINS`` is never stored and never
  counted;
* resolution statistics come from the exact resolver occurrence counters on
  ``AnalysisRun`` (resolved/unresolved/ambiguous), never derived from edge
  counts;
* results are deterministic (stable sort keys) and bounded (top 10 lists).
"""

import logging

from app.core.config import Settings
from app.core.errors import ApiError
from app.models.projects import AnalysisRun
from app.models.user import User
from app.repositories.analysis import (
    AnalysisRepository,
    DependencyEdgeRepository,
    DiagnosticRepository,
    SourceFileRepository,
    SymbolRepository,
)
from app.repositories.projects import ProjectRepository, SnapshotRepository
from app.services.analysis.graph import ANALYSIS_NOT_FOUND, ANALYSIS_NOT_READY

logger = logging.getLogger("flowlens.overview")

OVERVIEW_HOTSPOT_LIMIT = 10
OVERVIEW_TOP_MODULE_LIMIT = 10
OVERVIEW_MODULE_EDGE_LIMIT = 50
SYMBOL_KIND_ORDER = ("module", "class", "function", "method")
EDGE_KIND_ORDER = ("CALLS", "IMPORTS", "INHERITS", "REFERENCES")

INVALID_OVERVIEW_QUERY = ApiError(
    status_code=400,
    code="VALIDATION_ERROR",
    message="Invalid overview request.",
)


class AnalysisOverviewService:
    """Serves the bounded, deterministic overview of one completed analysis."""

    def __init__(
        self,
        settings: Settings,
        project_repo: ProjectRepository,
        snapshot_repo: SnapshotRepository,
        analysis_repo: AnalysisRepository,
        symbol_repo: SymbolRepository,
        edge_repo: DependencyEdgeRepository,
        source_file_repo: SourceFileRepository,
        diagnostic_repo: DiagnosticRepository,
    ) -> None:
        self._settings = settings
        self._projects = project_repo
        self._snapshots = snapshot_repo
        self._analyses = analysis_repo
        self._symbols = symbol_repo
        self._edges = edge_repo
        self._files = source_file_repo
        self._diagnostics = diagnostic_repo

    # ------------------------------------------------------------------ guard
    def _owned_run(self, user: User, analysis_id: str) -> tuple[AnalysisRun, object]:
        run = self._analyses.get(analysis_id)
        if run is None:
            raise ANALYSIS_NOT_FOUND
        snapshot = self._snapshots.get(run.snapshot_id)
        if snapshot is None or self._projects.get_owned(snapshot.project_id, user.id) is None:
            raise ANALYSIS_NOT_FOUND
        if run.state not in ("completed", "completed_with_warnings"):
            raise ANALYSIS_NOT_READY
        return run, snapshot

    # ----------------------------------------------------------------- public
    def overview(self, user: User, analysis_id: str) -> dict:
        run, snapshot = self._owned_run(user, analysis_id)
        project = self._projects.get_owned(snapshot.project_id, user.id)

        symbols = self._symbols.list_for_analysis(run.id)
        edges = self._edges.list_for_analysis(run.id)
        files = self._files.list_for_analysis(run.id)

        kind_counts = {kind: 0 for kind in SYMBOL_KIND_ORDER}
        for symbol in symbols:
            if symbol.kind in kind_counts:
                kind_counts[symbol.kind] += 1

        breakdown = {"CALLS": 0, "IMPORTS": 0, "INHERITS": 0, "REFERENCES": 0}
        for edge in edges:
            if edge.kind in breakdown:
                breakdown[edge.kind] += 1

        by_id = {symbol.id: symbol for symbol in symbols}
        hotspots = self._hotspots(by_id, edges)
        top_modules = self._top_modules(by_id, symbols, edges)
        module_edges = self._module_edges(by_id, symbols, edges)

        summary_diagnostics = self._diagnostics.summary(run.id)
        severity_counts = self._diagnostics.severity_counts(run.id)

        return {
            "analysis_id": run.id,
            "project": {
                "name": project.name if project else "",
                "provider": snapshot.provider,
                "repository": snapshot.github_full_name,
                "ref": snapshot.github_ref,
                "commit_sha": snapshot.github_commit_sha,
            },
            "summary": {
                "files": len(files),
                "modules": kind_counts["module"],
                "classes": kind_counts["class"],
                "functions": kind_counts["function"],
                "methods": kind_counts["method"],
                "dependencies": len(edges),
            },
            "dependency_breakdown": breakdown,
            "resolution": {
                "resolved": run.resolved_reference_count,
                "unresolved": run.unresolved_reference_count,
                "ambiguous": run.ambiguous_reference_count,
            },
            "hotspots": hotspots,
            "top_modules": top_modules,
            "module_edges": module_edges,
            "diagnostics": {
                "syntax_errors": summary_diagnostics.get("syntax_errors", 0),
                "warnings": severity_counts.get("warning", 0),
            },
        }

    # -------------------------------------------------------------- internals
    @staticmethod
    def _hotspot(by_id: dict, node_id: str, in_degree: int, out_degree: int) -> dict | None:
        symbol = by_id.get(node_id)
        if symbol is None:
            return None
        return {
            "node_id": node_id,
            "qualified_name": symbol.qualified_name,
            "file_path": symbol.file_path,
            "kind": symbol.kind,
            "in_degree": in_degree,
            "out_degree": out_degree,
            "total_degree": in_degree + out_degree,
        }

    def _hotspots(self, by_id: dict, edges: list) -> list[dict]:
        """Top connectivity symbols over the symbol-level dependency graph.

        Highly connected symbols are potential change-impact hotspots, not
        necessarily defective code — the frontend states this explicitly.
        """
        in_degree: dict[str, int] = {}
        out_degree: dict[str, int] = {}
        for edge in edges:
            out_degree[edge.source_id] = out_degree.get(edge.source_id, 0) + 1
            in_degree[edge.target_id] = in_degree.get(edge.target_id, 0) + 1
        candidates: list[dict] = []
        for node_id in set(in_degree) | set(out_degree):
            entry = self._hotspot(
                by_id, node_id, in_degree.get(node_id, 0), out_degree.get(node_id, 0)
            )
            if entry is not None and entry["total_degree"] > 0:
                candidates.append(entry)
        candidates.sort(
            key=lambda item: (-item["total_degree"], item["qualified_name"], item["node_id"])
        )
        return candidates[:OVERVIEW_HOTSPOT_LIMIT]

    def _top_modules(self, by_id: dict, symbols: list, edges: list) -> list[dict]:
        """Modules ranked by cross-module dependency relationships.

        Internal (same-module) relationships are excluded from these counts;
        each edge contributes to the source module's outgoing and the target
        module's incoming cross-module count only when the two differ.
        """
        module_by_file = {symbol.file_path: symbol for symbol in symbols if symbol.kind == "module"}
        incoming: dict[str, int] = {}
        outgoing: dict[str, int] = {}
        for edge in edges:
            source = by_id.get(edge.source_id)
            target = by_id.get(edge.target_id)
            if source is None or target is None:
                continue
            source_module = module_by_file.get(source.file_path)
            target_module = module_by_file.get(target.file_path)
            if source_module is None or target_module is None:
                continue
            if source_module.id == target_module.id:
                continue  # internal relationship — excluded from cross-module counts
            outgoing[source_module.id] = outgoing.get(source_module.id, 0) + 1
            incoming[target_module.id] = incoming.get(target_module.id, 0) + 1
        candidates: list[dict] = []
        for module_id in set(incoming) | set(outgoing):
            module = by_id.get(module_id)
            if module is None:
                continue
            in_count = incoming.get(module_id, 0)
            out_count = outgoing.get(module_id, 0)
            if in_count + out_count == 0:
                continue
            candidates.append(
                {
                    "node_id": module_id,
                    "qualified_name": module.qualified_name,
                    "file_path": module.file_path,
                    "incoming": in_count,
                    "outgoing": out_count,
                    "total": in_count + out_count,
                }
            )
        candidates.sort(
            key=lambda item: (-item["total"], item["qualified_name"], item["node_id"])
        )
        return candidates[:OVERVIEW_TOP_MODULE_LIMIT]

    def _module_edges(self, by_id: dict, symbols: list, edges: list) -> list[dict]:
        """Aggregated cross-module dependency relationships (module pairs).

        Each stored dependency edge between symbols of two *different*
        modules aggregates onto that module pair with a per-kind breakdown,
        so the overview can draw which module depends on which other module.
        Internal relationships are excluded; results are bounded and
        deterministically ordered by descending relationship count.
        """
        module_by_file = {symbol.file_path: symbol for symbol in symbols if symbol.kind == "module"}
        pair_kinds: dict[tuple[str, str], dict[str, int]] = {}
        for edge in edges:
            source = by_id.get(edge.source_id)
            target = by_id.get(edge.target_id)
            if source is None or target is None:
                continue
            source_module = module_by_file.get(source.file_path)
            target_module = module_by_file.get(target.file_path)
            if source_module is None or target_module is None:
                continue
            if source_module.id == target_module.id:
                continue  # internal relationship — never a cross-module edge
            key = (source_module.id, target_module.id)
            kinds = pair_kinds.setdefault(key, {})
            kinds[edge.kind] = kinds.get(edge.kind, 0) + 1

        candidates: list[dict] = []
        for (source_module_id, target_module_id), kinds in pair_kinds.items():
            source_module = by_id.get(source_module_id)
            target_module = by_id.get(target_module_id)
            if source_module is None or target_module is None:
                continue
            candidates.append(
                {
                    "source_module_id": source_module_id,
                    "target_module_id": target_module_id,
                    "source_qualified_name": source_module.qualified_name,
                    "target_qualified_name": target_module.qualified_name,
                    "dependency_count": sum(kinds.values()),
                    "kinds": {kind: kinds[kind] for kind in EDGE_KIND_ORDER if kind in kinds},
                }
            )
        candidates.sort(
            key=lambda item: (
                -item["dependency_count"],
                item["source_qualified_name"],
                item["target_qualified_name"],
            )
        )
        return candidates[:OVERVIEW_MODULE_EDGE_LIMIT]
