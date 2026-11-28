"""upgrade 1: resolved reference counter on analysis_runs

Revision ID: a9c4d1e2b3f5
Revises: f7a3b9c1d204
Create Date: 2026-11-28 10:00:00.000000

Upgrade 1 (Explainable Analysis) exposes exact resolution statistics on the
analysis overview. Unresolved/ambiguous occurrence counters already exist;
this adds the missing resolved-reference occurrence counter so `resolved` is
an authoritative resolver count, never derived from unrelated edge counts.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a9c4d1e2b3f5'
down_revision: Union[str, None] = 'f7a3b9c1d204'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'analysis_runs',
        sa.Column('resolved_reference_count', sa.Integer(), nullable=False, server_default='0'),
    )


def downgrade() -> None:
    op.drop_column('analysis_runs', 'resolved_reference_count')
