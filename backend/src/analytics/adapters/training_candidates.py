"""Adapters implementing ``TrainingCandidatePort`` for the Analytics context.

Two implementations are provided:

- ``InMemoryTrainingCandidateRepository``: dependency-free store used by
  unit tests and as a safe default when no database is configured.
- ``SqlTrainingCandidateRepository``: async-SQLAlchemy store persisting the
  ``training_candidates`` table (same infrastructure pattern as
  ``src.shared.event_store``).
"""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime

from sqlalchemy import DateTime, Float, String, Text, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Mapped, mapped_column

from src.analytics.domain.entities import TrainingCandidate
from src.analytics.domain.ports import TrainingCandidatePort
from src.shared.database import Base

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# In-memory adapter
# ---------------------------------------------------------------------------

class InMemoryTrainingCandidateRepository(TrainingCandidatePort):
    """In-process ``TrainingCandidatePort`` implementation.

    Suitable for unit tests and single-process deployments without a
    database. State is observable through ``list_candidates``.
    """

    def __init__(self) -> None:
        self._candidates: dict[str, TrainingCandidate] = {}

    async def add(self, candidate: TrainingCandidate) -> TrainingCandidate:
        self._candidates[candidate.id] = candidate
        logger.info(
            "Training candidate %s registered for simulation %s",
            candidate.id,
            candidate.simulation_id,
        )
        return candidate

    async def get(self, candidate_id: str) -> TrainingCandidate | None:
        return self._candidates.get(candidate_id)

    async def list_candidates(
        self, *, status: str | None = None
    ) -> list[TrainingCandidate]:
        candidates = sorted(
            self._candidates.values(), key=lambda c: c.registered_at
        )
        if status is not None:
            candidates = [c for c in candidates if c.status == status]
        return candidates


# ---------------------------------------------------------------------------
# SQL adapter
# ---------------------------------------------------------------------------

class TrainingCandidateModel(Base):
    """SQLAlchemy ORM model for the ``training_candidates`` table."""

    __tablename__ = "training_candidates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    simulation_id: Mapped[str] = mapped_column(
        String(36), nullable=False, index=True
    )
    elapsed_seconds: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    result_summary: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending", index=True
    )
    registered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
    )


class SqlTrainingCandidateRepository(TrainingCandidatePort):
    """Async-SQLAlchemy ``TrainingCandidatePort`` implementation.

    Args:
        session_factory: An async SQLAlchemy session maker (same pattern
            as ``src.shared.event_store.EventStore``).
    """

    def __init__(
        self, session_factory: async_sessionmaker[AsyncSession]
    ) -> None:
        self._session_factory = session_factory

    async def add(self, candidate: TrainingCandidate) -> TrainingCandidate:
        async with self._session_factory() as session:
            row = TrainingCandidateModel(
                id=candidate.id,
                simulation_id=candidate.simulation_id,
                elapsed_seconds=candidate.elapsed_seconds,
                result_summary=json.dumps(candidate.result_summary, default=str),
                status=candidate.status,
                registered_at=candidate.registered_at,
            )
            session.add(row)
            await session.commit()
        logger.info(
            "Training candidate %s persisted (simulation %s)",
            candidate.id,
            candidate.simulation_id,
        )
        return candidate

    async def get(self, candidate_id: str) -> TrainingCandidate | None:
        async with self._session_factory() as session:
            row = await session.get(TrainingCandidateModel, candidate_id)
            if row is None:
                return None
            return self._to_entity(row)

    async def list_candidates(
        self, *, status: str | None = None
    ) -> list[TrainingCandidate]:
        async with self._session_factory() as session:
            stmt = select(TrainingCandidateModel).order_by(
                TrainingCandidateModel.registered_at
            )
            if status is not None:
                stmt = stmt.where(TrainingCandidateModel.status == status)
            result = await session.execute(stmt)
            return [self._to_entity(row) for row in result.scalars().all()]

    @staticmethod
    def _to_entity(row: TrainingCandidateModel) -> TrainingCandidate:
        try:
            summary = json.loads(row.result_summary)
        except (TypeError, ValueError):
            summary = {}
        return TrainingCandidate(
            id=row.id,
            simulation_id=row.simulation_id,
            elapsed_seconds=row.elapsed_seconds,
            result_summary=summary,
            status=row.status,
            registered_at=row.registered_at,
        )
