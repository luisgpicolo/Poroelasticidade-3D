"""Unit tests for the SolverFactory (Factory + Strategy pattern).

These tests run without FEniCSx installed: "auto" must resolve to the
analytical strategy, and an explicit "fenicsx" request must fail loudly
instead of silently degrading.
"""

from __future__ import annotations

import pytest

from src.simulation.adapters.analytical_solver import AnalyticalSolverAdapter
from src.simulation.adapters.fenicsx_solver import FEniCSxSolver, is_fenicsx_available
from src.simulation.adapters.solver_factory import (
    SOLVER_ANALYTICAL,
    SOLVER_AUTO,
    SOLVER_FENICSX,
    SolverFactory,
)
from src.simulation.domain.ports import SolverPort


class TestExplicitSelection:
    def test_analytical_returns_analytical_adapter(self):
        solver = SolverFactory.create(SOLVER_ANALYTICAL)
        assert isinstance(solver, AnalyticalSolverAdapter)

    def test_selection_is_case_insensitive(self):
        solver = SolverFactory.create("ANALYTICAL")
        assert isinstance(solver, AnalyticalSolverAdapter)

    def test_unknown_backend_raises_value_error(self):
        with pytest.raises(ValueError, match="Unknown solver backend"):
            SolverFactory.create("quantum")

    def test_fenicsx_matches_availability(self):
        if is_fenicsx_available():
            solver = SolverFactory.create(SOLVER_FENICSX)
            assert isinstance(solver, FEniCSxSolver)
        else:
            with pytest.raises(RuntimeError, match="not installed"):
                SolverFactory.create(SOLVER_FENICSX)


class TestAutoSelection:
    def test_auto_resolves_by_availability(self):
        solver = SolverFactory.create(SOLVER_AUTO)
        if is_fenicsx_available():
            assert isinstance(solver, FEniCSxSolver)
        else:
            assert isinstance(solver, AnalyticalSolverAdapter)

    def test_auto_without_fenicsx_falls_back_to_analytical(self):
        if is_fenicsx_available():
            pytest.skip("FEniCSx installed; fallback path not exercised")
        assert isinstance(SolverFactory.create(SOLVER_AUTO), AnalyticalSolverAdapter)


class TestPortContract:
    def test_created_solver_satisfies_solver_port(self):
        solver = SolverFactory.create(SOLVER_ANALYTICAL)
        assert isinstance(solver, SolverPort)

    def test_default_uses_configured_backend(self):
        # AppSettings.solver_backend defaults to "auto"
        solver = SolverFactory.create()
        assert isinstance(solver, SolverPort)
