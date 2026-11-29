"""Reciprocal rank fusion for hybrid retrieval.

RRF_score(d) = Σ_i 1 / (k + rank_i(d)) over every ranking i that contains
document d. The constant k=60 dampens the influence of top ranks (standard
value from the original RRF paper); scores are additive so documents found
by both semantic and keyword searches rank highest.
"""

RRF_K = 60


def reciprocal_rank_fusion(rankings: dict[str, list[str]], *, k: int = RRF_K) -> list[tuple[str, float]]:
    """Fuse ranked id lists (name → ids best-first) into one ranking."""
    scores: dict[str, float] = {}
    for ranking in rankings.values():
        for position, item_id in enumerate(ranking, start=1):
            scores[item_id] = scores.get(item_id, 0.0) + 1.0 / (k + position)
    ordered = sorted(scores.items(), key=lambda pair: (-pair[1], pair[0]))
    return ordered
