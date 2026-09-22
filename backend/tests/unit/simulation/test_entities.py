"""Unit tests for the Simulation bounded-context domain entities."""

from __future__ import annotations

import uuid

import pytest
from pydantic import ValidationError

from src.simulation.domain.entities import (
    BCField,
    BCType,
    SimulationStatus,
)

# -- helpers imported from conftest via sys.path --------------------------
from tests.conftest import (
    make_boundary_condition,
    make_geometry,
    make_material,
    make_simulation,
    make_simulation_config,
    make_well,
)

# =========================================================================
# Material
# =========================================================================

class TestMaterial:
    def test_valid_material(self) -> None:
        mat = make_material()
        assert mat.name == "Test Sandstone"
        assert mat.E > 0
        assert 0 < mat.nu < 0.5

    def test_invalid_poisson_ratio_raises(self) -> None:
        with pytest.raises(ValidationError):
            make_material(nu=0.5)

    def test_invalid_negative_youngs_modulus(self) -> None:
        with pytest.raises(ValidationError):
            make_material(E=-1.0)

    def test_invalid_porosity_out_of_range(self) -> None:
        with pytest.raises(ValidationError):
            make_material(porosity=1.0)

    def test_invalid_biot_coefficient_above_one(self) -> None:
        with pytest.raises(ValidationError):
            make_material(biot_coefficient=1.5)


# =========================================================================
# Well
# =========================================================================

class TestWell:
    def test_valid_well(self) -> None:
        well = make_well()
        assert well.radius > 0

    def test_negative_flow_rate_means_production(self) -> None:
        well = make_well(flow_rate=-0.005)
        assert well.flow_rate < 0

    def test_zero_radius_raises(self) -> None:
        with pytest.raises(ValidationError):
            make_well(radius=0.0)


# =========================================================================
# ReservoirGeometry
# =========================================================================

class TestReservoirGeometry:
    def test_valid_geometry(self) -> None:
        geo = make_geometry()
        assert geo.length == 100.0
        assert geo.wells == []

    def test_geometry_with_wells(self) -> None:
        well = make_well()
        geo = make_geometry(wells=[well])
        assert len(geo.wells) == 1

    def test_invalid_zero_dimension(self) -> None:
        with pytest.raises(ValidationError):
            make_geometry(height=0.0)


# =========================================================================
# BoundaryCondition
# =========================================================================

class TestBoundaryCondition:
    def test_dirichlet_displacement(self) -> None:
        bc = make_boundary_condition()
        assert bc.bc_type == BCType.DIRICHLET
        assert bc.field == BCField.DISPLACEMENT

    def test_neumann_pressure(self) -> None:
        bc = make_boundary_condition(
            bc_type=BCType.NEUMANN,
            field=BCField.PRESSURE,
            value=-1.0e6,
        )
        assert bc.bc_type == BCType.NEUMANN


# =========================================================================
# SimulationConfig
# =========================================================================

class TestSimulationConfig:
    def test_valid_config(self) -> None:
        cfg = make_simulation_config()
        assert cfg.dt <= cfg.t_end
        assert cfg.mesh_refinement >= 1

    def test_dt_exceeds_t_end_raises(self) -> None:
        with pytest.raises(ValidationError, match="dt.*must be <= t_end"):
            make_simulation_config(dt=100_000.0, t_end=3600.0)

    def test_mesh_refinement_out_of_range(self) -> None:
        with pytest.raises(ValidationError):
            make_simulation_config(mesh_refinement=11)


# =========================================================================
# Simulation (aggregate root)
# =========================================================================

class TestSimulation:
    def test_default_status_is_pending(self) -> None:
        sim = make_simulation()
        assert sim.status == SimulationStatus.PENDING
        assert sim.progress == 0.0

    def test_name_must_not_be_empty(self) -> None:
        with pytest.raises(ValidationError, match="must not be empty"):
            make_simulation(name="   ")

    def test_name_is_stripped(self) -> None:
        sim = make_simulation(name="  My Sim  ")
        assert sim.name == "My Sim"

    def test_mark_running(self) -> None:
        sim = make_simulation()
        sim.mark_running(total_steps=100)
        assert sim.status == SimulationStatus.RUNNING
        assert sim.total_steps == 100

    def test_advance_step(self) -> None:
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.advance_step(5)
        assert sim.current_step == 5
        assert sim.progress == pytest.approx(0.5)

    def test_mark_completed(self) -> None:
        sim = make_simulation()
        sim.mark_running(total_steps=10)
        sim.mark_completed()
        assert sim.status == SimulationStatus.COMPLETED
        assert sim.progress == 1.0

    def test_mark_failed(self) -> None:
        sim = make_simulation()
        sim.mark_failed()
        assert sim.status == SimulationStatus.FAILED

    def test_mark_cancelled(self) -> None:
        sim = make_simulation()
        sim.mark_cancelled()
        assert sim.status == SimulationStatus.CANCELLED

    def test_mark_meshing(self) -> None:
        sim = make_simulation()
        sim.mark_meshing()
        assert sim.status == SimulationStatus.MESHING

    def test_id_is_uuid(self) -> None:
        sim = make_simulation()
        assert isinstance(sim.id, uuid.UUID)

    def test_timestamps_are_utc(self) -> None:
        sim = make_simulation()
        assert sim.created_at.tzinfo is not None


class TestSimulationErrorMessage:
    """The failure reason must survive on the aggregate (and be persisted).

    ``GET /simulations/{id}`` reported ``FAILED`` with no cause: the reason
    only existed in the transient WebSocket frame.
    """

    def test_new_simulation_has_no_error_message(self) -> None:
        assert make_simulation().error_message is None

    def test_mark_failed_records_the_reason(self) -> None:
        sim = make_simulation()

        sim.mark_failed(error_message="Unknown BC face 'z_max'")

        assert sim.error_message == "Unknown BC face 'z_max'"

    def test_mark_failed_without_a_reason_stays_empty(self) -> None:
        sim = make_simulation()

        sim.mark_failed()

        assert sim.error_message is None

    def test_mark_cancelled_records_the_reason(self) -> None:
        sim = make_simulation()

        sim.mark_cancelled(reason="User requested cancellation")

        assert sim.error_message == "User requested cancellation"

    def test_replaying_a_failure_event_restores_the_reason(self) -> None:
        from src.simulation.domain.events import SimulationFailed

        sim = make_simulation()

        sim.apply_event(SimulationFailed(simulation_id=sim.id, error_message="PETSc diverged"))

        assert sim.status == SimulationStatus.FAILED
        assert sim.error_message == "PETSc diverged"
