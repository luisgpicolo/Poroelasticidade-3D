"""Add error_message to simulations so a FAILED run can explain itself.

Before this column the failure reason only existed in the transient
WebSocket frame published by the worker: ``GET /api/v1/simulations/{id}``
reported ``status=FAILED`` with no cause. ``Simulation.mark_failed`` already
received the message; it is now persisted and returned by the REST API.

Revision ID: 20260922_001
Revises: 20260709_001
Create Date: 2026-09-22
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "20260922_001"
down_revision: str | None = "20260709_001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "simulations",
        sa.Column("error_message", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("simulations", "error_message")
