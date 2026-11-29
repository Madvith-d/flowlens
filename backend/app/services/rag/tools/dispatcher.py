"""Tool context and the dispatcher.

The dispatcher converts malformed arguments, unknown tool names, and tool
exceptions into safe structured error results — never raw stack traces —
so the model can recover and the loop stays bounded.
"""

import json
import logging
from dataclasses import dataclass
from typing import Any, Callable

from pydantic import BaseModel, ValidationError

from app.core.config import Settings
from app.models.user import User
from app.repositories.analysis import DependencyEdgeRepository, SymbolRepository
from app.services.analysis.impact import ImpactService
from app.services.analysis.source import SourcePreviewService
from app.services.rag.graph_retrieval import GraphRetrieval
from app.services.rag.retrieval import RetrievalEngine

logger = logging.getLogger("flowlens.rag.tools")

# Hard cap on serialized tool output size.
MAX_TOOL_RESULT_CHARS = 24_000


@dataclass
class ToolContext:
    """Server-side execution scope; never constructed from model input."""

    settings: Settings
    user: User
    project_id: str
    snapshot_id: str
    analysis_id: str
    retrieval: RetrievalEngine
    graph: GraphRetrieval
    symbols: SymbolRepository
    edges: DependencyEdgeRepository
    source: SourcePreviewService
    impact: ImpactService


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters_schema: dict
    args_model: type[BaseModel]
    # Short label for frontend activity display (no raw tool JSON).
    activity_label: str
    handler: Callable[[ToolContext, BaseModel], dict]


def truncate_result(result: dict, *, limit: int = MAX_TOOL_RESULT_CHARS) -> dict:
    """Bound serialized tool output; drop oversized content fields first."""
    for key in ("content", "source", "results", "lines", "outline"):
        if key in result and isinstance(result[key], (list, str)):
            serialized = json.dumps(result[key], default=str)
            if len(serialized) > limit:
                if isinstance(result[key], list):
                    result[key] = result[key][:50]
                    result["truncated"] = True
                else:
                    result[key] = result[key][:limit]
                    result["truncated"] = True
    serialized = json.dumps(result, default=str)
    if len(serialized) > limit * 2:
        return {"ok": False, "error": "Tool result exceeded size limits.", "truncated": True}
    return result


def execute_tool(spec: ToolSpec, ctx: ToolContext, arguments_json: str) -> dict:
    """Validate arguments and run one registered tool; errors become safe
    structured results."""
    try:
        args = spec.args_model.model_validate_json(arguments_json or "{}")
    except ValidationError as exc:
        return {"ok": False, "error": f"Invalid arguments for {spec.name}: {exc.error_count()} field(s) failed validation."}
    try:
        result = spec.handler(ctx, args)
        result.setdefault("ok", True)
        return truncate_result(result)
    except Exception as exc:
        logger.warning(
            "tool execution failed",
            extra={"context": {"tool": spec.name, "error": str(exc)}},
        )
        message = str(exc).strip() or exc.__class__.__name__
        return {"ok": False, "error": f"Tool {spec.name} failed: {message[:300]}"}


def to_definition(spec: ToolSpec) -> dict:
    """Mistral tool definition payload for one tool."""
    return {
        "type": "function",
        "function": {
            "name": spec.name,
            "description": spec.description,
            "parameters": spec.parameters_schema,
        },
    }
