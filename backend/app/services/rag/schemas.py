"""Typed schemas for the assistant: tool arguments, citations, evidence records.

Tool argument models are strict Pydantic schemas — the dispatcher never
accepts raw LLM output without validating against one of these.
"""

import re
from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, Field, field_validator

# ---------------------------------------------------------------------------
# Tool argument schemas (strict; every field the model may not control is
# injected server-side and never accepted from tool arguments).
# ---------------------------------------------------------------------------

_IDENTIFIER_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_.\[\]]*$")
_PATH_PATTERN = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_\-./]*$")


class SearchCodeArgs(BaseModel):
    """Tool `search_code`: hybrid search over indexed chunks."""

    query: str = Field(..., min_length=1, max_length=500)
    file_path: str | None = Field(None, max_length=1024)
    symbol_type: Literal["module", "class", "function", "method"] | None = None
    limit: int = Field(8, ge=1, le=25)

    @field_validator("file_path")
    @classmethod
    def _validate_path(cls, value: str | None) -> str | None:
        if value is None:
            return value
        if not value or value.startswith(("/", "\\")) or ".." in value or "\\" in value:
            raise ValueError("Unsafe file path.")
        return value


class GetSymbolArgs(BaseModel):
    """Tool `get_symbol`: look up a symbol by (qualified) name."""

    qualified_name: str = Field(..., min_length=1, max_length=1024)

    @field_validator("qualified_name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        if not _IDENTIFIER_PATTERN.match(value):
            raise ValueError("Invalid qualified name.")
        return value


class GetSourceArgs(BaseModel):
    """Tool `get_source`: bounded source read from the selected snapshot."""

    file_path: str = Field(..., min_length=1, max_length=1024)
    start_line: int = Field(1, ge=1)
    end_line: int | None = Field(None, ge=1)

    @field_validator("file_path")
    @classmethod
    def _validate_path(cls, value: str) -> str:
        if not _PATH_PATTERN.match(value) or ".." in value or value.startswith("/"):
            raise ValueError("Unsafe file path.")
        return value


class GetCallersArgs(BaseModel):
    """Tool `get_callers`: symbols that call the given symbol."""

    symbol_id: str = Field(..., min_length=1, max_length=64)
    limit: int = Field(20, ge=1, le=100)


class GetDependenciesArgs(BaseModel):
    """Tool `get_dependencies`: outgoing relationships of a symbol."""

    symbol_id: str = Field(..., min_length=1, max_length=64)
    depth: int = Field(1, ge=1, le=3)


class GetImpactArgs(BaseModel):
    """Tool `get_impact`: existing impact-analysis results for a symbol."""

    symbol_id: str = Field(..., min_length=1, max_length=64)
    depth: int = Field(3, ge=1, le=10)


class GetFileOutlineArgs(BaseModel):
    """Tool `get_file_outline`: module structure of one file."""

    file_path: str = Field(..., min_length=1, max_length=1024)

    @field_validator("file_path")
    @classmethod
    def _validate_path(cls, value: str) -> str:
        if not _PATH_PATTERN.match(value) or ".." in value or value.startswith("/"):
            raise ValueError("Unsafe file path.")
        return value


# ---------------------------------------------------------------------------
# Internal dataclasses
# ---------------------------------------------------------------------------


@dataclass
class Citation:
    """One grounded source reference attached to an answer."""

    file_path: str
    start_line: int
    end_line: int
    symbol_id: str | None = None
    symbol_name: str | None = None
    analysis_id: str | None = None
    evidence_type: str = "source"

    def to_dict(self) -> dict:
        return {
            "file_path": self.file_path,
            "start_line": self.start_line,
            "end_line": self.end_line,
            "symbol_id": self.symbol_id,
            "symbol_name": self.symbol_name,
            "analysis_id": self.analysis_id,
            "evidence_type": self.evidence_type,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Citation":
        return cls(
            file_path=str(data.get("file_path", "")),
            start_line=int(data.get("start_line", 1)),
            end_line=int(data.get("end_line", 1)),
            symbol_id=data.get("symbol_id"),
            symbol_name=data.get("symbol_name"),
            analysis_id=data.get("analysis_id"),
            evidence_type=str(data.get("evidence_type", "source")),
        )


@dataclass
class ToolActivity:
    """A record of one tool execution, safe to show to users."""

    tool: str
    status: Literal["ok", "error"]
    summary: str = ""
    duration_ms: int = 0

    def to_dict(self) -> dict:
        return {
            "tool": self.tool,
            "status": self.status,
            "summary": self.summary,
            "duration_ms": self.duration_ms,
        }


@dataclass
class EvidenceRecord:
    """One structured piece of repository evidence for the prompt."""

    chunk_id: str
    file_path: str
    start_line: int
    end_line: int
    content: str
    chunk_type: str
    symbol_name: str | None = None
    qualified_name: str | None = None
    symbol_id: str | None = None
    symbol_type: str | None = None
    score: float = 0.0
    source: str = "semantic"  # semantic | keyword | graph
    relations: list[dict] = field(default_factory=list)

    def prompt_block(self) -> str:
        header = f"[{self.chunk_id}] {self.file_path}:{self.start_line}-{self.end_line}"
        if self.qualified_name:
            kind = self.symbol_type or "symbol"
            header += f" ({kind} {self.qualified_name})"
        return f"{header}\n{self.content}"

    def citation(self, analysis_id: str) -> Citation:
        return Citation(
            file_path=self.file_path,
            start_line=self.start_line,
            end_line=self.end_line,
            symbol_id=self.symbol_id,
            symbol_name=self.symbol_name,
            analysis_id=analysis_id,
        )
