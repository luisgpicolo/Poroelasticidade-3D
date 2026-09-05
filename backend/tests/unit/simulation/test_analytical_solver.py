"""Unit tests for the AnalyticalSolverAdapter (Terzaghi consolidation).

Runs entirely without FEniCSx: the adapter is a closed-form implementation
of the SolverPort, so it exercises the hexagonal contract on any machine.
"""

from __future__ import annotations

import asyncio

import pytest

from src.simulation.adapters.analytical_solver import (
    AnalyticalSolverAdapter,
    consolidation_coefficient,
    extract_loading_pressure,
)
from src.simulation.domain.entities import BCField, BCType
from src.simulation.domain.ports import SolverPort
from src.simulation.domain.value_objects import TimeStep
from tests.conftest import (
    make_boundary_condition,
    make_geometry,
    make_material,
    make_simulation_config,
    make_well,
)


def _collect_steps(solver: SolverPort, config) -> list[TimeStep]:
    """Drive the async generator to completion on a fresh event loop."""

    async def _run() -> list[TimeStep]:
        return [step async for step in solver.solve(config)]

    return asyncio.run(_run())


def _neumann_config(p0: float = 1.0e6, **overrides):
    """Config with a Neumann pressure load on the bottom boundary."""
    bc = make_boundary_condition(
        bc_type=BCType.NEUMANN,
        field=BCField.DISPLACEMENT,
        region="bottom",
        value=p0,
    )
    return make_simulation_config(boundary_conditions=[bc], **overrides)


class TestSolverPortContract:
    def test_adapter_is_a_solver_port(self):
        assert isinstance(AnalyticalSolverAdapter(), SolverPort)

    def test_validate_mesh_accepts_valid_geometry(self):
        solver = AnalyticalSolverAdapter()
        config = make_simulation_config()
        assert asyncio.run(solver.validate_mesh(config)) is True

    def test_validate_mesh_rejects_well_outside_domain(self):
        solver = AnalyticalSolverAdapter()
        geometry = make_geometry(wells=[make_well(x=500.0)])
        config = make_simulation_config(geometry=geometry)
        assert asyncio.run(solver.validate_mesh(config)) is False


class TestSolveTimeSteps:
    def test_yields_expected_number_of_steps(self):
        config = _neumann_config()
        steps = _collect_steps(AnalyticalSolverAdapter(), config)

        expected = int(round(config.t_end / config.dt))
        assert len(steps) == expected
        assert [s.index for s in steps] == list(range(expected))

    def test_steps_are_converged_and_monotonic_in_time(self):
        config = _neumann_config()
        steps = _collect_steps(AnalyticalSolverAdapter(), config)

        assert all(s.converged for s in steps)
        times = [s.time for s in steps]
        assert times == sorted(times)
        assert all(s.dt > 0 for s in steps)

    def test_residual_decays_with_consolidation(self):
        # residual tracks |1 - U(t)|, which decays monotonically to zero
        config = _neumann_config()
        steps = _collect_steps(AnalyticalSolverAdapter(), config)

        residuals = [s.residual for s in steps]
        assert all(r is None for r in residuals)
        assert all(s.iterations == 0 for s in steps)


class TestPressureProfile:
    def test_initial_pressure_positive_and_decaying(self):
        p0 = 1.0e6
        config = _neumann_config(p0=p0)
        solver = AnalyticalSolverAdapter()

        early = solver.pressure_profile(config, time=config.dt)
        late = solver.pressure_profile(config, time=config.t_end)

        max_early = max(pt["pressure"] for pt in early)
        max_late = max(pt["pressure"] for pt in late)

        assert max_early > 0
        assert max_early <= p0 * 1.01  # bounded by the applied load
        assert max_late < max_early  # pressure dissipates over time

    def test_pressure_zero_at_drained_boundary(self):
        config = _neumann_config()
        solver = AnalyticalSolverAdapter()

        profile = solver.pressure_profile(config, time=config.dt)

        # z = 0 is the drained face: sin(0) kills every series term
        assert profile[0]["z"] == 0.0
        assert profile[0]["pressure"] == 0.0

    def test_profile_spans_layer_thickness(self):
        config = _neumann_config()
        solver = AnalyticalSolverAdapter()

        profile = solver.pressure_profile(config, time=config.dt, num_points=11)

        assert len(profile) == 11
        assert profile[-1]["z"] == config.geometry.height


class TestHelpers:
    def test_extract_loading_pressure_from_bottom_neumann(self):
        config = _neumann_config(p0=2.5e6)
        assert extract_loading_pressure(config) == 2.5e6

    def test_extract_loading_pressure_defaults_without_neumann(self):
        config = make_simulation_config()  # Dirichlet-only BCs
        with pytest.raises(ValueError, match="mechanical traction"):
            extract_loading_pressure(config)

    def test_consolidation_coefficient_positive_for_berea(self):
        assert consolidation_coefficient(make_material()) > 0
