"""`get_callers`: symbols that call a given symbol (existing graph data)."""

import json

from app.services.rag.schemas import GetCallersArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SCHEMA = {
    "type": "object",
    "properties": {
        "symbol_id": {"type": "string", "description": "Symbol id from search_code/get_symbol."},
        "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
    },
    "required": ["symbol_id"],
}


def _run(ctx, args: GetCallersArgs) -> dict:
    symbol = ctx.symbols.get(ctx.analysis_id, args.symbol_id)
    if symbol is None:
        return {"ok": False, "error": "Symbol not found in this analysis."}
    callers = []
    seen = set()
    for edge in ctx.edges.list_for_analysis(ctx.analysis_id):
        if edge.target_id != args.symbol_id or edge.source_id in seen:
            continue
        if edge.kind not in ("CALLS", "REFERENCES"):
            continue
        caller = ctx.symbols.get(ctx.analysis_id, edge.source_id)
        if caller is None:
            continue
        seen.add(edge.source_id)
        evidence = []
        try:
            evidence = json.loads(edge.evidence or "[]")[:1]
        except (json.JSONDecodeError, TypeError):
            evidence = []
        callers.append(
            {
                "caller_id": caller.id,
                "caller_qualified_name": caller.qualified_name,
                "caller_kind": caller.kind,
                "file_path": caller.file_path,
                "start_line": caller.start_line,
                "end_line": caller.end_line,
                "edge_kind": edge.kind,
                "confidence": edge.confidence,
                "call_site": evidence[0] if evidence else None,
            }
        )
        if len(callers) >= args.limit:
            break
    return {"symbol_id": args.symbol_id, "qualified_name": symbol.qualified_name, "callers": callers, "count": len(callers)}


GET_CALLERS = ToolSpec(
    name="get_callers",
    description="Find the symbols that call or reference a given symbol, with call-site evidence.",
    parameters_schema=_SCHEMA,
    args_model=GetCallersArgs,
    activity_label="Inspecting function relationships",
    handler=_run,
)
