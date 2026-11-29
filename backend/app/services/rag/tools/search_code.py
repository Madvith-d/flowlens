"""`search_code`: hybrid search over indexed repository chunks."""

from app.services.rag.schemas import SearchCodeArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SEARCH_CODE_SCHEMA = {
    "type": "object",
    "properties": {
        "query": {"type": "string", "description": "Natural language or identifier query."},
        "file_path": {
            "type": "string",
            "description": "Optional snapshot-relative file path to restrict results to.",
        },
        "symbol_type": {
            "type": "string",
            "enum": ["module", "class", "function", "method"],
            "description": "Optional symbol kind filter.",
        },
        "limit": {"type": "integer", "minimum": 1, "maximum": 25, "default": 8},
    },
    "required": ["query"],
}


def _run(ctx, args: SearchCodeArgs) -> dict:
    records = ctx.retrieval.search(
        project_id=ctx.project_id,
        analysis_id=ctx.analysis_id,
        query=args.query,
        file_path=args.file_path,
        symbol_type=args.symbol_type,
        limit=args.limit,
    )
    return {
        "results": [
            {
                "chunk_id": record.chunk_id,
                "file_path": record.file_path,
                "start_line": record.start_line,
                "end_line": record.end_line,
                "symbol_name": record.symbol_name,
                "qualified_name": record.qualified_name,
                "symbol_type": record.symbol_type,
                "chunk_type": record.chunk_type,
                "source": record.source,
                "content": record.content,
            }
            for record in records
        ],
        "count": len(records),
    }


SEARCH_CODE = ToolSpec(
    name="search_code",
    description=(
        "Search repository code and documentation for relevant chunks "
        "(semantic + keyword hybrid search). Returns source metadata, "
        "exact line ranges, and content snippets."
    ),
    parameters_schema=_SEARCH_CODE_SCHEMA,
    args_model=SearchCodeArgs,
    activity_label="Searching repository code",
    handler=_run,
)
