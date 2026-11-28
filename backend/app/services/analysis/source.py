"""Source preview service (Upgrade 1, Phase 5).

Serves a bounded, ownership-protected read-only preview of snapshot source
lines so dependency relationships stay verifiable in the actual code.

Security invariants:

* ownership — the authenticated user must own the analysis' project;
* readiness — the analysis must have completed (409 otherwise);
* membership — only file paths catalogued by the analysis's own
  ``source_files`` rows are accepted (snapshot-relative, exact match);
* path safety — absolute paths, ``..`` traversal, and Windows separators are
  rejected before the path is resolved inside the snapshot root, and the
  resolved real path must remain inside that root;
* boundedness — at most ``SOURCE_PREVIEW_MAX_LINES`` lines per response;
* opacity — server-side absolute paths never appear in responses;
* passivity — source is only ever read, never executed or imported.
"""

import logging
import os

from app.core.config import Settings
from app.core.errors import ApiError
from app.models.projects import AnalysisRun
from app.models.user import User
from app.repositories.analysis import AnalysisRepository, SourceFileRepository
from app.repositories.projects import ProjectRepository, SnapshotRepository
from app.services.analysis.graph import ANALYSIS_NOT_FOUND, ANALYSIS_NOT_READY
from app.services.ingestion.storage import SnapshotStorage

logger = logging.getLogger("flowlens.source")

SOURCE_PREVIEW_MAX_LINES = 200

SOURCE_FILE_NOT_FOUND = ApiError(
    status_code=404,
    code="SOURCE_FILE_NOT_FOUND",
    message="Source file not found in this analysis snapshot.",
)
INVALID_SOURCE_REQUEST = ApiError(
    status_code=400,
    code="VALIDATION_ERROR",
    message="Invalid source preview request.",
)


def _validate_relative_path(file_path: str) -> str:
    """Reject anything that is not a plain snapshot-relative POSIX path."""
    if not file_path or len(file_path) > 1024:
        raise INVALID_SOURCE_REQUEST
    if file_path.startswith("/") or file_path.startswith("\\") or os.path.isabs(file_path):
        raise INVALID_SOURCE_REQUEST
    if "\\" in file_path or "\x00" in file_path:
        raise INVALID_SOURCE_REQUEST
    parts = file_path.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise INVALID_SOURCE_REQUEST
    return file_path


class SourcePreviewService:
    """Read-only, bounded source line previews for one completed analysis."""

    def __init__(
        self,
        settings: Settings,
        project_repo: ProjectRepository,
        snapshot_repo: SnapshotRepository,
        analysis_repo: AnalysisRepository,
        source_file_repo: SourceFileRepository,
        storage: SnapshotStorage,
    ) -> None:
        self._settings = settings
        self._projects = project_repo
        self._snapshots = snapshot_repo
        self._analyses = analysis_repo
        self._files = source_file_repo
        self._storage = storage

    # ------------------------------------------------------------------ guard
    def _owned_run(self, user: User, analysis_id: str) -> AnalysisRun:
        run = self._analyses.get(analysis_id)
        if run is None:
            raise ANALYSIS_NOT_FOUND
        snapshot = self._snapshots.get(run.snapshot_id)
        if snapshot is None or self._projects.get_owned(snapshot.project_id, user.id) is None:
            raise ANALYSIS_NOT_FOUND
        if run.state not in ("completed", "completed_with_warnings"):
            raise ANALYSIS_NOT_READY
        return run

    # ----------------------------------------------------------------- public
    def preview(
        self,
        user: User,
        analysis_id: str,
        *,
        file_path: str,
        start_line: int | None = None,
        end_line: int | None = None,
        highlight_line: int | None = None,
    ) -> dict:
        run = self._owned_run(user, analysis_id)
        file_path = _validate_relative_path(file_path)

        # Membership: only paths the analysis itself catalogued.
        catalogued = any(
            row.path == file_path and row.is_python
            for row in self._files.list_for_analysis(run.id)
        )
        if not catalogued:
            raise SOURCE_FILE_NOT_FOUND

        # Resolve safely inside the snapshot root; the real path must stay there.
        snapshot_dir = self._storage.snapshot_dir(run.snapshot_id)
        candidate = os.path.realpath(os.path.join(snapshot_dir, file_path))
        if not candidate.startswith(snapshot_dir + os.sep):
            raise SOURCE_FILE_NOT_FOUND
        if not os.path.isfile(candidate):
            raise SOURCE_FILE_NOT_FOUND

        try:
            with open(candidate, encoding="utf-8", errors="replace") as handle:
                content = handle.read()
        except OSError:
            logger.warning(
                "source preview read failed",
                extra={"context": {"analysis_id": run.id, "file_path": file_path}},
            )
            raise SOURCE_FILE_NOT_FOUND

        all_lines = content.splitlines()
        total_lines = len(all_lines)

        if start_line is None:
            start_line = 1
        if start_line < 1:
            raise INVALID_SOURCE_REQUEST
        if start_line > total_lines:
            raise INVALID_SOURCE_REQUEST
        if end_line is None:
            end_line = min(total_lines, start_line + SOURCE_PREVIEW_MAX_LINES - 1)
        if end_line < start_line:
            raise INVALID_SOURCE_REQUEST
        if end_line - start_line + 1 > SOURCE_PREVIEW_MAX_LINES:
            raise INVALID_SOURCE_REQUEST
        end_line = min(end_line, total_lines)

        lines = [
            {"line_number": number, "content": all_lines[number - 1]}
            for number in range(start_line, end_line + 1)
        ]
        highlight_lines = []
        if highlight_line is not None:
            if highlight_line < 1:
                raise INVALID_SOURCE_REQUEST
            if start_line <= highlight_line <= end_line:
                highlight_lines = [highlight_line]

        return {
            "analysis_id": run.id,
            "file_path": file_path,
            "start_line": start_line,
            "end_line": end_line,
            "total_lines": total_lines,
            "highlight_lines": highlight_lines,
            "lines": lines,
        }
