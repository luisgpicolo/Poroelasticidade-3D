"""Unit tests for the append-only EventStore with optimistic concurrency.

The ``domain_events`` table uses only portable column types (no JSONB),
so the store can be exercised against an in-memory-style SQLite database
via aiosqlite — no PostgreSQL or Docker required. Skipped automatically
when aiosqlite is not installed.
"""

from __future__ import annotations

import uuid

import pytest

aiosqlite = pytest.importorskip("aiosqlite", reason="aiosqlite not installed")

from sqlalchemy import BigInteger, Integer  # noqa: E402
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine  # noqa: E402

from src.shared.event_store import (  # noqa: E402
    ConcurrencyError,
    DomainEventModel,
    EventStore,
    StoredEvent,
)
from src.simulation.domain.events import (  # noqa: E402
    SimulationCompleted,
    SimulationCreated,
    SimulationStarted,
)

# SQLite only auto-increments ``INTEGER PRIMARY KEY`` (rowid alias); render
# the BigInteger surrogate key as INTEGER on this dialect only. PostgreSQL
# rendering is unaffected.
DomainEventModel.__table__.c.id.type = BigInteger().with_variant(Integer(), "sqlite")


@pytest.fixture()
async def store(tmp_path):
    """EventStore backed by a throwaway SQLite database file."""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/events.db")
    async with engine.begin() as conn:
        # Create only the event-store table: other tables on the shared
        # metadata use PostgreSQL-specific types (JSONB/UUID).
        await conn.run_sync(DomainEventModel.__table__.create)
    yield EventStore(async_sessionmaker(engine, expire_on_commit=False))
    await engine.dispose()


class TestAppend:
    async def test_append_returns_new_version(self, store):
        sim_id = uuid.uuid4()
        events = [
            SimulationCreated(simulation_id=sim_id),
            SimulationStarted(simulation_id=sim_id),
        ]

        new_version = await store.append(sim_id, "Simulation", events, expected_version=0)

        assert new_version == 2

    async def test_append_empty_list_raises_value_error(self, store):
        with pytest.raises(ValueError, match="empty"):
            await store.append(uuid.uuid4(), "Simulation", [], expected_version=0)

    async def test_sequential_appends_continue_version_numbering(self, store):
        sim_id = uuid.uuid4()
        v1 = await store.append(
            sim_id, "Simulation", [SimulationCreated(simulation_id=sim_id)], 0
        )
        v2 = await store.append(
            sim_id, "Simulation", [SimulationStarted(simulation_id=sim_id)], v1
        )

        assert (v1, v2) == (1, 2)


class TestOptimisticConcurrency:
    async def test_stale_expected_version_raises_concurrency_error(self, store):
        sim_id = uuid.uuid4()
        await store.append(
            sim_id, "Simulation", [SimulationCreated(simulation_id=sim_id)], 0
        )

        # A second writer that still believes the stream is at version 0
        # must be rejected instead of silently forking the stream.
        with pytest.raises(ConcurrencyError):
            await store.append(
                sim_id, "Simulation", [SimulationStarted(simulation_id=sim_id)], 0
            )

    async def test_conflict_does_not_persist_events(self, store):
        sim_id = uuid.uuid4()
        await store.append(
            sim_id, "Simulation", [SimulationCreated(simulation_id=sim_id)], 0
        )
        with pytest.raises(ConcurrencyError):
            await store.append(
                sim_id, "Simulation", [SimulationStarted(simulation_id=sim_id)], 0
            )

        stream = await store.load_stream(sim_id)
        assert len(stream) == 1

    async def test_independent_aggregates_do_not_conflict(self, store):
        a, b = uuid.uuid4(), uuid.uuid4()
        await store.append(a, "Simulation", [SimulationCreated(simulation_id=a)], 0)
        # Same expected_version on a *different* aggregate must succeed.
        await store.append(b, "Simulation", [SimulationCreated(simulation_id=b)], 0)

        assert await store.get_current_version(a) == 1
        assert await store.get_current_version(b) == 1


class TestLoadStream:
    async def test_load_stream_returns_ordered_stored_events(self, store):
        sim_id = uuid.uuid4()
        created = SimulationCreated(simulation_id=sim_id)
        started = SimulationStarted(simulation_id=sim_id, solver_type="analytical")
        completed = SimulationCompleted(simulation_id=sim_id, elapsed_seconds=3.5)
        await store.append(
            sim_id, "Simulation", [created, started, completed], expected_version=0
        )

        stream = await store.load_stream(sim_id)

        assert [e.version for e in stream] == [1, 2, 3]
        assert [e.event_type for e in stream] == [
            "SimulationCreated",
            "SimulationStarted",
            "SimulationCompleted",
        ]
        assert all(isinstance(e, StoredEvent) for e in stream)
        assert all(e.aggregate_id == str(sim_id) for e in stream)
        assert all(e.aggregate_type == "Simulation" for e in stream)

    async def test_event_payload_roundtrips_through_storage(self, store):
        sim_id = uuid.uuid4()
        completed = SimulationCompleted(
            simulation_id=sim_id,
            elapsed_seconds=42.0,
            result_summary={"max_pressure": 1.0e6},
        )
        await store.append(sim_id, "Simulation", [completed], expected_version=0)

        [stored] = await store.load_stream(sim_id)

        assert stored.event_data == completed.to_dict()

    async def test_load_stream_after_version_filters(self, store):
        sim_id = uuid.uuid4()
        await store.append(
            sim_id,
            "Simulation",
            [
                SimulationCreated(simulation_id=sim_id),
                SimulationStarted(simulation_id=sim_id),
                SimulationCompleted(simulation_id=sim_id),
            ],
            expected_version=0,
        )

        stream = await store.load_stream(sim_id, after_version=1)

        assert [e.version for e in stream] == [2, 3]

    async def test_load_stream_unknown_aggregate_returns_empty(self, store):
        assert await store.load_stream(uuid.uuid4()) == []

    async def test_metadata_is_persisted_with_every_event(self, store):
        sim_id = uuid.uuid4()
        await store.append(
            sim_id,
            "Simulation",
            [SimulationCreated(simulation_id=sim_id)],
            expected_version=0,
            metadata={"correlation_id": "abc-123"},
        )

        [stored] = await store.load_stream(sim_id)

        assert stored.metadata == {"correlation_id": "abc-123"}


class TestGlobalStream:
    async def test_global_stream_preserves_insertion_order(self, store):
        a, b = uuid.uuid4(), uuid.uuid4()
        await store.append(a, "Simulation", [SimulationCreated(simulation_id=a)], 0)
        await store.append(b, "Simulation", [SimulationCreated(simulation_id=b)], 0)
        await store.append(a, "Simulation", [SimulationStarted(simulation_id=a)], 1)

        stream = await store.load_global_stream()

        assert [e.aggregate_id for e in stream] == [str(a), str(b), str(a)]
        assert [e.id for e in stream] == sorted(e.id for e in stream)

    async def test_global_stream_after_id_and_limit(self, store):
        sim_id = uuid.uuid4()
        await store.append(
            sim_id,
            "Simulation",
            [
                SimulationCreated(simulation_id=sim_id),
                SimulationStarted(simulation_id=sim_id),
                SimulationCompleted(simulation_id=sim_id),
            ],
            expected_version=0,
        )
        full = await store.load_global_stream()

        after_first = await store.load_global_stream(after_id=full[0].id)
        limited = await store.load_global_stream(limit=1)

        assert [e.id for e in after_first] == [full[1].id, full[2].id]
        assert [e.id for e in limited] == [full[0].id]


class TestCurrentVersion:
    async def test_unknown_aggregate_has_version_zero(self, store):
        assert await store.get_current_version(uuid.uuid4()) == 0

    async def test_version_tracks_number_of_appended_events(self, store):
        sim_id = uuid.uuid4()
        await store.append(
            sim_id,
            "Simulation",
            [
                SimulationCreated(simulation_id=sim_id),
                SimulationStarted(simulation_id=sim_id),
            ],
            expected_version=0,
        )

        assert await store.get_current_version(sim_id) == 2
