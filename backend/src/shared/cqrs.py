"""CQRS read model projections for simulation events.

Provides a ``SimulationReadModel`` that maintains a denormalized view
of simulation state by subscribing to domain events via the EventBus.

The read model uses PostgreSQL (the same ``simulations`` table managed
by ``PostgresSimulationRepository``) to store projected state, ensuring
queries are fast and independent of the write-side event stream.

Usage::

    read_model = SimulationReadModel(session_factory)
    read_model.register(event_bus)
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

logger = logging.getLogger(__name__)


class SimulationReadModel:
    """CQRS read-side projection for simulation aggregates.

    Subscribes to domain events and updates a denormalized view in the
    ``simulations`` table. This decouples read queries from the event
    store, allowing the API to serve fast reads directly from the
    projected table.

    Args:
        session_factory: An async SQLAlchemy session maker.
    """

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory

    def register(self, event_bus: Any) -> None:
        """Register all projection handlers on the event bus.

        Args:
            event_bus: An ``EventBus`` instance.
        """
        from src.simulation.domain.events import (
            SimulationCompleted,
            SimulationCreated,
            SimulationFailed,
            SimulationProgressUpdated,
            SimulationStarted,
            SimulationCancelled,
        )

        event_bus.subscribe(SimulationCreated, self._on_simulation_created)
        event_bus.subscribe(SimulationStarted, self._on_simulation_started)
        event_bus.subscribe(SimulationProgressUpdated, self._on_simulation_progress_updated)
        event_bus.subscribe(SimulationCompleted, self._on_simulation_completed)
        event_bus.subscribe(SimulationFailed, self._on_simulation_failed)
        event_bus.subscribe(SimulationCancelled, self._on_simulation_cancelled)

        logger.info("SimulationReadModel projections registered on EventBus")

    # -- Event handlers -------------------------------------------------------

    async def _on_simulation_created(self, event: Any) -> None:
        """Project a SimulationCreated event into the read model.

        The actual row insertion is handled by the repository's ``save()``
        call in the write path. This handler logs the event for
        observability and can be extended for secondary projections
        (e.g. populating a Redis cache or search index).
        """
        logger.info(
            "Read model: SimulationCreated projected (id=%s)",
            event.simulation_id,
        )

    async def _on_simulation_started(self, event: Any) -> None:
        """Update the read model when a simulation starts."""
        await self._update_status(event.simulation_id, "RUNNING")
        logger.info(
            "Read model: SimulationStarted projected (id=%s)",
            event.simulation_id,
        )

    async def _on_simulation_progress_updated(self, event: Any) -> None:
        """Update progress in the read model."""
        progress = (
            event.step / event.total_steps
            if event.total_steps > 0
            else 0.0
        )
        await self._update_progress(
            simulation_id=event.simulation_id,
            current_step=event.step,
            total_steps=event.total_steps,
            progress=progress,
        )
        logger.debug(
            "Read model: progress updated (id=%s, step=%d/%d)",
            event.simulation_id,
            event.step,
            event.total_steps,
        )

    async def _on_simulation_completed(self, event: Any) -> None:
        """Mark a simulation as completed in the read model."""
        await self._update_status(event.simulation_id, "COMPLETED", progress=1.0)
        logger.info(
            "Read model: SimulationCompleted projected (id=%s, elapsed=%.1fs)",
            event.simulation_id,
            event.elapsed_seconds,
        )

    async def _on_simulation_failed(self, event: Any) -> None:
        """Mark a simulation as failed in the read model."""
        await self._update_status(event.simulation_id, "FAILED")
        logger.info(
            "Read model: SimulationFailed projected (id=%s, error=%s)",
            event.simulation_id,
            event.error_message,
        )

    async def _on_simulation_cancelled(self, event: Any) -> None:
        """Mark a simulation as cancelled in the read model."""
        await self._update_status(event.simulation_id, "CANCELLED")
        logger.info(
            "Read model: SimulationCancelled projected (id=%s)",
            event.simulation_id,
        )

    # -- Internal helpers -----------------------------------------------------

    async def _update_status(
        self,
        simulation_id: uuid.UUID,
        status: str,
        *,
        progress: float | None = None,
    ) -> None:
        """Update the status (and optionally progress) of a simulation row."""
        from src.simulation.adapters.postgres_repository import SimulationModel

        async with self._session_factory() as session:
            async with session.begin():
                values: dict[str, Any] = {
                    "status": status,
                    "updated_at": datetime.now(timezone.utc),
                }
                if progress is not None:
                    values["progress"] = progress

                stmt = (
                    update(SimulationModel)
                    .where(SimulationModel.id == simulation_id)
                    .values(**values)
                )
                await session.execute(stmt)

    async def _update_progress(
        self,
        simulation_id: uuid.UUID,
        current_step: int,
        total_steps: int,
        progress: float,
    ) -> None:
        """Update progress fields for a simulation row."""
        from src.simulation.adapters.postgres_repository import SimulationModel

        async with self._session_factory() as session:
            async with session.begin():
                stmt = (
                    update(SimulationModel)
                    .where(SimulationModel.id == simulation_id)
                    .values(
                        current_step=current_step,
                        total_steps=total_steps,
                        progress=progress,
                        updated_at=datetime.now(timezone.utc),
                    )
                )
                await session.execute(stmt)
