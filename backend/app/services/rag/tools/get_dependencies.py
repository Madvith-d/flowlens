"""`get_dependencies`: outgoing relationships of a symbol (bounded BFS)."""

import json

from app.services.rag.schemas import GetDependenciesArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SCHEMA = {
    "type": "object",
    "properties": {
        "symbol_id": {"type": "string", "description": "Symbol id from search_code/get_symbol."},
        "depth": {"type": "integer", "minimum": 1, "maximum": 3, "default": 2},
    },
    "required": ["symbol_id"],
}


def _run(ctx, args: GetDependenciesArgs) -> dict:
    symbol = ctx.symbols.get(ctx.analysis_id, args.symbol_id)
    if symbol is None:
        return {"ok": False, "error": "Symbol not found in this analysis."}
    edges = ctx.edges.list_for_analysis(ctx.analysis_id)
    adjacency: dict[str, list] = {}
    for edge in edges:
        adjacency.setdefault(edge.source_id, []).append(edge)
    visited: set[str] = {args.symbol_id}
    frontier = [args.symbol_id]
    results = []
    for _depth in range(args.depth):
        next_frontier = []
        for node_id in frontier:
            for edge in adjacency.get(node_id, []):
                target = ctx.symbols.get(ctx.analysis_id, edge.target_id)
                if target is None or edge.target_id in visited:
                    continue
                visited.add(edge.target_id)
                next_frontier.append(edge.target_id)
                evidence = []
                try:
                    evidence = json.loads(edge.evidence or "[]")[:1]
                except (json.JSONDecodeError, TypeError):
                    evidence = []
                results.append(
                    {
                        "symbol_id": target.id,
                        "qualified_name": target.qualified_name,
                        "kind": target.kind,
                        "file_path": target.file_path,
                        "start_line": target.start_line,
                        "edge_kind": edge.kind,
                        "confidence": edge.confidence,
                        "evidence": evidence[0] if evidence else None,
                    }
                )
                if len(results) >= 50:
                    return {
                        "symbol_id": args.symbol_id,
                        "qualified_name": symbol.qualified_name,
                        "dependencies": results,
                        "count": len(results),
                        "truncated": True,
                    }
        frontier = next_frontier
        if not frontier:
            break
    return {
        "symbol_id": args.symbol_id,
        "qualified_name": symbol.qualified_name,
        "dependencies": results,
        "count": len(results),
    }


GET_DEPENDENCIES = ToolSpec(
    name="get_dependencies",
    description=(
        "Find the dependencies (calls/imports/inheritance/references) of a "
        "symbol, traversing the dependency graph up to the given depth."
    ),
    parameters_schema=_SCHEMA,
    args_model=GetDependenciesArgs,
    activity_label="Inspecting function relationships",
    handler=_run,
)
