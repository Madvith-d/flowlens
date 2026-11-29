"""`get_file_outline`: module structure of one file."""

from app.services.rag.schemas import GetFileOutlineArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SCHEMA = {
    "type": "object",
    "properties": {
        "file_path": {"type": "string", "description": "Snapshot-relative file path."},
    },
    "required": ["file_path"],
}


def _run(ctx, args: GetFileOutlineArgs) -> dict:
    symbols = ctx.symbols.list_for_file(ctx.analysis_id, args.file_path)
    if not symbols:
        return {"ok": False, "error": "File not found or contains no symbols in this analysis."}
    outline = [
        {
            "symbol_id": symbol.id,
            "name": symbol.name,
            "qualified_name": symbol.qualified_name,
            "kind": symbol.kind,
            "start_line": symbol.start_line,
            "end_line": symbol.end_line,
            "is_async": symbol.is_async,
        }
        for symbol in symbols
    ]
    return {"file_path": args.file_path, "outline": outline, "count": len(outline)}


GET_FILE_OUTLINE = ToolSpec(
    name="get_file_outline",
    description="Return the module structure of one file: classes, functions, methods, and their line ranges.",
    parameters_schema=_SCHEMA,
    args_model=GetFileOutlineArgs,
    activity_label="Inspecting a module outline",
    handler=_run,
)
