"""Create training_candidates table (Analytics cross-context handler).

Stores simulations registered as training-data candidates when the
Analytics context reacts to the SimulationCompleted contract published
by the Simulation context (see src/shared/event_handlers.py and
src/analytics/adapters/training_candidates.py).

Revision ID: 20260709_001
Revises: c4cebf2d941a
Create Date: 2026-07-09
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20260709_001"
down_revision = "c4cebf2d941a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "training_candidates",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("simulation_id", sa.String(36), nullable=False),
        sa.Column(
            "elapsed_seconds",
            sa.Float(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "result_summary",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column(
            "status",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'pending'"),
        ),
        sa.Column("registered_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_training_candidates_simulation_id",
        "training_candidates",
        ["simulation_id"],
    )
    op.create_index(
        "ix_training_candidates_status", "training_candidates", ["status"]
    )


def downgrade() -> None:
    op.drop_index("ix_training_candidates_status", "training_candidates")
    op.drop_index("ix_training_candidates_simulation_id", "training_candidates")
    op.drop_table("training_candidates")
