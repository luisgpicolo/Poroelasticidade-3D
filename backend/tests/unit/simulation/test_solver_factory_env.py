"""Unit tests: solver backend selection via environment configuration.

Direct evidence for the architectural criterion "the solver adapter can be
swapped at runtime through configuration, without touching the domain or
application layers": ``APP_SOLVER_BACKEND`` alone decides which
``SolverPort`` implementation ``SolverFactory`` returns.
"""

from __future__ import annotations

import pytest

from src.simulation.adapters.analytical_solver import AnalyticalSolverAdapter
from src.simulation.adapters.fenicsx_solver import is_fenicsx_available
from src.simulation.adapters.solver_factory import SolverFactory
from src.simulation.domain.ports import SolverPort

# The FEniCSx adapter is being renamed FEniCSxSolver -> FEniCSxSolverAdapter;
# prefer the new name and fall back to the legacy alias.
try:  # pragma: no cover - import shim
    from src.simulation.adapters.fenicsx_solver import (
        FEniCSxSolverAdapter as FEniCSxAdapter,
    )
except ImportError:  # pragma: no cover - pre-rename fallback
    from src.simulation.adapters.fenicsx_solver import FEniCSxSolver as FEniCSxAdapter


class TestEnvironmentDrivenSelection:
    def test_env_analytical_returns_analytical_adapter(self, monkeypatch):
        monkeypatch.setenv("APP_SOLVER_BACKEND", "analytical")

        solver = SolverFactory.create()

        assert isinstance(solver, AnalyticalSolverAdapter)
        assert isinstance(solver, SolverPort)

    def test_env_value_is_case_insensitive(self, monkeypatch):
        monkeypatch.setenv("APP_SOLVER_BACKEND", "ANALYTICAL")

        solver = SolverFactory.create()

        assert isinstance(solver, AnalyticalSolverAdapter)

    @pytest.mark.skipif(
        is_fenicsx_available(),
        reason="FEniCSx installed: explicit 'fenicsx' request would succeed",
    )
    def test_env_fenicsx_without_stack_raises_runtime_error(self, monkeypatch):
        monkeypatch.setenv("APP_SOLVER_BACKEND", "fenicsx")

        with pytest.raises(RuntimeError, match="fenicsx"):
            SolverFactory.create()

    @pytest.mark.skipif(
        not is_fenicsx_available(),
        reason="FEniCSx not installed",
    )
    def test_env_fenicsx_with_stack_returns_fem_adapter(self, monkeypatch):
        monkeypatch.setenv("APP_SOLVER_BACKEND", "fenicsx")

        solver = SolverFactory.create()

        assert isinstance(solver, FEniCSxAdapter)

    def test_env_auto_resolves_to_available_backend(self, monkeypatch):
        monkeypatch.setenv("APP_SOLVER_BACKEND", "auto")

        if is_fenicsx_available():
            assert isinstance(SolverFactory.create(), FEniCSxAdapter)
        else:
            with pytest.raises(RuntimeError, match="not installed"):
                SolverFactory.create()

    def test_default_without_env_is_auto(self, monkeypatch):
        monkeypatch.delenv("APP_SOLVER_BACKEND", raising=False)

        if is_fenicsx_available():
            assert isinstance(SolverFactory.create(), SolverPort)
        else:
            with pytest.raises(RuntimeError, match="not installed"):
                SolverFactory.create()

    def test_env_unknown_backend_raises_value_error(self, monkeypatch):
        monkeypatch.setenv("APP_SOLVER_BACKEND", "quantum")

        with pytest.raises(ValueError, match="quantum"):
            SolverFactory.create()

    def test_explicit_parameter_overrides_environment(self, monkeypatch):
        # Even with the env pointing elsewhere, an explicit argument wins.
        monkeypatch.setenv("APP_SOLVER_BACKEND", "fenicsx")

        solver = SolverFactory.create(solver_type="analytical")

        assert isinstance(solver, AnalyticalSolverAdapter)

    def test_swap_via_env_between_calls(self, monkeypatch):
        """Two consecutive calls with different env values return different
        adapters — the runtime-configuration swap the TCC criterion asks for."""
        monkeypatch.setenv("APP_SOLVER_BACKEND", "analytical")
        first = SolverFactory.create()

        monkeypatch.setenv("APP_SOLVER_BACKEND", "auto")
        assert isinstance(first, AnalyticalSolverAdapter)
        if is_fenicsx_available():
            assert isinstance(SolverFactory.create(), FEniCSxAdapter)
        else:
            with pytest.raises(RuntimeError, match="not installed"):
                SolverFactory.create()
