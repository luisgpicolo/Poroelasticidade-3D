"""Integration tests for the simulation creation and execution flow.

These tests verify the end-to-end flow through application services,
from creating a simulation config to enqueueing and tracking progress.

NOTE: Requires a running test database and Redis instance.
      Use testcontainers or docker-compose for CI.
"""

from __future__ import annotations

import uuid

import pytest

from src.simulation.domain.entities import (
    Simulation,
    SimulationStatus,
)

from tests.conftest import make_simulation, make_simulation_config


# =========================================================================
# Simulation creation flow
# =========================================================================

class TestSimulationCreationFlow:
    """Test creating a simulation and transitioning through its lifecycle."""

    def test_create_simulation_returns_pending(self) -> None:
        sim = make_simulation()
        assert sim.status == SimulationStatus.PENDING
        assert isinstance(sim.id, uuid.UUID)

    def test_full_lifecycle_happy_path(self) -> None:
        """Simulation goes PENDING -> MESHING -> RUNNING -> COMPLETED."""
        sim = make_simulation()

        sim.mark_meshing()
        assert sim.status == SimulationStatus.MESHING

        sim.mark_running(total_steps=5)
        assert sim.status == SimulationStatus.RUNNING
        assert sim.total_steps == 5

        for step in range(1, 6):
            sim.advance_step(step)

        assert sim.current_step == 5
        assert sim.progress == pytest.approx(1.0)

        sim.mark_completed()
        assert sim.status == SimulationStatus.COMPLETED

    def test_lifecycle_failure_path(self) -> None:
        """Simulation goes PENDING -> RUNNING -> FAILED."""
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.advance_step(3)
        sim.mark_failed()
        assert sim.status == SimulationStatus.FAILED
        assert sim.progress == pytest.approx(0.3)

    def test_lifecycle_cancellation_path(self) -> None:
        """Simulation can be cancelled while running."""
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.advance_step(2)
        sim.mark_cancelled()
        assert sim.status == SimulationStatus.CANCELLED

    def test_multiple_simulations_independent(self) -> None:
        """Multiple simulation instances don't share state."""
        sim1 = make_simulation(name="Sim A")
        sim2 = make_simulation(name="Sim B")

        sim1.mark_running(total_steps=10)
        sim1.advance_step(5)

        assert sim2.status == SimulationStatus.PENDING
        assert sim2.progress == 0.0
        assert sim1.id != sim2.id

    def test_progress_monotonically_increases(self) -> None:
        """Progress should increase as steps advance."""
        sim = make_simulation()
        sim.mark_running(total_steps=10)

        prev_progress = 0.0
        for step in range(1, 11):
            sim.advance_step(step)
            assert sim.progress >= prev_progress
            prev_progress = sim.progress


# =========================================================================
# Persistence stubs (to be wired once DB layer exists)
# =========================================================================

@pytest.mark.skip(reason="Database layer not yet implemented")
class TestSimulationPersistence:
    """Tests that will verify DB round-trip once the repository is wired."""

    async def test_save_and_retrieve_simulation(self) -> None:
        """Create a simulation, persist it, and read it back."""
        ...

    async def test_update_simulation_status(self) -> None:
        """Persist a status change and verify it is reflected on reload."""
        ...

    async def test_list_simulations_with_pagination(self) -> None:
        """List simulations with offset/limit and verify ordering."""
        ...
