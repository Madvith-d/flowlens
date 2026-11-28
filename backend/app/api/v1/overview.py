"""Overview route (Upgrade 1, Phase 1): repository analysis overview.

The payload is computed from stored analysis records only — statistics,
dependency-kind breakdown, exact resolution counters, bounded hotspot and
cross-module lists, and diagnostics. Nothing is estimated or hardcoded.
"""

import logging

from fastapi import APIRouter, Depends

from app.api.deps import get_current_user, get_overview_bundle

logger = logging.getLogger("flowlens.overview_routes")

router = APIRouter(prefix="/api/v1", tags=["overview"])


@router.get("/analyses/{analysis_id}/overview")
def get_analysis_overview(
    analysis_id: str,
    user=Depends(get_current_user),
    bundle=Depends(get_overview_bundle),
):
    """Structured summary of a completed analysis for the overview page.

    Answers 409 `ANALYSIS_NOT_READY` while the analysis is incomplete and
    404 `ANALYSIS_NOT_FOUND` for unknown or foreign analyses.
    """
    return bundle.service.overview(user, analysis_id)
