"""Unit tests for ARIMA fitting and forecasting (time_series_analysis)."""

from __future__ import annotations

import math

import numpy as np
import pytest

# Guard against import failures
try:
    from solver.time_series_analysis import (
        _np_exp_curve_fit,
        _np_linregress,
        _simple_knee,
        curve_fit_exp,
        linregress_fn,
    )
    _HAS_TIME_SERIES = True
except (ImportError, SystemExit):
    _HAS_TIME_SERIES = False

pytestmark = pytest.mark.skipif(
    not _HAS_TIME_SERIES,
    reason="solver.time_series_analysis not importable",
)


class TestLinearRegression:
    """Test linear regression functions."""

    def test_perfect_linear_fit(self):
        x = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
        y = 2.0 * x + 3.0
        slope, intercept, r_value = linregress_fn(x, y)
        assert slope == pytest.approx(2.0, abs=1e-10)
        assert intercept == pytest.approx(3.0, abs=1e-10)
        assert abs(r_value) == pytest.approx(1.0, abs=1e-10)

    def test_negative_slope(self):
        x = np.array([1.0, 2.0, 3.0, 4.0])
        y = -1.5 * x + 10.0
        slope, intercept, r_value = linregress_fn(x, y)
        assert slope == pytest.approx(-1.5, abs=1e-10)
        assert r_value < 0

    def test_zero_slope(self):
        x = np.array([1.0, 2.0, 3.0, 4.0])
        y = np.array([5.0, 5.0, 5.0, 5.0])
        slope, _, _ = linregress_fn(x, y)
        assert slope == pytest.approx(0.0, abs=1e-10)


class TestNumpyLinregress:
    """Test the pure-numpy fallback."""

    def test_matches_main_for_simple_case(self):
        x = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
        y = 3.0 * x + 1.0
        slope, intercept, r_value = _np_linregress(x, y)
        assert slope == pytest.approx(3.0, abs=1e-8)
        assert intercept == pytest.approx(1.0, abs=1e-8)

    def test_constant_x_returns_zero(self):
        x = np.array([1.0, 1.0, 1.0])
        y = np.array([2.0, 3.0, 4.0])
        slope, _, _ = _np_linregress(x, y)
        assert slope == 0.0


class TestExponentialFit:
    """Test exponential decay curve fitting."""

    def test_fit_known_decay(self):
        """Fit p(t) = 1000 * exp(-t/2) and recover p0 ~ 1000, tau ~ 2."""
        t = np.linspace(0.1, 10.0, 50)
        p = 1000.0 * np.exp(-t / 2.0)

        p0, tau = curve_fit_exp(t, p)
        assert p0 == pytest.approx(1000.0, rel=0.05)
        assert tau == pytest.approx(2.0, rel=0.05)

    def test_fit_with_noise(self):
        """Fit should be reasonable even with moderate noise."""
        rng = np.random.default_rng(42)
        t = np.linspace(0.1, 10.0, 100)
        p_true = 500.0 * np.exp(-t / 3.0)
        p_noisy = p_true + rng.normal(0, 5, size=len(t))
        p_noisy = np.maximum(p_noisy, 1e-6)  # keep positive

        p0, tau = curve_fit_exp(t, p_noisy)
        assert p0 == pytest.approx(500.0, rel=0.2)
        assert tau == pytest.approx(3.0, rel=0.2)


class TestNumpyExpCurveFit:
    """Test the pure-numpy exponential fit fallback."""

    def test_fit_simple_decay(self):
        t = np.linspace(0.1, 10.0, 50)
        p = 200.0 * np.exp(-t / 5.0)

        p0, tau = _np_exp_curve_fit(t, p)
        assert p0 == pytest.approx(200.0, rel=0.1)
        assert tau == pytest.approx(5.0, rel=0.1)

    def test_raises_for_all_zero(self):
        t = np.array([1.0, 2.0, 3.0])
        p = np.array([0.0, 0.0, 0.0])
        with pytest.raises(ValueError, match="Not enough positive"):
            _np_exp_curve_fit(t, p)


class TestSimpleKnee:
    """Test the fallback knee detection."""

    def test_detects_knee_in_step_function(self):
        """A step function should have a clear knee at the step."""
        values = [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0]
        times = list(range(len(values)))
        knees = _simple_knee(times, values)
        assert len(knees) == 1
        # The knee should be near the step
        assert 2 <= knees[0] <= 5

    def test_no_knee_in_constant(self):
        """Constant signal should still return a result (argmax of zero array)."""
        values = [1.0, 1.0, 1.0, 1.0, 1.0]
        times = list(range(len(values)))
        knees = _simple_knee(times, values)
        assert isinstance(knees, list)

    def test_too_short_series_returns_empty(self):
        values = [1.0, 2.0, 3.0]
        times = [0.0, 1.0, 2.0]
        knees = _simple_knee(times, values)
        assert knees == []


class TestARIMAAnalysis:
    """Test ARIMA fitting (if statsmodels available)."""

    def test_arima_on_synthetic_pressure_decay(self):
        """ARIMA should fit a decaying pressure series without crashing."""
        try:
            from solver.time_series_analysis import _arima_analysis
        except (ImportError, AttributeError):
            pytest.skip("ARIMA analysis not available")

        times = list(np.linspace(0.1, 10.0, 30))
        pressure = [1e6 * math.exp(-t / 3.0) for t in times]

        result = _arima_analysis(times, pressure, n_forecast=5)

        assert "order" in result
        assert "forecast" in result
        assert "fitted_values" in result

        if result["order"] is not None:
            assert len(result["order"]) == 3  # (p, d, q)
            assert len(result["forecast"]) == 5
            assert len(result["forecast_times"]) == 5
