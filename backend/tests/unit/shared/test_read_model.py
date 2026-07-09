"""Unit tests for the CQRS SimulationReadModel projections.

The projected ``simulations`` table uses PostgreSQL-specific types
(JSONB / UUID), so real database round-trips belong to the
containers-marked integration suite. Here the projection logic itself is
verified without any infrastructure: a fake session factory captures the
UPDATE statements the handlers emit, and the compiled parameters are
asserted (status transitions, progress arithmetic, row targeting).
"""

from __future__ import annotations

import uuid

import pytest

from src.shared.cqrs import SimulationReadModel
from src.shared.event_bus import EventBus
from src.simulation.domain.events import (
    SimulationCancelled,
    SimulationCompleted,
    SimulationCreated,
    SimulationFailed,
    SimulationProgressUpdated,
    SimulationStarted,
)

# ---------------------------------------------------------------------------
# Fakes
# ---------------------------------------------------------------------------


class _FakeSession:
    """Async-context-manager stand-in for an AsyncSession.

    Records every statement passed to ``execute`` so tests can inspect
    what the projection handlers would send to the database.
    """

    def __init__(self, statements: list) -> None:
        self._statements = statements

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc_info):
        return False

    def begin(self):
        return self  # reused as the ``async with session.begin()`` CM

    async def execute(self, statement):
        self._statements.append(statement)


class _FakeSessionFactory:
    def __init__(self) -> None:
        self.statements: list = []

    def __call__(self) -> _FakeSession:
        return _FakeSession(self.statements)


class _RecordingBus:
    """Captures subscribe() calls made by SimulationReadModel.register."""

    def __init__(self) -> None:
        self.subscriptions: list[tuple[str, object]] = []

    def subscribe(self, event_type, handler) -> None:
        self.subscriptions.append((event_type.__name__, handler))


@pytest.fixture()
def factory() -> _FakeSessionFactory:
    return _FakeSessionFactory()


@pytest.fixture()
def read_model(factory) -> SimulationReadModel:
    return SimulationReadModel(factory)


def _params(statement) -> dict:
    """Compile an UPDATE statement and return its bound parameters."""
    return dict(statement.compile().params)


# ---------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------


class TestRegistration:
    def test_register_subscribes_all_lifecycle_projections(self, read_model):
        bus = _RecordingBus()

        read_model.register(bus)

        subscribed_events = {name for name, _ in bus.subscriptions}
        assert subscribed_events == {
            "SimulationCreated",
            "SimulationStarted",
            "SimulationProgressUpdated",
            "SimulationCompleted",
            "SimulationFailed",
            "SimulationCancelled",
        }


# ---------------------------------------------------------------------------
# Projections through a real EventBus (still no database)
# ---------------------------------------------------------------------------


class TestStatusProjections:
    async def _publish(self, factory, read_model, event):
        bus = EventBus()
        read_model.register(bus)
        await bus.publish(event)
        return factory.statements

    async def test_started_projects_running_status(self, factory, read_model):
        sim_id = uuid.uuid4()
        statements = await self._publish(
            factory, read_model, SimulationStarted(simulation_id=sim_id)
        )

        assert len(statements) == 1
        stmt = statements[0]
        assert stmt.table.name == "simulations"
        params = _params(stmt)
        assert params["status"] == "RUNNING"
        assert params["id_1"] == sim_id  # WHERE targets exactly this row

    async def test_completed_projects_status_and_full_progress(
        self, factory, read_model
    ):
        sim_id = uuid.uuid4()
        statements = await self._publish(
            factory,
            read_model,
            SimulationCompleted(simulation_id=sim_id, elapsed_seconds=5.0),
        )

        params = _params(statements[0])
        assert params["status"] == "COMPLETED"
        assert params["progress"] == 1.0

    async def test_failed_projects_failed_status(self, factory, read_model):
        sim_id = uuid.uuid4()
        statements = await self._publish(
            factory,
            read_model,
            SimulationFailed(simulation_id=sim_id, error_message="diverged"),
        )

        params = _params(statements[0])
        assert params["status"] == "FAILED"

    async def test_cancelled_projects_cancelled_status(self, factory, read_model):
        sim_id = uuid.uuid4()
        statements = await self._publish(
            factory, read_model, SimulationCancelled(simulation_id=sim_id)
        )

        params = _params(statements[0])
        assert params["status"] == "CANCELLED"

    async def test_created_event_issues_no_update(self, factory, read_model):
        # Row insertion is the write-side repository's job; the projection
        # only logs SimulationCreated.
        statements = await self._publish(
            factory, read_model, SimulationCreated(simulation_id=uuid.uuid4())
        )

        assert statements == []

    async def test_status_updates_touch_updated_at(self, factory, read_model):
        statements = await self._publish(
            factory, read_model, SimulationStarted(simulation_id=uuid.uuid4())
        )

        params = _params(statements[0])
        assert "updated_at" in params


class TestProgressProjection:
    async def _publish(self, factory, read_model, event):
        bus = EventBus()
        read_model.register(bus)
        await bus.publish(event)
        return factory.statements

    async def test_progress_is_step_over_total(self, factory, read_model):
        sim_id = uuid.uuid4()
        statements = await self._publish(
            factory,
            read_model,
            SimulationProgressUpdated(simulation_id=sim_id, step=3, total_steps=12),
        )

        params = _params(statements[0])
        assert params["current_step"] == 3
        assert params["total_steps"] == 12
        assert params["progress"] == pytest.approx(0.25)
        assert params["id_1"] == sim_id

    async def test_zero_total_steps_projects_zero_progress(
        self, factory, read_model
    ):
        statements = await self._publish(
            factory,
            read_model,
            SimulationProgressUpdated(
                simulation_id=uuid.uuid4(), step=5, total_steps=0
            ),
        )

        params = _params(statements[0])
        assert params["progress"] == 0.0
