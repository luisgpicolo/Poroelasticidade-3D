"""Unit tests for Simulation FSM transitions and validation."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from src.simulation.domain.entities import (
    Simulation,
    SimulationConfig,
    SimulationStatus,
)
from tests.conftest import make_simulation, make_simulation_config


class TestSimulationFSM:
    """Test the finite state machine transitions on the Simulation aggregate."""

    def test_initial_state_is_pending(self):
        sim = make_simulation()
        assert sim.status == SimulationStatus.PENDING
        assert sim.progress == 0.0
        assert sim.current_step == 0
        assert sim.total_steps == 0

    def test_pending_to_meshing(self):
        sim = make_simulation()
        sim.mark_meshing()
        assert sim.status == SimulationStatus.MESHING

    def test_meshing_to_running(self):
        sim = make_simulation()
        sim.mark_meshing()
        sim.mark_running(total_steps=50)
        assert sim.status == SimulationStatus.RUNNING
        assert sim.total_steps == 50

    def test_running_advance_step(self):
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.advance_step(3)
        assert sim.current_step == 3
        assert sim.progress == pytest.approx(0.3)

    def test_running_to_completed(self):
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        for i in range(1, 11):
            sim.advance_step(i)
        sim.mark_completed()
        assert sim.status == SimulationStatus.COMPLETED
        assert sim.progress == 1.0

    def test_running_to_failed(self):
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.advance_step(5)
        sim.mark_failed()
        assert sim.status == SimulationStatus.FAILED
        assert sim.progress == pytest.approx(0.5)

    def test_running_to_cancelled(self):
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.advance_step(2)
        sim.mark_cancelled()
        assert sim.status == SimulationStatus.CANCELLED

    def test_pending_to_failed(self):
        sim = make_simulation()
        sim.mark_failed()
        assert sim.status == SimulationStatus.FAILED

    def test_pending_to_cancelled(self):
        sim = make_simulation()
        sim.mark_cancelled()
        assert sim.status == SimulationStatus.CANCELLED

    def test_updated_at_changes_on_transition(self):
        sim = make_simulation()
        initial_updated = sim.updated_at
        sim.mark_meshing()
        assert sim.updated_at >= initial_updated


class TestSimulationValidation:
    """Test validation rules on Simulation creation."""

    def test_empty_name_rejected(self):
        with pytest.raises(ValidationError, match="must not be empty"):
            make_simulation(name="   ")

    def test_name_is_stripped(self):
        sim = make_simulation(name="  My Sim  ")
        assert sim.name == "My Sim"

    def test_id_is_uuid4(self):
        sim = make_simulation()
        assert isinstance(sim.id, uuid.UUID)
        assert sim.id.version == 4

    def test_created_at_is_utc(self):
        sim = make_simulation()
        assert sim.created_at.tzinfo is not None

    def test_progress_must_be_in_range(self):
        with pytest.raises(ValidationError):
            make_simulation(progress=1.5)

    def test_config_dt_exceeds_t_end_rejected(self):
        with pytest.raises(ValidationError, match="dt.*must be <= t_end"):
            make_simulation_config(dt=100_000.0, t_end=3600.0)

    def test_config_mesh_refinement_max_10(self):
        with pytest.raises(ValidationError):
            make_simulation_config(mesh_refinement=11)

    def test_config_mesh_refinement_min_1(self):
        with pytest.raises(ValidationError):
            make_simulation_config(mesh_refinement=0)
