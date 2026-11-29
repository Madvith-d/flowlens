"""Graph-aware retrieval over the existing FlowLens dependency graph.

Uses the stored symbols and dependency edges of the selected analysis —
never a reimplementation. Expansion is bounded: at most ``max_symbols``
seed symbols, at most ``max_neighbors`` direct relationships each, and a
breadth limit of one hop (the agent's dedicated graph tools exist for
deeper questions).
"""

import json
import logging

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.repositories.analysis import DependencyEdgeRepository, SymbolRepository
from app.services.rag.schemas import EvidenceRecord

logger = logging.getLogger("flowlens.rag.graph_retrieval")


class GraphRetrieval:
    """Bounded dependency-graph expansion for retrieval seeds."""

    def __init__(self, settings: Settings, session: Session) -> None:
        self._settings = settings
        self._symbols = SymbolRepository(session)
        self._edges = DependencyEdgeRepository(session)

    def expand(
        self,
        *,
        analysis_id: str,
        seed_symbol_ids: list[str],
        max_symbols: int = 3,
        max_neighbors: int = 5,
    ) -> list[EvidenceRecord]:
        """Build short relation records around the top seed symbols.

        Returns compact evidence records (no chunk content) that describe
        callers/callees/imports so the model knows the graph neighborhood
        without the LLM reconstructing it from raw text.
        """
        if not seed_symbol_ids:
            return []
        seeds = seed_symbol_ids[:max_symbols]
        edges = self._edges.list_for_analysis(analysis_id)
        by_id = {symbol.id: symbol for symbol in self._symbols.list_for_analysis(analysis_id)}
        incoming: dict[str, list] = {}
        outgoing: dict[str, list] = {}
        for edge in edges:
            if edge.target_id in seeds:
                incoming.setdefault(edge.target_id, []).append(edge)
            if edge.source_id in seeds:
                outgoing.setdefault(edge.source_id, []).append(edge)

        records: list[EvidenceRecord] = []
        for seed_id in seeds:
            seed = by_id.get(seed_id)
            if seed is None:
                continue
            relations: list[dict] = []
            for edge in incoming.get(seed_id, [])[:max_neighbors]:
                source = by_id.get(edge.source_id)
                if source is None:
                    continue
                evidence = _first_evidence(edge.evidence)
                relations.append(
                    {
                        "direction": "incoming",
                        "kind": edge.kind,
                        "symbol": source.qualified_name,
                        "file_path": source.file_path,
                        "line": evidence.get("line"),
                        "confidence": edge.confidence,
                    }
                )
            for edge in outgoing.get(seed_id, [])[:max_neighbors]:
                target = by_id.get(edge.target_id)
                if target is None:
                    continue
                evidence = _first_evidence(edge.evidence)
                relations.append(
                    {
                        "direction": "outgoing",
                        "kind": edge.kind,
                        "symbol": target.qualified_name,
                        "file_path": target.file_path,
                        "line": evidence.get("line"),
                        "confidence": edge.confidence,
                    }
                )
            if not relations:
                continue
            summary_lines = [f"Dependency relationships of {seed.qualified_name} ({seed.kind}):"]
            for relation in relations:
                arrow = "is called by/imported by" if relation["direction"] == "incoming" else "calls/imports"
                summary_lines.append(
                    f"- {arrow} {relation['symbol']} "
                    f"({relation['file_path']}:{relation['line'] or '?'}, "
                    f"{relation['kind']}, confidence {relation['confidence']})"
                )
            records.append(
                EvidenceRecord(
                    chunk_id=f"graph:{seed_id}",
                    file_path=seed.file_path,
                    start_line=seed.start_line,
                    end_line=seed.end_line,
                    content="\n".join(summary_lines),
                    chunk_type="graph_relations",
                    symbol_id=seed_id,
                    symbol_name=seed.name,
                    qualified_name=seed.qualified_name,
                    symbol_type=seed.kind,
                    source="graph",
                    relations=relations,
                )
            )
        return records


def _first_evidence(evidence_json: str) -> dict:
    try:
        items = json.loads(evidence_json or "[]")
        if items and isinstance(items[0], dict):
            return items[0]
    except (json.JSONDecodeError, TypeError):
        pass
    return {}
