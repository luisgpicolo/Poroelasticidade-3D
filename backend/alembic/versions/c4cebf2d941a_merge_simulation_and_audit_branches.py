"""merge simulation and audit branches

Revision ID: c4cebf2d941a
Revises: 002_simulations, b2c3d4e5f6a7
Create Date: 2026-03-30 01:09:54.601907

"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c4cebf2d941a'
down_revision: Union[str, None] = ('002_simulations', 'b2c3d4e5f6a7')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
