"""`get_source`: bounded source read from the immutable snapshot.

Reuses the existing ``SourcePreviewService``: ownership, analysis
readiness, catalog membership, path-traversal prevention and line limits
are all enforced there — this tool never touches the filesystem itself.
"""

import math

from app.services.rag.schemas import GetSourceArgs
from app.services.rag.tools.dispatcher import ToolSpec

_SCHEMA = {
    "type": "object",
    "properties": {
        "file_path": {"type": "string", "description": "Snapshot-relative file path."},
        "start_line": {"type": "integer", "minimum": 1, "description": "First line (1-based)."},
        "end_line": {"type": "integer", "minimum": 1, "description": "Last line (inclusive)."},
    },
    "required": ["file_path"],
}


def _run(ctx, args: GetSourceArgs) -> dict:
    start = args.start_line or 1
    end = args.end_line
    if end is not None and end - start + 1 > ctx.settings.rag_source_max_lines:
        end = start + ctx.settings.rag_source_max_lines - 1
    preview = ctx.source.preview(
        ctx.user,
        ctx.analysis_id,
        file_path=args.file_path,
        start_line=start,
        end_line=end,
    )
    line_count = len(preview.get("lines", []))
    rendered = "\n".join(
        f"{line['line_number']}: {line['content']}" for line in preview.get("lines", [])
    )
    if math.isfinite(line_count) and line_count == 0:
        return {"ok": False, "error": "Empty range."}
    return {
        "file_path": preview["file_path"],
        "start_line": preview["start_line"],
        "end_line": preview["end_line"],
        "total_lines": preview["total_lines"],
        "content": rendered,
    }


GET_SOURCE = ToolSpec(
    name="get_source",
    description=(
        "Read actual source code from the selected snapshot. Returns exact "
        "line-numbered content, bounded to a maximum line range."
    ),
    parameters_schema=_SCHEMA,
    args_model=GetSourceArgs,
    activity_label="Retrieving source evidence",
    handler=_run,
)
