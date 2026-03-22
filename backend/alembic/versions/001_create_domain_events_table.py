"""Create domain_events table for event sourcing.

Revision ID: 001_domain_events
Revises: None
Create Date: 2026-03-22
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "001_domain_events"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "domain_events",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("aggregate_id", sa.String(36), nullable=False),
        sa.Column("aggregate_type", sa.String(128), nullable=False),
        sa.Column("event_type", sa.String(256), nullable=False),
        sa.Column("event_data", sa.Text, nullable=False),
        sa.Column(
            "metadata_json",
            sa.Text,
            nullable=False,
            server_default="{}",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("version", sa.Integer, nullable=False),
    )

    # Unique constraint for optimistic concurrency control:
    # one event per (aggregate_id, version) pair.
    op.create_index(
        "uq_aggregate_version",
        "domain_events",
        ["aggregate_id", "version"],
        unique=True,
    )

    # Index for aggregate stream queries
    op.create_index(
        "ix_domain_events_aggregate_id",
        "domain_events",
        ["aggregate_id"],
    )

    # Index for global stream ordering
    op.create_index(
        "ix_domain_events_created_at",
        "domain_events",
        ["created_at"],
    )

    # Index for filtering by event type
    op.create_index(
        "ix_domain_events_event_type",
        "domain_events",
        ["event_type"],
    )


def downgrade() -> None:
    op.drop_index("ix_domain_events_event_type", table_name="domain_events")
    op.drop_index("ix_domain_events_created_at", table_name="domain_events")
    op.drop_index("ix_domain_events_aggregate_id", table_name="domain_events")
    op.drop_index("uq_aggregate_version", table_name="domain_events")
    op.drop_table("domain_events")
