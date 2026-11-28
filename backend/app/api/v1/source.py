"""Source preview route (Upgrade 1, Phase 5): bounded source evidence reads.

The served content comes from the stored snapshot only; paths are
snapshot-relative, validated against the analysis's own file catalog, and
never executed.
"""

import logging

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_current_user, get_source_bundle

logger = logging.getLogger("flowlens.source_routes")

router = APIRouter(prefix="/api/v1", tags=["source"])


@router.get("/analyses/{analysis_id}/source")
def get_source_preview(
    analysis_id: str,
    file_path: str = Query(..., max_length=1024),
    start_line: int | None = Query(None, ge=1),
    end_line: int | None = Query(None, ge=1),
    highlight_line: int | None = Query(None, ge=1),
    user=Depends(get_current_user),
    bundle=Depends(get_source_bundle),
):
    """Bounded, ownership-protected source preview from the snapshot.

    Answers 404 `SOURCE_FILE_NOT_FOUND` for paths outside the analyzed
    snapshot, 400 `VALIDATION_ERROR` for invalid ranges or unsafe paths,
    and 409 `ANALYSIS_NOT_READY` while the analysis is incomplete.
    """
    return bundle.service.preview(
        user,
        analysis_id,
        file_path=file_path,
        start_line=start_line,
        end_line=end_line,
        highlight_line=highlight_line,
    )
