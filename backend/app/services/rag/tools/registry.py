"""Tool implementations for the Ask FlowLens agent."""

from app.services.rag.tools.dispatcher import ToolSpec
from app.services.rag.tools.get_callers import GET_CALLERS
from app.services.rag.tools.get_dependencies import GET_DEPENDENCIES
from app.services.rag.tools.get_file_outline import GET_FILE_OUTLINE
from app.services.rag.tools.get_impact import GET_IMPACT
from app.services.rag.tools.get_source import GET_SOURCE
from app.services.rag.tools.get_symbol import GET_SYMBOL
from app.services.rag.tools.search_code import SEARCH_CODE

# Explicit allowlist — the dispatcher never resolves arbitrary names.
ALL_TOOLS: dict[str, ToolSpec] = {
    spec.name: spec
    for spec in (SEARCH_CODE, GET_SYMBOL, GET_SOURCE, GET_CALLERS, GET_DEPENDENCIES, GET_IMPACT, GET_FILE_OUTLINE)
}

__all__ = [
    "ALL_TOOLS",
    "GET_CALLERS",
    "GET_DEPENDENCIES",
    "GET_FILE_OUTLINE",
    "GET_IMPACT",
    "GET_SOURCE",
    "GET_SYMBOL",
    "SEARCH_CODE",
    "ToolSpec",
]
