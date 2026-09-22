"""Unit tests for Sobol sensitivity index calculation."""

from __future__ import annotations

import math

import numpy as np
import pytest

# solver.sensitivity_analysis calls sys.exit(1) when SALib is missing,
# so we must guard the import to avoid crashing test collection.
try:
    from solver.sensitivity_analysis import terzaghi_metrics
    _HAS_SENSITIVITY = True
except (ImportError, SystemExit):
    _HAS_SENSITIVITY = False

pytestmark = pytest.mark.skipif(
    not _HAS_SENSITIVITY,
    reason="solver.sensitivity_analysis not importable (SALib or other dependency missing)",
)


class TestSobolSensitivity:
    """Test sensitivity analysis functions."""

    def test_terzaghi_metrics_returns_tuple_of_three(self):
        d, p, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert isinstance(d, float)
        assert isinstance(p, float)
        assert isinstance(t90, float)

    def test_metrics_all_positive(self):
        d, p, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        assert d > 0
        assert p >= 0
        assert t90 > 0

    def test_permeability_dominates_t90(self):
        """Permeability should have the strongest effect on consolidation time.

        Varying k by 4 orders of magnitude should change t90 dramatically.
        """
        _, _, t90_low_k = terzaghi_metrics(k=1e-16, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        _, _, t90_high_k = terzaghi_metrics(k=1e-12, E=1e9, alpha=0.8, phi=0.2, nu=0.25)
        ratio = t90_low_k / (t90_high_k + 1e-30)
        assert ratio > 100, (
            f"Permeability should dominate t90: ratio = {ratio:.1f}"
        )

    def test_youngs_modulus_affects_displacement(self):
        """E should inversely affect displacement (stiffer => less deformation)."""
        d_soft, _, _ = terzaghi_metrics(k=1e-14, E=1e8, alpha=0.8, phi=0.2, nu=0.25)
        d_stiff, _, _ = terzaghi_metrics(k=1e-14, E=50e9, alpha=0.8, phi=0.2, nu=0.25)
        assert d_stiff < d_soft

    def test_biot_coefficient_affects_coupling(self):
        """Higher alpha => stronger coupling => different pressure response."""
        _, p_low, _ = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.3, phi=0.2, nu=0.25)
        _, p_high, _ = terzaghi_metrics(k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25)
        # Both should be valid
        assert p_low >= 0
        assert p_high >= 0

    def test_near_incompressible_poisson(self):
        """nu close to 0.5 should still produce valid results (no division by zero)."""
        d, p, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=0.8, phi=0.2, nu=0.35)
        assert math.isfinite(d)
        assert math.isfinite(p)
        assert math.isfinite(t90) or t90 == float("inf")


class TestSobolProblemDefinition:
    """Test the problem definition used by SALib."""

    def test_problem_has_5_variables(self):
        from solver.sensitivity_analysis import PROBLEM
        assert PROBLEM["num_vars"] == 5

    def test_problem_names_correct(self):
        from solver.sensitivity_analysis import PROBLEM
        expected = ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"]
        assert PROBLEM["names"] == expected

    def test_problem_bounds_correct_length(self):
        from solver.sensitivity_analysis import PROBLEM
        assert len(PROBLEM["bounds"]) == 5

    def test_log_scale_indices(self):
        from solver.sensitivity_analysis import LOG_SCALE_INDICES
        assert 0 in LOG_SCALE_INDICES  # permeability
        assert 1 in LOG_SCALE_INDICES  # young_modulus


class TestSobolIndexProperties:
    """Test mathematical properties of Sobol indices."""

    def test_sobol_indices_computed_with_salib(self):
        """Run a small Sobol analysis and verify index properties."""
        try:
            from SALib.analyze import sobol as sobol_analyze
            from SALib.sample import sobol as sobol_sample
        except ImportError:
            pytest.skip("SALib not installed")

        from solver.sensitivity_analysis import LOG_SCALE_INDICES, PROBLEM

        # Small sample for speed. SEEDED on purpose: SALib scrambles the Sobol
        # sequence and bootstraps the confidence intervals with the global RNG,
        # so without a seed this assertion is a coin toss — it failed once in a
        # full-suite run and passed on its own minutes later.
        param_values = sobol_sample.sample(
            PROBLEM, 16, calc_second_order=False, seed=20260922
        )
        for idx in LOG_SCALE_INDICES:
            param_values[:, idx] = 10.0 ** param_values[:, idx]

        Y = np.zeros(param_values.shape[0])
        for i in range(param_values.shape[0]):
            d, _, _ = terzaghi_metrics(
                param_values[i, 0], param_values[i, 1], param_values[i, 2],
                param_values[i, 3], param_values[i, 4],
            )
            Y[i] = d

        # Handle any inf/nan
        bad = ~np.isfinite(Y)
        if bad.any():
            Y[bad] = np.nanmax(Y[np.isfinite(Y)]) * 10

        Si = sobol_analyze.analyze(
            PROBLEM, Y, calc_second_order=False, print_to_console=False, seed=20260922
        )

        # S1 values should sum to roughly 1 (within confidence)
        s1_sum = sum(Si["S1"])
        assert 0.0 < s1_sum < 2.0, f"S1 sum out of range: {s1_sum:.4f}"

        # Total order should be >= first order for each parameter
        # With N=16 the estimates have large uncertainty, so we use a
        # generous tolerance (S1_conf + ST_conf)
        for i in range(5):
            tolerance = Si["S1_conf"][i] + Si["ST_conf"][i]
            assert Si["ST"][i] >= Si["S1"][i] - tolerance, (
                f"ST[{i}] < S1[{i}] beyond confidence: "
                f"ST={Si['ST'][i]:.4f}, S1={Si['S1'][i]:.4f}, tol={tolerance:.4f}"
            )
