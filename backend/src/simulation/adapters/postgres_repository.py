"""PostgreSQL adapter for SimulationRepositoryPort.

Implements persistence of Simulation aggregates using async SQLAlchemy
with a JSONB column for the full simulation configuration.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    DateTime,
    Float,
    Index,
    Integer,
    String,
    Text,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Mapped, mapped_column

from src.shared.database import Base
from src.simulation.domain.entities import (
    Simulation,
    SimulationConfig,
    SimulationStatus,
)
from src.simulation.domain.ports import SimulationRepositoryPort

# ---------------------------------------------------------------------------
# ORM Model
# ---------------------------------------------------------------------------

class SimulationModel(Base):
    """SQLAlchemy ORM model mapped to the ``simulations`` table.

    The ``config`` column stores the full SimulationConfig as JSONB,
    allowing flexible querying without schema migrations when the
    config structure evolves.
    """

    __tablename__ = "simulations"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4,
    )
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=SimulationStatus.PENDING.value,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )
    progress: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    current_step: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_steps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Why a run stopped (FAILED reason / cancellation cause). Nullable because
    # successful runs have nothing to report.
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    __table_args__ = (
        Index("ix_simulations_status", "status"),
        Index("ix_simulations_created_at", "created_at"),
    )

    def __repr__(self) -> str:
        return (
            f"<SimulationModel(id={self.id}, name={self.name!r}, "
            f"status={self.status})>"
        )


# ---------------------------------------------------------------------------
# Mapping helpers
# ---------------------------------------------------------------------------

def _model_to_entity(row: SimulationModel) -> Simulation:
    """Convert an ORM row to a domain Simulation aggregate."""
    return Simulation(
        id=row.id,
        name=row.name,
        config=SimulationConfig(**row.config),
        status=SimulationStatus(row.status),
        created_at=row.created_at,
        updated_at=row.updated_at,
        progress=row.progress,
        current_step=row.current_step,
        total_steps=row.total_steps,
        error_message=row.error_message,
        version=row.version,
    )


def _entity_to_dict(simulation: Simulation) -> dict:
    """Convert a domain Simulation to a dict suitable for ORM insertion/update."""
    return {
        "id": simulation.id,
        "name": simulation.name,
        "config": simulation.config.model_dump(mode="json"),
        "status": simulation.status.value,
        "created_at": simulation.created_at,
        "updated_at": simulation.updated_at,
        "progress": simulation.progress,
        "current_step": simulation.current_step,
        "total_steps": simulation.total_steps,
        "error_message": simulation.error_message,
        "version": simulation.version,
    }


# ---------------------------------------------------------------------------
# Repository implementation
# ---------------------------------------------------------------------------

class PostgresSimulationRepository(SimulationRepositoryPort):
    """PostgreSQL-backed implementation of ``SimulationRepositoryPort``.

    Uses async SQLAlchemy sessions obtained from the provided session factory.

    Args:
        session_factory: An async SQLAlchemy session maker.
    """

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory

    async def save(self, simulation: Simulation) -> None:
        """Create or replace a simulation record.

        Uses ``merge`` so that both inserts and updates are handled
        transparently.
        """
        async with self._session_factory() as session:
            async with session.begin():
                data = _entity_to_dict(simulation)
                existing = await session.get(SimulationModel, simulation.id)
                if existing is not None:
                    for key, value in data.items():
                        setattr(existing, key, value)
                else:
                    row = SimulationModel(**data)
                    session.add(row)

    async def get(self, simulation_id: uuid.UUID) -> Simulation | None:
        """Retrieve a simulation by its ID.

        Returns None if no record exists.
        """
        async with self._session_factory() as session:
            row = await session.get(SimulationModel, simulation_id)
            if row is None:
                return None
            return _model_to_entity(row)

    async def list_all(self) -> list[Simulation]:
        """List all simulations ordered by creation date descending."""
        async with self._session_factory() as session:
            stmt = (
                select(SimulationModel)
                .order_by(SimulationModel.created_at.desc())
            )
            result = await session.execute(stmt)
            rows = result.scalars().all()
            return [_model_to_entity(row) for row in rows]

    async def update_status(
        self, simulation_id: uuid.UUID, status: SimulationStatus
    ) -> None:
        """Update only the status field of a simulation."""
        async with self._session_factory() as session:
            async with session.begin():
                row = await session.get(SimulationModel, simulation_id)
                if row is not None:
                    row.status = status.value
                    row.updated_at = datetime.now(UTC)
