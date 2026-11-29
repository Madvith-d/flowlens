"""Safe snapshot file discovery and reading for the indexing pipeline.

Every repository file is treated as untrusted input: nothing is executed,
imported, or evaluated — files are only read as bytes/text. Paths outside
the snapshot root are rejected; secret-like files and generated/oversized
content are excluded from indexing entirely.
"""

import logging
import os
from dataclasses import dataclass

from app.core.config import Settings
from app.services.ingestion.storage import SnapshotStorage

logger = logging.getLogger("flowlens.rag.reader")

# Extensions considered indexable content.
TEXT_EXTENSIONS = {
    ".py",
    ".md",
    ".rst",
    ".txt",
    ".toml",
    ".yaml",
    ".yml",
    ".json",
    ".ini",
    ".cfg",
}

# Directory names never indexed (generated caches, dependencies, VCS data).
EXCLUDED_DIRS = {
    ".git",
    ".hg",
    ".svn",
    ".venv",
    "venv",
    "env",
    "node_modules",
    "__pycache__",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".tox",
    ".nox",
    "site-packages",
    "dist",
    "build",
    "target",
    ".eggs",
    ".idea",
    ".vscode",
    ".next",
    ".cache",
    "coverage",
    "htmlcov",
}

# File names / patterns that look like secrets or credentials.
_SECRET_NAME_PATTERNS = (
    ".env",
    ".pem",
    ".key",
    ".crt",
    ".csr",
    ".pfx",
    ".p12",
    ".keystore",
    "credentials",
    "secrets",
    "id_rsa",
    "id_ed25519",
    ".htpasswd",
    "private_key",
)

# Lockfiles and generated bulk content: indexing adds cost, not signal.
_EXCLUDED_NAME_PARTS = ("package-lock.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock")


@dataclass
class DiscoveredFile:
    """One indexable snapshot-relative file."""

    rel_path: str
    size_bytes: int


class UnsafeFilePathError(ValueError):
    """Raised when a path escapes the snapshot root or is malformed."""


class RepositoryReader:
    """Reads indexable text files from an immutable snapshot."""

    def __init__(self, settings: Settings, storage: SnapshotStorage) -> None:
        self._settings = settings
        self._storage = storage

    # ------------------------------------------------------------- discovery
    def discover(self, snapshot_id: str) -> list[DiscoveredFile]:
        """List indexable files under the snapshot, bounded and sorted."""
        snapshot_dir = self._safe_snapshot_dir(snapshot_id)
        max_files = self._settings.rag_max_index_files
        max_bytes = self._settings.snapshot_max_file_bytes
        discovered: list[DiscoveredFile] = []
        for root, dirs, files in os.walk(snapshot_dir):
            dirs[:] = sorted(d for d in dirs if d not in EXCLUDED_DIRS)
            for name in sorted(files):
                rel = os.path.relpath(os.path.join(root, name), snapshot_dir)
                rel_path = rel.replace(os.sep, "/")
                if not self._is_indexable(rel_path):
                    continue
                try:
                    size = os.path.getsize(os.path.join(root, name))
                except OSError:
                    continue
                if size > max_bytes:
                    logger.debug("skipping oversized file %s", rel_path)
                    continue
                discovered.append(DiscoveredFile(rel_path=rel_path, size_bytes=size))
                if len(discovered) >= max_files:
                    logger.warning(
                        "index file budget reached; remaining files skipped",
                        extra={"context": {"snapshot_id": snapshot_id, "files": max_files}},
                    )
                    return discovered
        return discovered

    def _is_indexable(self, rel_path: str) -> bool:
        lowered = rel_path.lower()
        name = lowered.rsplit("/", 1)[-1]
        if any(lowered.endswith(pattern) for pattern in _SECRET_NAME_PATTERNS):
            return False
        if any(part in name for part in _EXCLUDED_NAME_PARTS):
            return False
        _, ext = os.path.splitext(lowered)
        return ext in TEXT_EXTENSIONS

    # ----------------------------------------------------------------- read
    def _safe_snapshot_dir(self, snapshot_id: str) -> str:
        snapshot_dir = self._storage.snapshot_dir(snapshot_id)
        real = os.path.realpath(snapshot_dir)
        if not real.startswith(os.path.realpath(snapshot_dir) + os.sep) and real != os.path.realpath(
            snapshot_dir
        ):
            raise UnsafeFilePathError("Snapshot directory is outside storage root.")
        return real

    def read_text(self, snapshot_id: str, rel_path: str) -> str:
        """Read one snapshot-relative file as text; traversal is rejected."""
        if not rel_path or len(rel_path) > 1024:
            raise UnsafeFilePathError("Invalid path.")
        if rel_path.startswith(("/", "\\")) or "\\" in rel_path or "\x00" in rel_path:
            raise UnsafeFilePathError("Invalid path.")
        parts = rel_path.split("/")
        if any(part in ("", ".", "..") for part in parts):
            raise UnsafeFilePathError("Invalid path.")
        snapshot_dir = self._safe_snapshot_dir(snapshot_id)
        candidate = os.path.realpath(os.path.join(snapshot_dir, rel_path))
        if not candidate.startswith(snapshot_dir + os.sep):
            raise UnsafeFilePathError("Path escapes snapshot root.")
        if not os.path.isfile(candidate):
            raise UnsafeFilePathError("File not found in snapshot.")
        if os.path.getsize(candidate) > self._settings.snapshot_max_file_bytes:
            raise UnsafeFilePathError("File too large.")
        with open(candidate, encoding="utf-8", errors="replace") as handle:
            return handle.read()
