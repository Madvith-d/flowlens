"""`get_impact`: FlowLens impact-analysis results for a symbol.

Reuses the existing ImpactService (risk scores, upstream/downstream
breadth, coverage deficiency) — never an alternative impact engine.
"""

from app.services.rag.schemas import GetImpactArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SCHEMA = {
    "type": "object",
    "properties": {
        "symbol_id": {"type": "string", "description": "Symbol id from search_code/get_symbol."},
        "depth": {"type": "integer", "minimum": 1, "maximum": 10, "default": 3},
    },
    "required": ["symbol_id"],
}


def _run(ctx, args: GetImpactArgs) -> dict:
    symbol = ctx.symbols.get(ctx.analysis_id, args.symbol_id)
    if symbol is None:
        return {"ok": False, "error": "Symbol not found in this analysis."}
    result = ctx.impact.impact(
        ctx.user,
        ctx.analysis_id,
        target_ids=[args.symbol_id],
        direction="both",
        max_depth=args.depth,
    )
    impacted = [
        {
            "node_id": item.get("node_id"),
            "qualified_name": item.get("qualified_name"),
            "kind": item.get("kind"),
            "direct": item.get("direct"),
            "min_hops": item.get("min_hops"),
        }
        for item in result.get("impacted", [])[:50]
    ]
    return {
        "target": {
            "symbol_id": args.symbol_id,
            "qualified_name": symbol.qualified_name,
        },
        "direction": result.get("direction"),
        "impacted": impacted,
        "impacted_count": len(result.get("impacted", [])),
        "truncated": bool(result.get("truncated")),
        "risk": result.get("risk"),
    }


GET_IMPACT = ToolSpec(
    name="get_impact",
    description=(
        "Run FlowLens impact analysis for a symbol: what would be affected "
        "if it changed (upstream/downstream impact, risk score)."
    ),
    parameters_schema=_SCHEMA,
    args_model=GetImpactArgs,
    activity_label="Checking impact analysis",
    handler=_run,
)
