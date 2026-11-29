"""`get_symbol`: symbol lookup in the existing FlowLens analysis database."""

from app.services.rag.schemas import GetSymbolArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SCHEMA = {
    "type": "object",
    "properties": {
        "qualified_name": {
            "type": "string",
            "description": (
                "Fully qualified symbol name, e.g. "
                "'app.services.auth:authenticate_user'. Try search_code first "
                "when the exact qualified name is unknown."
            ),
        },
    },
    "required": ["qualified_name"],
}


def _run(ctx, args: GetSymbolArgs) -> dict:
    symbol = ctx.symbols.get_by_qualified_name(ctx.analysis_id, args.qualified_name)
    if symbol is None:
        # Fall back to a suffix match before giving up.
        matches, total = ctx.symbols.search(
            ctx.analysis_id, query=args.qualified_name.rsplit(":", 1)[-1], kind=None, page=1, per_page=1
        )
        symbol = matches[0] if total and matches else None
    if symbol is None:
        return {"ok": False, "error": f"Symbol '{args.qualified_name}' not found in this analysis."}
    parent = ctx.symbols.get(ctx.analysis_id, symbol.parent_id) if symbol.parent_id else None
    return {
        "symbol": {
            "id": symbol.id,
            "name": symbol.name,
            "qualified_name": symbol.qualified_name,
            "kind": symbol.kind,
            "file_path": symbol.file_path,
            "start_line": symbol.start_line,
            "end_line": symbol.end_line,
            "is_async": symbol.is_async,
            "parent": (
                {"id": parent.id, "qualified_name": parent.qualified_name} if parent else None
            ),
        }
    }


GET_SYMBOL = ToolSpec(
    name="get_symbol",
    description=(
        "Retrieve one symbol (module/class/function/method) from the "
        "FlowLens analysis database by its qualified name."
    ),
    parameters_schema=_SCHEMA,
    args_model=GetSymbolArgs,
    activity_label="Looking up a symbol",
    handler=_run,
)
