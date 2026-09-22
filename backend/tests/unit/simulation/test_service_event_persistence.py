"""Regression tests for the worker's event persistence and result storage.

Covers the failure seen on every worker run: the service derived
``expected_version`` from the aggregate counter, which never matched the event
stream (the CRUD endpoint persists a simulation at version 1 without appending
``SimulationCreated``), so each append raised ``ConcurrencyError`` and
``domain_events`` stayed empty. It also pins the per-step field data and the
whole-run payload the results storage must receive.

The event store runs on a throwaway SQLite database via aiosqlite, so no
PostgreSQL or Docker is required.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest

aiosqlite = pytest.importorskip("aiosqlite", reason="aiosqlite not installed")

from sqlalchemy import BigInteger, Integer  # noqa: E402
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine  # noqa: E402

from src.shared.event_bus import EventBus  # noqa: E402
from src.shared.event_store import DomainEventModel, EventStore  # noqa: E402
from src.simulation.application.commands import RunSimulationCommand  # noqa: E402
from src.simulation.application.services import SimulationService  # noqa: E402
from src.simulation.domain.entities import (  # noqa: E402
    Simulation,
    SimulationStatus,
)
from src.simulation.domain.events import SimulationCompleted  # noqa: E402
from src.simulation.domain.ports import (  # noqa: E402
    MeshRepositoryPort,
    ResultsStoragePort,
    SimulationRepositoryPort,
    SolverPort,
)
from src.simulation.domain.value_objects import TimeStep  # noqa: E402
from tests.conftest import make_simulation_config  # noqa: E402

# SQLite only auto-increments ``INTEGER PRIMARY KEY``; PostgreSQL is unaffected.
DomainEventModel.__table__.c.id.type = BigInteger().with_variant(Integer(), "sqlite")

TOTAL_STEPS = 2


# ---------------------------------------------------------------------------
# Test doubles
# ---------------------------------------------------------------------------

class FakeRepository(SimulationRepositoryPort):
    """In-memory simulation repository that hands back the same aggregate."""

    def __init__(self) -> None:
        self.saved: list[SimulationStatus] = []
        self._by_id: dict[uuid.UUID, Simulation] = {}

    async def save(self, simulation: Simulation) -> None:
        self._by_id[simulation.id] = simulation
        self.saved.append(simulation.status)

    async def get(self, simulation_id: uuid.UUID) -> Simulation | None:
        return self._by_id.get(simulation_id)

    async def list_all(self) -> list[Simulation]:
        return list(self._by_id.values())

    async def update_status(
        self, simulation_id: uuid.UUID, status: SimulationStatus
    ) -> None:
        simulation = self._by_id[simulation_id]
        simulation.status = status


class FakeSolver(SolverPort):
    """Solver yielding two steps with real (fake but numeric) field arrays."""

    def __init__(self) -> None:
        self._fields: dict[str, list[float]] | None = None

    async def solve(self, config) -> AsyncIterator[TimeStep]:  # noqa: ANN001
        for index in range(TOTAL_STEPS):
            self._fields = {
                "displacement": [0.0, 1.0 + index],
                "pressure": [10.0 + index, 20.0 + index],
            }
            yield TimeStep(index=index, time=float(index + 1), dt=1.0)
        self._fields = None

    async def validate_mesh(self, config) -> bool:  # noqa: ANN001
        return True

    def step_fields(self) -> dict[str, list[float]] | None:
        return self._fields

    def export_payload(self) -> dict[str, Any] | None:
        return {"mesh": {"vertices": [0.0, 0.0, 0.0], "fields": {}}}


class FakeMeshRepository(MeshRepositoryPort):
    async def store(self, mesh_data: bytes, simulation_id: uuid.UUID) -> None:
        return None

    async def load(self, simulation_id: uuid.UUID) -> bytes:
        return b""

    async def delete(self, simulation_id: uuid.UUID) -> None:
        return None


class RecordingResultsStorage(ResultsStoragePort):
    """Captures everything the service persists for a run."""

    def __init__(self) -> None:
        self.steps: list[dict[str, Any]] = []
        self.payloads: dict[str, Any] = {}

    async def save_step(self, simulation_id, step, displacement, pressure) -> None:  # noqa: ANN001
        self.steps.append(
            {
                "index": step.index,
                "displacement": displacement,
                "pressure": pressure,
            }
        )

    async def get_results(self, simulation_id: uuid.UUID) -> list[dict[str, Any]]:
        return []

    async def get_step(self, simulation_id: uuid.UUID, step_index: int) -> dict[str, Any]:
        raise KeyError(step_index)

    async def save_run_payload(self, simulation_id, payload) -> None:  # noqa: ANN001
        self.payloads[str(simulation_id)] = payload

    async def get_run_payload(self, simulation_id):  # noqa: ANN001
        return self.payloads.get(str(simulation_id))


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture()
async def event_store(tmp_path):
    """EventStore backed by a throwaway SQLite database file."""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/events.db")
    async with engine.begin() as conn:
        await conn.run_sync(DomainEventModel.__table__.create)
    yield EventStore(async_sessionmaker(engine, expire_on_commit=False))
    await engine.dispose()


@pytest.fixture()
def simulation() -> Simulation:
    """A simulation persisted the way the CRUD endpoint does it.

    ``Simulation.create`` records ``SimulationCreated`` (version 1) and the
    router saves the aggregate without ever appending that event to the store,
    so the stream starts empty while the aggregate reports version 1.
    """
    config = make_simulation_config(dt=1.0, t_end=float(TOTAL_STEPS))
    sim = Simulation.create(name="Worker run", config=config)
    sim.collect_events()
    return sim


@pytest.fixture()
def storage() -> RecordingResultsStorage:
    return RecordingResultsStorage()


@pytest.fixture()
def service(event_store, simulation, storage) -> SimulationService:
    repo = FakeRepository()
    repo._by_id[simulation.id] = simulation
    return SimulationService(
        solver=FakeSolver(),
        mesh_repository=FakeMeshRepository(),
        results_storage=storage,
        simulation_repository=repo,
        event_store=event_store,
        event_bus=EventBus(),
    )


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

class TestEventPersistence:
    async def test_run_persists_every_event_of_the_aggregate(
        self, service, event_store, simulation
    ) -> None:
        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))

        stream = await event_store.load_stream(simulation.id)
        event_types = [event.event_type for event in stream]

        # MeshGenerated + SimulationStarted, two events per step, Completed.
        assert event_types == [
            "MeshGenerated",
            "SimulationStarted",
            "SimulationProgressUpdated",
            "SolverStepCompleted",
            "SimulationProgressUpdated",
            "SolverStepCompleted",
            "SimulationCompleted",
        ]
        assert [event.version for event in stream] == list(range(1, len(stream) + 1))

    async def test_run_does_not_log_a_concurrency_failure(
        self, service, simulation, caplog
    ) -> None:
        with caplog.at_level(logging.ERROR):
            await service.run_simulation(
                RunSimulationCommand(simulation_id=simulation.id)
            )

        assert "Failed to persist events" not in caplog.text

    async def test_a_second_run_continues_the_same_stream(
        self, service, event_store, simulation
    ) -> None:
        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))
        head = await event_store.get_current_version(simulation.id)

        # Re-running the aggregate (e.g. a retried task) must append after the
        # current head instead of colliding with it.
        simulation.status = SimulationStatus.PENDING
        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))

        assert await event_store.get_current_version(simulation.id) > head
        stream = await event_store.load_stream(simulation.id)
        assert [event.version for event in stream] == list(range(1, len(stream) + 1))

    async def test_completion_reaches_cross_context_handlers(
        self, event_store, simulation, storage
    ) -> None:
        received: list[object] = []

        async def handler(event) -> None:  # noqa: ANN001
            received.append(event)

        bus = EventBus()
        bus.subscribe(SimulationCompleted, handler)
        repo = FakeRepository()
        repo._by_id[simulation.id] = simulation
        service = SimulationService(
            solver=FakeSolver(),
            mesh_repository=FakeMeshRepository(),
            results_storage=storage,
            simulation_repository=repo,
            event_store=event_store,
            event_bus=bus,
        )

        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))

        assert len(received) == 1
        assert isinstance(received[0], SimulationCompleted)

    async def test_failed_run_records_the_reason_on_the_aggregate(
        self, event_store, simulation, storage
    ) -> None:
        class BrokenSolver(FakeSolver):
            async def validate_mesh(self, config) -> bool:  # noqa: ANN001
                return False

        repo = FakeRepository()
        repo._by_id[simulation.id] = simulation
        service = SimulationService(
            solver=BrokenSolver(),
            mesh_repository=FakeMeshRepository(),
            results_storage=storage,
            simulation_repository=repo,
            event_store=event_store,
            event_bus=EventBus(),
        )

        with pytest.raises(RuntimeError):
            await service.run_simulation(
                RunSimulationCommand(simulation_id=simulation.id)
            )

        assert simulation.status == SimulationStatus.FAILED
        assert simulation.error_message == "Mesh validation failed for the given configuration"
        stream = await event_store.load_stream(simulation.id)
        assert [event.event_type for event in stream] == ["SimulationFailed"]


class TestResultPersistence:
    async def test_every_step_stores_the_solver_field_arrays(
        self, service, simulation, storage
    ) -> None:
        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))

        assert len(storage.steps) == TOTAL_STEPS
        assert storage.steps[0]["displacement"] == [0.0, 1.0]
        assert storage.steps[0]["pressure"] == [10.0, 20.0]
        assert all(step["pressure"] is not None for step in storage.steps)

    async def test_completed_run_stores_the_visualization_payload(
        self, service, simulation, storage
    ) -> None:
        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))

        payload = storage.payloads[str(simulation.id)]
        assert payload["mesh"]["vertices"] == [0.0, 0.0, 0.0]

    async def test_storage_without_payload_support_does_not_fail_the_run(
        self, event_store, simulation
    ) -> None:
        class PayloadLessStorage(RecordingResultsStorage):
            async def save_run_payload(self, simulation_id, payload) -> None:  # noqa: ANN001
                raise NotImplementedError

        repo = FakeRepository()
        repo._by_id[simulation.id] = simulation
        service = SimulationService(
            solver=FakeSolver(),
            mesh_repository=FakeMeshRepository(),
            results_storage=PayloadLessStorage(),
            simulation_repository=repo,
            event_store=event_store,
            event_bus=EventBus(),
        )

        await service.run_simulation(RunSimulationCommand(simulation_id=simulation.id))

        assert simulation.status == SimulationStatus.COMPLETED
