"""Create simulations table for aggregate persistence.

Revision ID: 002_simulations
Revises: 001_domain_events
Create Date: 2026-03-29
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

# revision identifiers, used by Alembic.
revision: str = "002_simulations"
down_revision: Union[str, None] = "001_domain_events"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "simulations",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("name", sa.String(256), nullable=False),
        sa.Column("config", JSONB, nullable=False),
        sa.Column(
            "status",
            sa.String(32),
            nullable=False,
            server_default="PENDING",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("progress", sa.Float, nullable=False, server_default="0.0"),
        sa.Column("current_step", sa.Integer, nullable=False, server_default="0"),
        sa.Column("total_steps", sa.Integer, nullable=False, server_default="0"),
        sa.Column("version", sa.Integer, nullable=False, server_default="0"),
    )

    # Index on status for filtering queries
    op.create_index(
        "ix_simulations_status",
        "simulations",
        ["status"],
    )

    # Index on created_at for ordering / range queries
    op.create_index(
        "ix_simulations_created_at",
        "simulations",
        ["created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_simulations_created_at", table_name="simulations")
    op.drop_index("ix_simulations_status", table_name="simulations")
    op.drop_table("simulations")
