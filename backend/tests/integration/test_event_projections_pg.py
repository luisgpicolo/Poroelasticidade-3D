"""Integration tests: EventStore + SimulationReadModel against PostgreSQL.

The ``simulations`` read-model table uses PostgreSQL-specific types
(JSONB / UUID), so these tests run against a real PostgreSQL instance
provided by testcontainers. They are skipped automatically when
testcontainers or a Docker daemon is unavailable.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from src.shared.cqrs import SimulationReadModel
from src.shared.database import Base
from src.shared.event_bus import EventBus
from src.shared.event_store import ConcurrencyError, EventStore
from src.simulation.adapters.postgres_repository import SimulationModel
from src.simulation.domain.events import (
    SimulationCompleted,
    SimulationCreated,
    SimulationProgressUpdated,
    SimulationStarted,
)
from tests.conftest import requires_testcontainers_pg

pytestmark = [pytest.mark.integration, pytest.mark.containers]


def _async_url(sync_url: str) -> str:
    """Convert the testcontainers psycopg2 URL to an asyncpg one."""
    return sync_url.replace("postgresql+psycopg2://", "postgresql+asyncpg://")


async def _make_engine(postgres_url):
    engine = create_async_engine(_async_url(postgres_url))
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    return engine


@requires_testcontainers_pg
class TestEventStorePostgres:
    """EventStore semantics against the real backing database."""

    async def test_append_and_load_stream_roundtrip(self, postgres_url):
        engine = await _make_engine(postgres_url)
        try:
            store = EventStore(async_sessionmaker(engine, expire_on_commit=False))
            sim_id = uuid.uuid4()
            events = [
                SimulationCreated(simulation_id=sim_id),
                SimulationStarted(simulation_id=sim_id),
            ]

            version = await store.append(sim_id, "Simulation", events, 0)
            stream = await store.load_stream(sim_id)

            assert version == 2
            assert [e.event_type for e in stream] == [
                "SimulationCreated",
                "SimulationStarted",
            ]
            assert stream[0].event_data == events[0].to_dict()
        finally:
            await engine.dispose()

    async def test_optimistic_concurrency_conflict(self, postgres_url):
        engine = await _make_engine(postgres_url)
        try:
            store = EventStore(async_sessionmaker(engine, expire_on_commit=False))
            sim_id = uuid.uuid4()
            await store.append(
                sim_id, "Simulation", [SimulationCreated(simulation_id=sim_id)], 0
            )

            with pytest.raises(ConcurrencyError):
                await store.append(
                    sim_id, "Simulation", [SimulationStarted(simulation_id=sim_id)], 0
                )
        finally:
            await engine.dispose()


@requires_testcontainers_pg
class TestReadModelProjectionPostgres:
    """Events published on the bus must materialise in the simulations table."""

    async def test_lifecycle_events_project_into_simulations_row(self, postgres_url):
        engine = await _make_engine(postgres_url)
        try:
            session_factory = async_sessionmaker(engine, expire_on_commit=False)
            sim_id = uuid.uuid4()

            # Seed the row the write-side repository would have inserted.
            async with session_factory() as session:
                async with session.begin():
                    session.add(
                        SimulationModel(
                            id=sim_id,
                            name="Projection Test",
                            config={"dt": 3600.0},
                            status="PENDING",
                        )
                    )

            bus = EventBus()
            SimulationReadModel(session_factory).register(bus)

            await bus.publish(SimulationStarted(simulation_id=sim_id))
            await bus.publish(
                SimulationProgressUpdated(
                    simulation_id=sim_id, step=5, total_steps=10
                )
            )
            await bus.publish(
                SimulationCompleted(simulation_id=sim_id, elapsed_seconds=1.0)
            )

            async with session_factory() as session:
                row = (
                    await session.execute(
                        select(SimulationModel).where(SimulationModel.id == sim_id)
                    )
                ).scalar_one()

            assert row.status == "COMPLETED"
            assert row.progress == pytest.approx(1.0)
            assert row.current_step == 5
            assert row.total_steps == 10
        finally:
            await engine.dispose()
