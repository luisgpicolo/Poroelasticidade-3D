"""Unit tests for Optuna-based optimization study creation and results."""

from __future__ import annotations

import math
import sys

import pytest

# solver.optimization calls sys.exit(1) when optuna is not installed,
# so we must guard the import to avoid crashing test collection.
try:
    from solver.optimization import terzaghi_metrics, suggest_params, PARAM_RANGES, LOG_SCALE_PARAMS
    _HAS_OPTIMIZATION = True
except (ImportError, SystemExit):
    _HAS_OPTIMIZATION = False

pytestmark = pytest.mark.skipif(
    not _HAS_OPTIMIZATION,
    reason="solver.optimization not importable (optuna or other dependency missing)",
)


class TestTerzaghiOptimizationMetrics:
    """Test the Terzaghi metrics function used in optimization."""

    def test_returns_two_values(self):
        d, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert isinstance(d, float)
        assert isinstance(t90, float)

    def test_displacement_positive(self):
        d, _ = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert d > 0

    def test_t90_positive(self):
        _, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert t90 > 0

    def test_finite_output_for_valid_input(self):
        d, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert math.isfinite(d)
        # t90 can be very large but should be finite for normal parameters

    def test_extreme_permeability_doesnt_crash(self):
        """Even extreme values should not cause exceptions."""
        d, t90 = terzaghi_metrics(k=1e-20, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert isinstance(d, float)


class TestOptunaStudy:
    """Test Optuna study creation and execution."""

    def test_single_objective_minimize_displacement(self):
        try:
            import optuna
        except ImportError:
            pytest.skip("optuna not installed")

        optuna.logging.set_verbosity(optuna.logging.WARNING)

        def objective(trial):
            params = {}
            for name, (lo, hi) in PARAM_RANGES.items():
                if name in LOG_SCALE_PARAMS:
                    log_val = trial.suggest_float(name, lo, hi)
                    params[name] = 10.0 ** log_val
                else:
                    params[name] = trial.suggest_float(name, lo, hi)

            d, _ = terzaghi_metrics(
                k=params["permeability"],
                E=params["young_modulus"],
                alpha=params["biot_coefficient"],
                phi=params["porosity"],
                nu=params["poisson_ratio"],
            )
            return d if math.isfinite(d) else 1e10

        study = optuna.create_study(direction="minimize")
        study.optimize(objective, n_trials=10, show_progress_bar=False)

        assert len(study.trials) == 10
        assert study.best_value < 1e10
        assert study.best_trial is not None

    def test_multi_objective_pareto(self):
        try:
            import optuna
        except ImportError:
            pytest.skip("optuna not installed")

        optuna.logging.set_verbosity(optuna.logging.WARNING)

        def objective(trial):
            params = {}
            for name, (lo, hi) in PARAM_RANGES.items():
                if name in LOG_SCALE_PARAMS:
                    log_val = trial.suggest_float(name, lo, hi)
                    params[name] = 10.0 ** log_val
                else:
                    params[name] = trial.suggest_float(name, lo, hi)

            d, t90 = terzaghi_metrics(
                k=params["permeability"],
                E=params["young_modulus"],
                alpha=params["biot_coefficient"],
                phi=params["porosity"],
                nu=params["poisson_ratio"],
            )
            return (
                d if math.isfinite(d) else 1e10,
                t90 if math.isfinite(t90) else 0.0,
            )

        study = optuna.create_study(directions=["minimize", "maximize"])
        study.optimize(objective, n_trials=15, show_progress_bar=False)

        assert len(study.trials) == 15
        pareto = study.best_trials
        assert len(pareto) > 0, "No Pareto-optimal solutions found"

    def test_param_ranges_consistency(self):
        """All required parameters must be in PARAM_RANGES."""
        required = {"permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"}
        assert required == set(PARAM_RANGES.keys())

    def test_log_scale_params_subset_of_param_ranges(self):
        assert LOG_SCALE_PARAMS.issubset(set(PARAM_RANGES.keys()))
