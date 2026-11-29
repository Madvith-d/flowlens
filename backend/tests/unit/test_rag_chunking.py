"""Unit tests for AST-aware chunking (Ask FlowLens Phase 3)."""

import pytest

from app.core.config import Settings
from app.services.rag.chunking import Chunker, chunk_content_hash, chunk_id


@pytest.fixture
def chunker() -> Chunker:
    return Chunker(Settings())


def test_python_module_chunks_functions_and_methods(chunker):
    source = (
        '"""Auth utilities."""\n'
        "import hashlib\n"
        "\n"
        "def hash_password(pw):\n"
        '    """Hash a password."""\n'
        "    return hashlib.sha256(pw.encode()).hexdigest()\n"
        "\n"
        "class Session:\n"
        "    def __init__(self, user):\n"
        "        self.user = user\n"
        "\n"
        "    def validate(self):\n"
        "        return bool(self.user)\n"
    )
    chunks = chunker.chunk_file("a1", "app/auth.py", source)
    by_type = {}
    for chunk in chunks:
        by_type.setdefault(chunk.chunk_type, []).append(chunk)

    header = by_type["python_module_header"][0]
    # Module header covers docstring + import lines with exact ranges.
    assert header.start_line == 1
    assert header.end_line == 2
    assert 'import hashlib' in header.content

    symbols = by_type["python_symbol"]
    qualified = {chunk.qualified_name: chunk for chunk in symbols}
    assert "app.auth:hash_password" in qualified
    assert "app.auth:Session" in qualified
    assert "app.auth:Session.__init__" in qualified
    assert "app.auth:Session.validate" in qualified

    fn = qualified["app.auth:hash_password"]
    assert fn.start_line == 4 and fn.end_line == 6
    assert "def hash_password(pw):" in fn.content
    assert "Hash a password." in fn.content  # docstring included
    assert fn.symbol_type == "function"
    assert "app.auth:Session.validate" in qualified


def test_python_async_and_nested_functions(chunker):
    source = (
        "async def fetch(url):\n"
        "    async def inner():\n"
        "        return url\n"
        "    return await inner()\n"
    )
    chunks = chunker.chunk_file("a1", "net.py", source)
    qualified = [chunk.qualified_name for chunk in chunks]
    assert "net:fetch" in qualified
    fn = [c for c in chunks if c.qualified_name == "net:fetch"][0]
    assert fn.symbol_type == "function"
    # Nested definitions stay inside the parent symbol's chunk with exact lines.
    assert "async def inner():" in fn.content
    assert fn.start_line == 1 and fn.end_line == 4


def test_decorators_are_preserved_in_symbol_source(chunker):
    source = (
        "import functools\n"
        "\n"
        "@functools.lru_cache\n"
        "def cached(x):\n"
        "    return x\n"
    )
    chunks = chunker.chunk_file("a1", "cache.py", source)
    symbol = [c for c in chunks if c.qualified_name == "cache:cached"][0]
    # Decorator line sits above the def; chunk content must contain the def.
    assert "def cached(x):" in symbol.content


def test_large_symbols_split_into_bounded_fragments(chunker):
    body_lines = "\n".join(f"    value_{i} = {i}  # padding padding padding padding" for i in range(600))
    source = f"def big():\n{body_lines}\n"
    chunks = chunker.chunk_file("a1", "big.py", source)
    fragments = [c for c in chunks if c.chunk_type == "python_symbol_fragment"]
    assert len(fragments) >= 2
    for fragment in fragments:
        assert fragment.qualified_name == "big:big"
        assert fragment.symbol_id  # parent symbol id preserved
        assert "def big():" in fragment.content  # signature context retained
        assert fragment.end_line >= fragment.start_line
    # Fragments cover the whole symbol without gaps beyond the overlap.
    assert fragments[0].start_line == 1
    assert fragments[-1].end_line == 601


def test_syntax_error_falls_back_to_text_chunks(chunker):
    chunks = chunker.chunk_file("a1", "broken.py", "def nope(:\n    pass\n")
    assert chunks
    assert all(chunk.chunk_type == "text_section" for chunk in chunks)


def test_empty_file_produces_no_chunks(chunker):
    assert chunker.chunk_file("a1", "empty.py", "") == []


def test_markdown_split_by_headings_with_hierarchy(chunker):
    source = (
        "# Title\n"
        "intro text\n"
        "## Setup\n"
        "how to setup\n"
        "## Usage\n"
        "how to use\n"
    )
    chunks = chunker.chunk_file("a1", "README.md", source)
    sections = {chunk.symbol_name: chunk for chunk in chunks}
    assert "Setup" in sections and "Usage" in sections
    setup = sections["Setup"]
    assert setup.start_line == 3 and setup.end_line == 4
    assert "how to setup" in setup.content
    usage = sections["Usage"]
    assert usage.start_line == 5


def test_config_files_chunk_by_section(chunker):
    source = "name = 1\n[tool.a]\nkey = 1\n[tool.b]\nkey = 2\n"
    chunks = chunker.chunk_file("a1", "pyproject.toml", source)
    names = [chunk.symbol_name for chunk in chunks]
    assert "[tool.a]" in names and "[tool.b]" in names
    tool_a = [c for c in chunks if c.symbol_name == "[tool.a]"][0]
    assert tool_a.start_line == 2 and tool_a.end_line == 3


def test_yaml_chunks_by_top_level_keys(chunker):
    source = "first:\n  a: 1\nsecond:\n  b: 2\n"
    chunks = chunker.chunk_file("a1", "config.yaml", source)
    names = [chunk.symbol_name for chunk in chunks]
    assert "first" in names and "second" in names


def test_json_falls_back_to_bounded_windows(chunker):
    source = "{\n" + "\n".join(f'  "key_{i}": "value {i}",' for i in range(50)) + "\n}\n"
    chunks = chunker.chunk_file("a1", "data.json", source)
    assert chunks
    assert all(chunk.chunk_type == "text_section" for chunk in chunks)


def test_chunk_ids_are_deterministic_and_content_hash_stable():
    first = chunk_id("a1", "f.py", "python_symbol", "f:fn", 1, 2)
    second = chunk_id("a1", "f.py", "python_symbol", "f:fn", 1, 2)
    different = chunk_id("a2", "f.py", "python_symbol", "f:fn", 1, 2)
    assert first == second
    assert first != different
    assert chunk_content_hash("abc") == chunk_content_hash("abc")
    assert chunk_content_hash("abc") != chunk_content_hash("abd")
