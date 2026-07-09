"""Unit tests for domain event emission by the Simulation aggregate root.

Verifies the event-sourcing contract of the aggregate (TCC architectural
validation): every state transition records the correct event type with
the correct payload, events are collected in order, and ``collect_events``
drains the pending list exactly once. No external infrastructure is used.
"""

from __future__ import annotations

import uuid

import pytest

from src.simulation.domain.entities import Simulation, SimulationStatus
from src.simulation.domain.events import (
    SIMULATION_EVENT_REGISTRY,
    BoundaryConditionsApplied,
    MeshGenerated,
    SimulationCancelled,
    SimulationCompleted,
    SimulationCreated,
    SimulationFailed,
    SimulationProgressUpdated,
    SimulationStarted,
    SolverStepCompleted,
)
from tests.conftest import make_simulation_config


class TestCreateEmitsSimulationCreated:
    def test_create_records_simulation_created(self):
        config = make_simulation_config()
        user_id = uuid.uuid4()

        sim = Simulation.create("My Sim", config, user_id=user_id)

        events = sim.pending_events
        assert len(events) == 1
        event = events[0]
        assert isinstance(event, SimulationCreated)
        assert event.simulation_id == sim.id
        assert event.user_id == user_id
        assert event.config == config.model_dump()

    def test_create_increments_version(self):
        sim = Simulation.create("My Sim", make_simulation_config())
        assert sim.version == 1

    def test_plain_constructor_records_no_events(self):
        sim = make_simulation_config()
        aggregate = Simulation(name="No Events", config=sim)
        assert aggregate.pending_events == []
        assert aggregate.version == 0


class TestLifecycleTransitions:
    def test_start_emits_simulation_started(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=24, solver_type="analytical")

        event = sim.pending_events[-1]
        assert isinstance(event, SimulationStarted)
        assert event.simulation_id == sim.id
        assert event.solver_type == "analytical"
        assert sim.status == SimulationStatus.RUNNING
        assert sim.total_steps == 24

    def test_advance_step_emits_progress_updated(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=10)
        sim.advance_step(5, convergence_info={"residual": 1e-9})

        event = sim.pending_events[-1]
        assert isinstance(event, SimulationProgressUpdated)
        assert event.step == 5
        assert event.total_steps == 10
        assert event.convergence_info == {"residual": 1e-9}
        assert sim.progress == pytest.approx(0.5)

    def test_record_solver_step_emits_solver_step_completed(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=10)
        sim.record_solver_step(step=3, time=10800.0, residual_norm=2.5e-8)

        event = sim.pending_events[-1]
        assert isinstance(event, SolverStepCompleted)
        assert event.step == 3
        assert event.time == pytest.approx(10800.0)
        assert event.residual_norm == pytest.approx(2.5e-8)

    def test_record_mesh_generated_payload(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.record_mesh_generated(
            element_type="hexahedron", num_elements=512, num_nodes=729
        )

        event = sim.pending_events[-1]
        assert isinstance(event, MeshGenerated)
        assert event.element_type == "hexahedron"
        assert event.num_elements == 512
        assert event.num_nodes == 729

    def test_record_boundary_conditions_applied_payload(self):
        sim = Simulation.create("Sim", make_simulation_config())
        conditions = [{"bc_type": "DIRICHLET", "region": "top", "value": 0.0}]
        sim.record_boundary_conditions_applied(conditions)

        event = sim.pending_events[-1]
        assert isinstance(event, BoundaryConditionsApplied)
        assert event.conditions == conditions

    def test_mark_completed_emits_simulation_completed(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=10)
        sim.mark_completed(elapsed_seconds=42.5, result_summary={"max_p": 1e6})

        event = sim.pending_events[-1]
        assert isinstance(event, SimulationCompleted)
        assert event.elapsed_seconds == pytest.approx(42.5)
        assert event.result_summary == {"max_p": 1e6}
        assert sim.status == SimulationStatus.COMPLETED
        assert sim.progress == pytest.approx(1.0)

    def test_mark_failed_emits_simulation_failed(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=10)
        sim.mark_failed(error_message="solver diverged", step=7)

        event = sim.pending_events[-1]
        assert isinstance(event, SimulationFailed)
        assert event.error_message == "solver diverged"
        assert event.step == 7
        assert sim.status == SimulationStatus.FAILED

    def test_mark_cancelled_emits_simulation_cancelled(self):
        sim = Simulation.create("Sim", make_simulation_config())
        user_id = uuid.uuid4()
        sim.mark_cancelled(user_id=user_id, reason="user request")

        event = sim.pending_events[-1]
        assert isinstance(event, SimulationCancelled)
        assert event.user_id == user_id
        assert event.reason == "user request"
        assert sim.status == SimulationStatus.CANCELLED


class TestEventOrderingAndCollection:
    def test_full_lifecycle_event_order(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=2)
        sim.advance_step(1)
        sim.advance_step(2)
        sim.mark_completed(elapsed_seconds=1.0)

        event_types = [type(e).__name__ for e in sim.pending_events]
        assert event_types == [
            "SimulationCreated",
            "SimulationStarted",
            "SimulationProgressUpdated",
            "SimulationProgressUpdated",
            "SimulationCompleted",
        ]
        assert sim.version == 5

    def test_collect_events_drains_pending_list(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=1)

        first = sim.collect_events()
        assert len(first) == 2
        # A second collect must be idempotent: nothing left to publish.
        assert sim.collect_events() == []
        assert sim.pending_events == []

    def test_collect_events_returns_detached_copy(self):
        sim = Simulation.create("Sim", make_simulation_config())
        events = sim.collect_events()
        events.append("garbage")  # mutating the returned list is safe
        assert sim.pending_events == []

    def test_pending_events_property_is_a_copy(self):
        sim = Simulation.create("Sim", make_simulation_config())
        view = sim.pending_events
        view.clear()
        assert len(sim.pending_events) == 1

    def test_all_emitted_events_are_registered_for_deserialisation(self):
        """Every event the aggregate can emit must be in the registry used
        by the EventBus replay / Redis subscriber to rebuild typed events."""
        sim = Simulation.create("Sim", make_simulation_config())
        sim.record_mesh_generated()
        sim.record_boundary_conditions_applied([])
        sim.start(total_steps=2)
        sim.advance_step(1)
        sim.record_solver_step(1, 1.0, 1e-9)
        sim.mark_completed()

        for event in sim.collect_events():
            assert type(event).__name__ in SIMULATION_EVENT_REGISTRY


class TestInvalidTransitions:
    def test_start_from_running_raises_and_records_nothing(self):
        sim = Simulation.create("Sim", make_simulation_config())
        sim.start(total_steps=1)
        n_events = len(sim.pending_events)

        with pytest.raises(ValueError, match="Cannot transition"):
            sim.start(total_steps=1)

        assert len(sim.pending_events) == n_events

    def test_advance_step_requires_running_status(self):
        sim = Simulation.create("Sim", make_simulation_config())
        with pytest.raises(ValueError, match="Cannot transition"):
            sim.advance_step(1)

    def test_record_solver_step_requires_running_status(self):
        sim = Simulation.create("Sim", make_simulation_config())
        with pytest.raises(ValueError, match="Cannot transition"):
            sim.record_solver_step(1, 1.0, 1e-9)


class TestEventSourcingReplay:
    def test_replay_rebuilds_state_without_new_events(self):
        source = Simulation.create("Sim", make_simulation_config())
        source.start(total_steps=4, solver_type="analytical")
        source.advance_step(2)
        source.mark_completed(elapsed_seconds=3.0)
        events = source.collect_events()

        replica = Simulation(name="Sim", config=source.config)
        for event in events:
            replica.apply_event(event)

        assert replica.id == source.id
        assert replica.status == SimulationStatus.COMPLETED
        assert replica.progress == pytest.approx(1.0)
        assert replica.version == len(events)
        assert replica.pending_events == []
