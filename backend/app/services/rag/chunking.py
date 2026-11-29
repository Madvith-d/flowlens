"""AST-aware semantic chunking for repository content.

Python files are chunked around module headers, classes, functions and
methods (using stdlib ``ast`` — parsing only, never execution). Markdown
and reStructuredText are chunked by heading hierarchy; configuration files
by section. Every chunk keeps exact source line ranges and stable
identifiers so citations always point at real code.

Large symbols are split into bounded overlapping fragments that retain a
header with the parent signature, never creating context-free fragments.
"""

import ast
import hashlib
import re
from dataclasses import dataclass

from app.core.config import Settings
from app.services.analysis.parser import module_name_from_path, symbol_id as analysis_symbol_id

CHUNK_ID_LENGTH = 40

# Overlap (lines) between fragments of one large symbol.
_FRAGMENT_OVERLAP_LINES = 8


@dataclass
class SourceChunk:
    """One semantic chunk of repository content."""

    id: str
    chunk_type: str
    file_path: str
    start_line: int
    end_line: int
    content: str
    content_hash: str
    symbol_id: str | None = None
    symbol_name: str | None = None
    qualified_name: str | None = None
    symbol_type: str | None = None


def chunk_content_hash(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def chunk_id(analysis_id: str, file_path: str, chunk_type: str, qualified_name: str, start_line: int, end_line: int) -> str:
    """Deterministic chunk id within one analysis (upsert-idempotent)."""
    key = f"{analysis_id}|{file_path}|{chunk_type}|{qualified_name}|{start_line}|{end_line}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:CHUNK_ID_LENGTH]


class Chunker:
    """Turns one file's text into semantic chunks."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    # ------------------------------------------------------------------ main
    def chunk_file(self, analysis_id: str, rel_path: str, text: str) -> list[SourceChunk]:
        lowered = rel_path.lower()
        if lowered.endswith(".py"):
            return self._chunk_python(analysis_id, rel_path, text)
        if lowered.endswith((".md", ".markdown")):
            return self._chunk_markdown(analysis_id, rel_path, text, "#")
        if lowered.endswith(".rst"):
            return self._chunk_rst(analysis_id, rel_path, text)
        if lowered.endswith((".toml", ".ini", ".cfg")):
            return self._chunk_ini_toml(analysis_id, rel_path, text)
        if lowered.endswith((".yaml", ".yml")):
            return self._chunk_yaml(analysis_id, rel_path, text)
        return self._chunk_plain(analysis_id, rel_path, text)

    # -------------------------------------------------------------- python
    def _chunk_python(self, analysis_id: str, rel_path: str, text: str) -> list[SourceChunk]:
        lines = text.splitlines()
        try:
            tree = ast.parse(text)
        except (SyntaxError, ValueError):
            # Syntax errors: fall back to plain windows so the file is still
            # searchable as text.
            return self._chunk_plain(analysis_id, rel_path, text, chunk_type="text_section")
        module = module_name_from_path(rel_path)
        chunks: list[SourceChunk] = []

        # Module header: leading docstring plus import declarations.
        header_end = 0
        for node in tree.body:
            is_docstring = (
                isinstance(node, ast.Expr)
                and isinstance(node.value, ast.Constant)
                and isinstance(node.value.value, str)
            )
            is_import = isinstance(node, (ast.Import, ast.ImportFrom))
            if is_docstring or is_import:
                header_end = getattr(node, "end_lineno", node.lineno) or node.lineno
            else:
                break
        header_end = min(header_end, len(lines))
        if header_end > 0:
            header_lines = lines[:header_end]
            content = "\n".join(header_lines)
            if content.strip():
                chunks.append(
                    self._make_chunk(
                        analysis_id,
                        rel_path,
                        "python_module_header",
                        start_line=1,
                        end_line=header_end,
                        content=f"File: {rel_path}\nModule: {module}\n\n{content}",
                        symbol_id=analysis_symbol_id(
                            analysis_id, rel_path, "module", module, 1, max(len(lines), 1)
                        ),
                        symbol_name=module.rsplit(".", 1)[-1] if module else None,
                        qualified_name=module,
                        symbol_type="module",
                    )
                )

        def visit_body(body: list[ast.stmt], prefix: str, parent_kind: str) -> None:
            for node in body:
                if isinstance(node, ast.ClassDef):
                    qualified = f"{module}:{prefix}{node.name}"
                    _add_symbol(analysis_id, rel_path, lines, node, "class", qualified, node.name, chunks, self._settings)
                    visit_body(node.body, f"{prefix}{node.name}.", "class")
                elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    kind = "method" if parent_kind == "class" else "function"
                    qualified = f"{module}:{prefix}{node.name}"
                    _add_symbol(analysis_id, rel_path, lines, node, kind, qualified, node.name, chunks, self._settings)

        visit_body(tree.body, "", "module")
        return chunks

    # ----------------------------------------------------------- markdown
    def _chunk_markdown(self, analysis_id: str, rel_path: str, text: str, prefix: str) -> list[SourceChunk]:
        lines = text.splitlines()
        heading_re = re.compile(r"^(#{1,6})\s+(.*)$")
        sections: list[tuple[int, str, int]] = []  # (level, title, line)
        for index, line in enumerate(lines, start=1):
            match = heading_re.match(line)
            if match:
                sections.append((len(match.group(1)), match.group(2).strip(), index))
        if not sections:
            return self._chunk_plain(analysis_id, rel_path, text, chunk_type="text_section")
        chunks: list[SourceChunk] = []
        for position, (level, title, start) in enumerate(sections):
            end = len(lines)
            for next_level, _next_title, next_line in sections[position + 1 :]:
                if next_level <= level:
                    end = next_line - 1
                    break
            end = min(end, len(lines))
            if end < start:
                continue
            # Parent heading path for context.
            parents: list[str] = []
            for prev_level, prev_title, _prev_line in sections[:position]:
                if prev_level < level:
                    parents.append(prev_title)
            heading_path = " > ".join([*parents, title])
            content = "\n".join(lines[start - 1 : end])
            chunks.append(
                self._make_chunk(
                    analysis_id,
                    rel_path,
                    "markdown_section",
                    start_line=start,
                    end_line=end,
                    content=f"File: {rel_path}\nSection: {heading_path}\n\n{content}",
                    symbol_name=title,
                )
            )
        # Content before the first heading (intro) is kept as its own chunk.
        first = sections[0][2]
        if first > 1:
            content = "\n".join(lines[: first - 1])
            if content.strip():
                chunks.insert(
                    0,
                    self._make_chunk(
                        analysis_id,
                        rel_path,
                        "markdown_section",
                        start_line=1,
                        end_line=first - 1,
                        content=f"File: {rel_path}\n\n{content}",
                    ),
                )
        return chunks

    def _chunk_rst(self, analysis_id: str, rel_path: str, text: str) -> list[SourceChunk]:
        lines = text.splitlines()
        # reStructuredText headings: a line followed by one of = - ~ ^ " ' * +
        underline_chars = set("=-~^\"'*+")
        sections: list[tuple[int, str, int]] = []
        for index in range(len(lines) - 1):
            line = lines[index]
            nxt = lines[index + 1]
            if line.strip() and len(nxt.strip()) >= 3 and set(nxt.strip()) <= underline_chars:
                level = 1
                sections.append((level, line.strip(), index + 1))
        if not sections:
            return self._chunk_plain(analysis_id, rel_path, text, chunk_type="text_section")
        chunks: list[SourceChunk] = []
        for position, (level, title, start) in enumerate(sections):
            end = sections[position + 1][2] - 1 if position + 1 < len(sections) else len(lines)
            if end < start:
                continue
            content = "\n".join(lines[start - 1 : end])
            chunks.append(
                self._make_chunk(
                    analysis_id,
                    rel_path,
                    "markdown_section",
                    start_line=start,
                    end_line=end,
                    content=f"File: {rel_path}\nSection: {title}\n\n{content}",
                    symbol_name=title,
                )
            )
        return chunks

    # -------------------------------------------------------------- config
    def _chunk_ini_toml(self, analysis_id: str, rel_path: str, text: str) -> list[SourceChunk]:
        lines = text.splitlines()
        section_re = re.compile(r"^\s*\[[^\]]+\]")
        sections: list[tuple[str, int]] = []
        for index, line in enumerate(lines, start=1):
            if section_re.match(line):
                sections.append((line.strip(), index))
        if not sections:
            return self._chunk_plain(analysis_id, rel_path, text, chunk_type="config_section")
        chunks: list[SourceChunk] = []
        for position, (title, start) in enumerate(sections):
            end = sections[position + 1][1] - 1 if position + 1 < len(sections) else len(lines)
            content = "\n".join(lines[start - 1 : end])
            if content.strip():
                chunks.append(
                    self._make_chunk(
                        analysis_id,
                        rel_path,
                        "config_section",
                        start_line=start,
                        end_line=end,
                        content=f"File: {rel_path}\nSection: {title}\n\n{content}",
                        symbol_name=title,
                    )
                )
        # Preamble before the first section.
        first = sections[0][1]
        preamble = "\n".join(lines[: first - 1])
        if first > 1 and preamble.strip():
            chunks.insert(
                0,
                self._make_chunk(
                    analysis_id,
                    rel_path,
                    "config_section",
                    start_line=1,
                    end_line=first - 1,
                    content=f"File: {rel_path}\n\n{preamble}",
                ),
            )
        return chunks

    def _chunk_yaml(self, analysis_id: str, rel_path: str, text: str) -> list[SourceChunk]:
        lines = text.splitlines()
        top_re = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*:")
        starts = [index + 1 for index, line in enumerate(lines) if top_re.match(line)]
        if not starts:
            return self._chunk_plain(analysis_id, rel_path, text, chunk_type="config_section")
        chunks: list[SourceChunk] = []
        boundaries = [1, *starts[1:]] if starts[0] != 1 else starts
        for position, start in enumerate(boundaries):
            end = boundaries[position + 1] - 1 if position + 1 < len(boundaries) else len(lines)
            if end < start:
                continue
            content = "\n".join(lines[start - 1 : end])
            if content.strip():
                title = lines[start - 1].split(":", 1)[0]
                chunks.append(
                    self._make_chunk(
                        analysis_id,
                        rel_path,
                        "config_section",
                        start_line=start,
                        end_line=end,
                        content=f"File: {rel_path}\nSection: {title}\n\n{content}",
                        symbol_name=title,
                    )
                )
        return chunks

    # --------------------------------------------------------------- plain
    def _chunk_plain(
        self, analysis_id: str, rel_path: str, text: str, *, chunk_type: str = "text_section"
    ) -> list[SourceChunk]:
        """Bounded line windows for JSON/TXT and fallback content."""
        lines = text.splitlines()
        if not lines:
            return []
        max_chars = self._settings.rag_chunk_max_chars
        chunks: list[SourceChunk] = []
        window: list[str] = []
        window_start = 1
        chars = 0
        for index, line in enumerate(lines, start=1):
            if window and chars + len(line) > max_chars:
                chunks.append(
                    self._make_chunk(
                        analysis_id,
                        rel_path,
                        chunk_type,
                        start_line=window_start,
                        end_line=index - 1,
                        content=f"File: {rel_path}\n\n" + "\n".join(window),
                    )
                )
                window = []
                chars = 0
                window_start = index
            window.append(line)
            chars += len(line) + 1
        if window:
            chunks.append(
                self._make_chunk(
                    analysis_id,
                    rel_path,
                    chunk_type,
                    start_line=window_start,
                    end_line=len(lines),
                    content=f"File: {rel_path}\n\n" + "\n".join(window),
                )
            )
        return chunks

    # --------------------------------------------------------------- helper
    def _make_chunk(
        self,
        analysis_id: str,
        rel_path: str,
        chunk_type: str,
        *,
        start_line: int,
        end_line: int,
        content: str,
        symbol_id: str | None = None,
        symbol_name: str | None = None,
        qualified_name: str | None = None,
        symbol_type: str | None = None,
    ) -> SourceChunk:
        content_hash = chunk_content_hash(content)
        return SourceChunk(
            id=chunk_id(analysis_id, rel_path, chunk_type, qualified_name or "", start_line, end_line),
            chunk_type=chunk_type,
            file_path=rel_path,
            start_line=start_line,
            end_line=end_line,
            content=content,
            content_hash=content_hash,
            symbol_id=symbol_id,
            symbol_name=symbol_name,
            qualified_name=qualified_name,
            symbol_type=symbol_type,
        )


# ------------------------------------------------------------- python symbols


def _signature_text(node: ast.AST) -> str:
    """Render a function/class signature line for chunk headers."""
    try:
        rendered = ast.unparse(node)
    except Exception:
        return ""
    return rendered.splitlines()[0] if rendered else ""


def _docstring_of(node: ast.AST) -> str:
    body = getattr(node, "body", None)
    if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
        doc = body[0].value.value
        if isinstance(doc, str):
            return doc.strip()
    return ""


def _add_symbol(
    analysis_id: str,
    rel_path: str,
    lines: list[str],
    node: ast.AST,
    kind: str,
    qualified: str,
    name: str,
    chunks: list[SourceChunk],
    settings: Settings,
) -> None:
    start = getattr(node, "lineno", 1)
    end = getattr(node, "end_lineno", start) or start
    symbol_id_value = analysis_symbol_id(analysis_id, rel_path, kind, qualified, start, end)
    source = "\n".join(lines[start - 1 : end])
    signature = _signature_text(node)
    docstring = _docstring_of(node)
    header = f"File: {rel_path}\n\nSymbol: {name}\nQualified name: {qualified}\nType: {kind}\nLines: {start}-{end}"
    if signature:
        header += f"\n\nSignature:\n{signature}"
    if docstring:
        header += f"\n\nDocstring:\n{docstring[:500]}"
    max_chars = settings.rag_symbol_max_chars
    if len(source) <= max_chars:
        chunks.append(
            SourceChunk(
                id=chunk_id(analysis_id, rel_path, "python_symbol", qualified, start, end),
                chunk_type="python_symbol",
                file_path=rel_path,
                start_line=start,
                end_line=end,
                content=f"{header}\n\nSource:\n{source}",
                content_hash=chunk_content_hash(f"{header}\n\n{source}"),
                symbol_id=symbol_id_value,
                symbol_name=name,
                qualified_name=qualified,
                symbol_type=kind,
            )
        )
        return
    # Large symbol: bounded overlapping fragments with header context.
    fragment_max = settings.rag_chunk_max_chars
    cursor = start
    fragment_index = 0
    while cursor <= end:
        fragment_lines: list[str] = []
        chars = 0
        line_number = cursor
        while line_number <= end and chars < fragment_max:
            fragment_lines.append(lines[line_number - 1])
            chars += len(lines[line_number - 1]) + 1
            line_number += 1
        fragment_end = min(line_number - 1, end)
        content = f"{header}\nFragment {fragment_index + 1} of symbol {qualified}\n\nSource:\n" + "\n".join(
            fragment_lines
        )
        chunks.append(
            SourceChunk(
                id=chunk_id(
                    analysis_id, rel_path, "python_symbol_fragment", f"{qualified}#{fragment_index}", cursor, fragment_end
                ),
                chunk_type="python_symbol_fragment",
                file_path=rel_path,
                start_line=cursor,
                end_line=fragment_end,
                content=content,
                content_hash=chunk_content_hash(content),
                symbol_id=symbol_id_value,
                symbol_name=name,
                qualified_name=qualified,
                symbol_type=kind,
            )
        )
        fragment_index += 1
        next_cursor = fragment_end + 1 - _FRAGMENT_OVERLAP_LINES
        if next_cursor <= cursor:
            next_cursor = fragment_end + 1
        cursor = next_cursor
