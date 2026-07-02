"""
R10 — Real time series analysis on FEniCSx / analytical simulation data.

Loads probe-line results from  backend/solver/results/{simulation_id}.json,
extracts monitoring-point time series (pressure, displacement_z, von_mises),
then runs:
  a) ARIMA forecasting           (statsmodels)
  b) Change-point detection      (ruptures)
  c) Exponential-decay fitting   (scipy.optimize.curve_fit or numpy fallback)
  d) Linear regression on log(p) (scipy.stats.linregress or numpy fallback)

Exports to  backend/solver/results/timeseries_results.json
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import warnings
from pathlib import Path
from typing import Any

import numpy as np

# ------------------------------------------------------------------ #
#  Optional dependencies — graceful fallbacks                        #
# ------------------------------------------------------------------ #

try:
    from scipy.optimize import curve_fit as _scipy_curve_fit
    from scipy.stats import linregress as _scipy_linregress
    HAS_SCIPY = True
except (ImportError, OSError):
    HAS_SCIPY = False

try:
    from statsmodels.tsa.arima.model import ARIMA
    HAS_ARIMA = True
except (ImportError, OSError):
    HAS_ARIMA = False

try:
    from statsmodels.stats.diagnostic import acorr_ljungbox as _ljungbox
    from statsmodels.tsa.statespace.sarimax import SARIMAX as _SARIMAX
    from statsmodels.tsa.stattools import acf as _acf
    from statsmodels.tsa.stattools import pacf as _pacf
    HAS_SARIMAX = True
except (ImportError, OSError):
    HAS_SARIMAX = False

try:
    import ruptures
    HAS_RUPTURES = True
except (ImportError, OSError):
    HAS_RUPTURES = False

warnings.filterwarnings("ignore")

# ------------------------------------------------------------------ #
#  Pure-numpy fallbacks for scipy                                    #
# ------------------------------------------------------------------ #


def _np_linregress(x: np.ndarray, y: np.ndarray):
    """Numpy-only simple linear regression.  Returns (slope, intercept, r_value)."""
    n = len(x)
    sx = np.sum(x)
    sy = np.sum(y)
    sxx = np.sum(x * x)
    sxy = np.sum(x * y)
    syy = np.sum(y * y)
    denom = n * sxx - sx * sx
    if abs(denom) < 1e-30:
        return 0.0, 0.0, 0.0
    slope = float((n * sxy - sx * sy) / denom)
    intercept = float((sy - slope * sx) / n)
    ss_tot = syy - sy * sy / n
    ss_res = syy - intercept * sy - slope * sxy
    r2 = 1.0 - ss_res / ss_tot if abs(ss_tot) > 1e-30 else 0.0
    r_value = float(math.sqrt(max(r2, 0.0)))
    if slope < 0:
        r_value = -r_value
    return slope, intercept, r_value


def _np_exp_curve_fit(
    t: np.ndarray, p: np.ndarray
) -> tuple[float, float]:
    """
    Fit p(t) = p0 * exp(-t / tau) using log-linear regression (numpy only).
    Returns (p0, tau).
    """
    mask = p > 0
    if mask.sum() < 2:
        raise ValueError("Not enough positive values")
    t_pos = t[mask]
    log_p = np.log(p[mask])
    slope, intercept, _ = _np_linregress(t_pos, log_p)
    p0 = float(np.exp(intercept))
    tau = -1.0 / slope if abs(slope) > 1e-30 else 1e30
    return p0, tau


# Unified wrappers

def linregress_fn(x: np.ndarray, y: np.ndarray):
    """Returns (slope, intercept, r_value)."""
    if HAS_SCIPY:
        res = _scipy_linregress(x, y)
        return res.slope, res.intercept, res.rvalue
    return _np_linregress(x, y)


def curve_fit_exp(t: np.ndarray, p: np.ndarray) -> tuple[float, float]:
    """Fit exponential decay, returns (p0, tau)."""
    if HAS_SCIPY:
        def _model(tt, p0, tau):
            return p0 * np.exp(-tt / tau)
        p0_guess = float(np.max(p))
        tau_guess = float(t[-1] / 3.0) if t[-1] > 0 else 1.0
        popt, _ = _scipy_curve_fit(
            _model, t, p, p0=[p0_guess, tau_guess], maxfev=10000
        )
        return float(popt[0]), float(popt[1])
    return _np_exp_curve_fit(t, p)


# ------------------------------------------------------------------ #
#  Helpers                                                            #
# ------------------------------------------------------------------ #

SCRIPT_DIR = Path(__file__).resolve().parent
RESULTS_DIR = SCRIPT_DIR / "results"


def _load_simulation(sim_id: str) -> dict:
    """Load a simulation JSON by id."""
    fpath = RESULTS_DIR / f"{sim_id}.json"
    if not fpath.exists():
        raise FileNotFoundError(f"Result file not found: {fpath}")
    with open(fpath, encoding="utf-8") as f:
        return json.load(f)


def _find_nearest_index(positions: list[float], target: float) -> int:
    """Return index of the position closest to *target*."""
    return int(np.argmin([abs(p - target) for p in positions]))


def _extract_timeseries(data: dict) -> dict:
    """
    Extract monitoring-point time series from the probe-line JSON.

    Returns dict with keys: times, pressure, displacement, von_mises,
    monitoring_point, parameters.
    """
    probe_lines = data.get("probes", {}).get("probe_lines", [])
    if not probe_lines:
        raise ValueError("No probe_lines found in simulation data")

    # Use first probe line (center)
    probe = probe_lines[0]
    positions: list[float] = probe["positions"]
    timesteps: list[dict] = probe["timesteps"]

    # Geometry height from parameters or infer from positions
    params = data.get("parameters", {})
    H = params.get("H", max(positions) if positions else 1.0)

    # Midpoint index  (z = H/2)
    mid_idx = _find_nearest_index(positions, H / 2.0)
    # Bottom index    (z = 0  — first position)
    bot_idx = _find_nearest_index(positions, 0.0)

    times: list[float] = []
    pressure: list[float] = []
    displacement: list[float] = []
    von_mises: list[float] = []

    for ts in timesteps:
        times.append(float(ts["time"]))
        pressure.append(float(ts["pressure"][mid_idx]))
        displacement.append(float(ts["displacement_z"][bot_idx]))
        von_mises.append(float(ts["von_mises"][mid_idx]))

    z_mid = positions[mid_idx]
    monitoring_point = {"x": 0.5, "y": 0.5, "z": round(z_mid, 6)}

    return {
        "times": times,
        "pressure": pressure,
        "displacement": displacement,
        "von_mises": von_mises,
        "monitoring_point": monitoring_point,
        "parameters": params,
        "H": H,
    }


# ------------------------------------------------------------------ #
#  a) ARIMA / SARIMAX forecasting                                    #
# ------------------------------------------------------------------ #

def _arima_analysis(
    times: list[float], pressure: list[float], n_forecast: int = 10
) -> dict[str, Any]:
    """Fit ARIMA to pressure series, forecast, return metrics."""
    if not HAS_ARIMA or len(pressure) < 6:
        return {
            "order": None,
            "aic": None,
            "bic": None,
            "fitted_values": [],
            "forecast": [],
            "forecast_times": [],
            "error": "statsmodels not installed or series too short",
        }

    series = np.array(pressure, dtype=np.float64)

    # Try several ARIMA orders, pick best AIC
    best: dict[str, Any] | None = None
    for p, d, q in [(2, 1, 1), (1, 1, 1), (1, 1, 0), (0, 1, 1), (2, 0, 1), (1, 0, 1)]:
        try:
            model = ARIMA(series, order=(p, d, q))
            fitted = model.fit()
            info = {
                "order": [p, d, q],
                "aic": round(float(fitted.aic), 4),
                "bic": round(float(fitted.bic), 4),
                "model": fitted,
            }
            if best is None or info["aic"] < best["aic"]:
                best = info
        except Exception:
            continue

    if best is None:
        return {
            "order": [2, 1, 1],
            "aic": None,
            "bic": None,
            "fitted_values": [],
            "forecast": [],
            "forecast_times": [],
            "error": "All ARIMA fits failed",
        }

    fitted_model = best.pop("model")
    fitted_vals = fitted_model.fittedvalues.tolist()

    # Forecast beyond simulation end
    dt = times[-1] - times[-2] if len(times) > 1 else 0.1
    fcast = fitted_model.forecast(steps=n_forecast)
    forecast_times = [round(times[-1] + dt * (i + 1), 6) for i in range(n_forecast)]

    best["fitted_values"] = [round(float(v), 6) for v in fitted_vals]
    best["forecast"] = [round(float(v), 6) for v in fcast]
    best["forecast_times"] = forecast_times
    return best


# ------------------------------------------------------------------ #
#  a-2) SARIMAX forecasting with seasonal decomposition              #
# ------------------------------------------------------------------ #


def _detect_seasonal_period(series: np.ndarray, max_period: int = 50) -> int:
    """
    Detect dominant seasonal period via FFT power spectrum.

    Scans the spectrum for the strongest non-DC peak and returns the
    corresponding period (clamped to *max_period*).  Falls back to 1
    (no seasonality) when no clear peak is found.
    """
    n = len(series)
    if n < 6:
        return 1
    detrended = series - np.linspace(series[0], series[-1], n)
    fft_vals = np.fft.rfft(detrended)
    power = np.abs(fft_vals) ** 2
    # Skip DC component (index 0)
    if len(power) < 3:
        return 1
    power[0] = 0
    peak_idx = int(np.argmax(power[1:])) + 1
    period = max(1, round(n / peak_idx))
    return min(period, max_period)


def _sarimax_auto_order(
    series: np.ndarray,
    seasonal_period: int,
    exog: np.ndarray | None = None,
    max_p: int = 3,
    max_d: int = 2,
    max_q: int = 3,
    criterion: str = "aic",
) -> dict[str, Any]:
    """
    Grid-search over SARIMAX orders, selecting by AIC or BIC.

    Returns best model info (order, seasonal_order, aic, bic, fitted model).
    """
    if not HAS_SARIMAX:
        return {"error": "statsmodels SARIMAX not available"}

    best: dict[str, Any] | None = None
    orders_tried = 0

    for p in range(max_p + 1):
        for d in range(max_d + 1):
            for q in range(max_q + 1):
                # Non-seasonal orders
                for P in range(min(2, max_p) + 1):
                    for D in range(min(1, max_d) + 1):
                        for Q in range(min(2, max_q) + 1):
                            if p == 0 and q == 0 and P == 0 and Q == 0:
                                continue
                            orders_tried += 1
                            # Limit total fits to keep runtime reasonable
                            if orders_tried > 80:
                                break
                            try:
                                model = _SARIMAX(
                                    series,
                                    exog=exog,
                                    order=(p, d, q),
                                    seasonal_order=(P, D, Q, seasonal_period),
                                    enforce_stationarity=False,
                                    enforce_invertibility=False,
                                )
                                fitted = model.fit(disp=False, maxiter=100)
                                score = fitted.aic if criterion == "aic" else fitted.bic
                                if best is None or score < best["score"]:
                                    best = {
                                        "order": [p, d, q],
                                        "seasonal_order": [P, D, Q, seasonal_period],
                                        "aic": round(float(fitted.aic), 4),
                                        "bic": round(float(fitted.bic), 4),
                                        "score": score,
                                        "model": fitted,
                                    }
                            except Exception:
                                continue

    if best is None:
        return {"error": "All SARIMAX fits failed"}
    return best


def _ljungbox_test(residuals: np.ndarray, n_lags: int = 10) -> dict[str, Any]:
    """
    Ljung-Box test for residual independence.

    Returns p-values per lag and overall pass/fail at alpha=0.05.
    """
    if not HAS_SARIMAX:
        return {"error": "statsmodels not available for Ljung-Box test"}
    try:
        result = _ljungbox(residuals, lags=n_lags, return_df=True)
        p_values = result["lb_pvalue"].tolist()
        # Null hypothesis: residuals are independently distributed
        all_independent = all(p > 0.05 for p in p_values)
        return {
            "lags": list(range(1, n_lags + 1)),
            "p_values": [round(p, 6) for p in p_values],
            "independent_at_005": all_independent,
        }
    except Exception as exc:
        return {"error": str(exc)}


def _sarimax_analysis(
    times: list[float],
    pressure: list[float],
    exog_vars: np.ndarray | None = None,
    n_forecast: int = 10,
) -> dict[str, Any]:
    """
    Full SARIMAX analysis: seasonal period detection, auto-order selection,
    diagnostics (ACF/PACF, Ljung-Box), and forecasting.
    """
    if not HAS_SARIMAX or len(pressure) < 8:
        return {
            "order": None,
            "seasonal_order": None,
            "aic": None,
            "bic": None,
            "forecast": [],
            "diagnostics": {},
            "error": "statsmodels SARIMAX not available or series too short",
        }

    series = np.array(pressure, dtype=np.float64)

    # Detect seasonal period via FFT
    seasonal_period = _detect_seasonal_period(series)

    # Auto order selection
    auto_result = _sarimax_auto_order(
        series, seasonal_period, exog=exog_vars, criterion="aic"
    )

    if "error" in auto_result:
        return {
            "order": None,
            "seasonal_order": None,
            "seasonal_period_detected": seasonal_period,
            "aic": None,
            "bic": None,
            "forecast": [],
            "diagnostics": {},
            "error": auto_result["error"],
        }

    fitted_model = auto_result.pop("model")
    auto_result.pop("score", None)

    # Fitted values
    fitted_vals = fitted_model.fittedvalues.tolist()

    # Forecast
    dt = times[-1] - times[-2] if len(times) > 1 else 0.1
    fcast_result = fitted_model.get_forecast(steps=n_forecast)
    fcast_mean = fcast_result.predicted_mean.tolist()
    fcast_ci = fcast_result.conf_int(alpha=0.05)
    forecast_times = [round(times[-1] + dt * (i + 1), 6) for i in range(n_forecast)]

    # Residual diagnostics
    residuals = fitted_model.resid
    resid_array = np.array(residuals, dtype=np.float64)

    # ACF / PACF
    n_acf_lags = min(20, len(series) // 2 - 1)
    diagnostics: dict[str, Any] = {}
    try:
        acf_vals = _acf(resid_array, nlags=n_acf_lags, fft=True)
        diagnostics["acf"] = [round(float(v), 6) for v in acf_vals]
    except Exception:
        diagnostics["acf"] = []

    try:
        pacf_vals = _pacf(resid_array, nlags=min(n_acf_lags, len(series) // 3))
        diagnostics["pacf"] = [round(float(v), 6) for v in pacf_vals]
    except Exception:
        diagnostics["pacf"] = []

    # Ljung-Box
    diagnostics["ljung_box"] = _ljungbox_test(resid_array)

    # Residual statistics
    diagnostics["residuals"] = {
        "mean": round(float(np.mean(resid_array)), 8),
        "std": round(float(np.std(resid_array)), 8),
        "skewness": round(float(
            np.mean(((resid_array - np.mean(resid_array)) / max(np.std(resid_array), 1e-30)) ** 3)
        ), 6),
        "kurtosis": round(float(
            np.mean(((resid_array - np.mean(resid_array)) / max(np.std(resid_array), 1e-30)) ** 4)
        ), 6),
    }

    # QQ-plot data (theoretical vs sample quantiles)
    sorted_resid = np.sort(resid_array)
    n = len(sorted_resid)
    theoretical_q = np.array([
        float(np.sqrt(2) * math.erfc(2 * (i + 0.5) / n - 1))
        if (2 * (i + 0.5) / n - 1) <= 0
        else float(-np.sqrt(2) * math.erfc(1 - (2 * (i + 0.5) / n - 1)))
        for i in range(n)
    ]) if n > 0 else np.array([])
    # Use simpler approach: normal quantiles via inverse CDF approximation
    if n > 0:
        probs = (np.arange(1, n + 1) - 0.5) / n
        # Approximate inverse normal CDF (Beasley-Springer-Moro)
        theoretical_q = np.zeros(n)
        for i, p in enumerate(probs):
            # Simple approximation
            t = np.sqrt(-2.0 * np.log(min(p, 1 - p)))
            c0, c1, c2 = 2.515517, 0.802853, 0.010328
            d1, d2, d3 = 1.432788, 0.189269, 0.001308
            approx = t - (c0 + c1 * t + c2 * t * t) / (1 + d1 * t + d2 * t * t + d3 * t * t * t)
            theoretical_q[i] = approx if p > 0.5 else -approx

    diagnostics["qq_plot"] = {
        "theoretical_quantiles": [round(float(v), 6) for v in theoretical_q[:50]],
        "sample_quantiles": [round(float(v), 8) for v in sorted_resid[:50]],
    }

    # Model parameters
    model_params = {}
    try:
        params = fitted_model.params
        param_names = fitted_model.param_names
        for name, val in zip(param_names, params):
            model_params[name] = round(float(val), 8)
    except Exception:
        pass

    result: dict[str, Any] = {
        "order": auto_result["order"],
        "seasonal_order": auto_result["seasonal_order"],
        "seasonal_period_detected": seasonal_period,
        "aic": auto_result["aic"],
        "bic": auto_result["bic"],
        "fitted_values": [round(float(v), 6) for v in fitted_vals],
        "forecast": [round(float(v), 6) for v in fcast_mean],
        "forecast_times": forecast_times,
        "forecast_confidence_interval": {
            "lower": [round(float(v), 6) for v in fcast_ci.iloc[:, 0].tolist()],
            "upper": [round(float(v), 6) for v in fcast_ci.iloc[:, 1].tolist()],
        },
        "model_parameters": model_params,
        "diagnostics": diagnostics,
    }

    return result


# ------------------------------------------------------------------ #
#  b) Change-point detection                                         #
# ------------------------------------------------------------------ #

def _change_points(
    times: list[float],
    pressure: list[float],
    displacement: list[float],
) -> dict[str, list[float]]:
    """Detect change points in pressure and displacement curves (legacy API)."""
    full = _enhanced_change_points(times, pressure, displacement)
    return {
        "pressure": full["pressure"]["change_point_times"],
        "displacement": full["displacement"]["change_point_times"],
    }


def _enhanced_change_points(
    times: list[float],
    pressure: list[float],
    displacement: list[float],
    methods: list[str] | None = None,
    cost: str = "rbf",
    penalty: float | None = None,
) -> dict[str, Any]:
    """
    Enhanced change-point detection with multiple algorithms,
    regime classification, and statistical significance testing.

    Parameters
    ----------
    times        : time values
    pressure     : pressure time series
    displacement : displacement time series
    methods      : list of detection methods from {"pelt", "binseg", "bottomup", "window"}
                   (default: all four)
    cost         : cost function — "l2", "rbf", "linear", "normal"
    penalty      : penalty value.  If None, auto-select via cross-validation.

    Returns
    -------
    dict with per-signal results including change points, regimes,
    method comparison, and significance tests.
    """
    if methods is None:
        methods = ["pelt", "binseg", "bottomup", "window"]

    result: dict[str, Any] = {}

    for key, signal_list in [("pressure", pressure), ("displacement", displacement)]:
        arr = np.array(signal_list, dtype=np.float64)
        signal_result: dict[str, Any] = {
            "change_point_times": [],
            "change_point_indices": [],
            "method_comparison": {},
            "regimes": [],
            "significance": [],
        }

        if len(arr) < 5:
            result[key] = signal_result
            continue

        if not HAS_RUPTURES:
            # Fallback
            cp_times = _simple_knee(times, signal_list)
            signal_result["change_point_times"] = cp_times
            result[key] = signal_result
            continue

        sig = arr.reshape(-1, 1)

        # Auto-select penalty if not provided
        if penalty is None:
            pen = _cross_validate_penalty(sig, cost)
        else:
            pen = penalty

        # Run each method
        all_bkpts: dict[str, list[int]] = {}

        for method in methods:
            try:
                if method == "pelt":
                    algo = ruptures.Pelt(model=cost, min_size=2).fit(sig)
                    bkpts = algo.predict(pen=pen)
                elif method == "binseg":
                    algo = ruptures.Binseg(model=cost, min_size=2).fit(sig)
                    # Use number of breakpoints from PELT as guide, or 3
                    n_bkps = max(1, min(5, len(arr) // 5))
                    bkpts = algo.predict(n_bkps=n_bkps)
                elif method == "bottomup":
                    algo = ruptures.BottomUp(model=cost, min_size=2).fit(sig)
                    n_bkps = max(1, min(5, len(arr) // 5))
                    bkpts = algo.predict(n_bkps=n_bkps)
                elif method == "window":
                    width = max(2, len(arr) // 10)
                    algo = ruptures.Window(model=cost, width=width, min_size=2).fit(sig)
                    bkpts = algo.predict(pen=pen)
                else:
                    continue

                # Remove the terminal breakpoint (always == len(signal))
                bkpts = [b for b in bkpts if b < len(arr)]
                all_bkpts[method] = bkpts

                signal_result["method_comparison"][method] = {
                    "change_points": bkpts,
                    "change_point_times": [
                        round(times[i], 6) for i in bkpts if i < len(times)
                    ],
                    "n_changepoints": len(bkpts),
                }
            except Exception as exc:
                signal_result["method_comparison"][method] = {
                    "error": str(exc),
                    "change_points": [],
                }

        # Consensus: use PELT results as primary, fall back to first available
        primary_bkpts: list[int] = []
        for m in ["pelt", "binseg", "bottomup", "window"]:
            if m in all_bkpts and all_bkpts[m]:
                primary_bkpts = all_bkpts[m]
                break

        signal_result["change_point_indices"] = primary_bkpts
        signal_result["change_point_times"] = [
            round(times[i], 6) for i in primary_bkpts if i < len(times)
        ]

        # Regime classification
        signal_result["regimes"] = _classify_regimes(
            times, arr, primary_bkpts
        )

        # Statistical significance testing
        signal_result["significance"] = _significance_test(
            arr, primary_bkpts
        )

        result[key] = signal_result

    return result


def _cross_validate_penalty(
    signal: np.ndarray, cost: str, n_folds: int = 5
) -> float:
    """
    Select penalty for PELT via a simple heuristic cross-validation.

    Splits the signal into folds, fits PELT with various penalties,
    and picks the penalty that yields the most consistent number of
    change points across folds.
    """
    n = len(signal)
    candidates = [
        0.5 * np.std(signal) + 1e-12,
        1.0 * np.std(signal) + 1e-12,
        2.0 * np.std(signal) + 1e-12,
        np.log(n) * np.var(signal) + 1e-12,
    ]

    best_pen = candidates[0]
    best_score = float("inf")

    for pen in candidates:
        fold_counts = []
        fold_size = max(5, n // n_folds)
        for i in range(n_folds):
            start = i * fold_size
            end = min(start + fold_size, n)
            if end - start < 5:
                continue
            fold = signal[start:end]
            try:
                algo = ruptures.Pelt(model=cost, min_size=2).fit(fold)
                bkpts = algo.predict(pen=pen)
                # Remove terminal
                bkpts = [b for b in bkpts if b < len(fold)]
                fold_counts.append(len(bkpts))
            except Exception:
                fold_counts.append(0)

        if len(fold_counts) < 2:
            continue
        # Lower variance = more consistent
        variance = float(np.var(fold_counts))
        if variance < best_score:
            best_score = variance
            best_pen = pen

    return float(best_pen)


def _classify_regimes(
    times: list[float],
    signal: np.ndarray,
    change_points: list[int],
) -> list[dict[str, Any]]:
    """
    Classify segments between change points into regimes:
    initial, transient, or steady-state.

    Classification heuristics:
    - initial:      first segment with large gradient
    - steady-state: segment where |gradient| < threshold
    - transient:    everything else
    """
    if len(signal) < 2:
        return []

    # Build segment boundaries
    boundaries = [0] + sorted(change_points) + [len(signal)]
    # Remove duplicates and sort
    boundaries = sorted(set(boundaries))

    global_range = float(np.ptp(signal))
    grad_threshold = global_range * 0.05 / max(len(signal), 1) if global_range > 0 else 1e-12

    regimes: list[dict[str, Any]] = []
    for i in range(len(boundaries) - 1):
        start = boundaries[i]
        end = boundaries[i + 1]
        seg = signal[start:end]

        if len(seg) < 2:
            label = "steady_state"
            mean_grad = 0.0
        else:
            grads = np.diff(seg)
            mean_grad = float(np.mean(np.abs(grads)))

            if i == 0 and mean_grad > grad_threshold:
                label = "initial"
            elif mean_grad < grad_threshold:
                label = "steady_state"
            else:
                label = "transient"

        regimes.append({
            "regime": label,
            "start_index": start,
            "end_index": end,
            "start_time": round(times[start], 6) if start < len(times) else None,
            "end_time": round(times[min(end, len(times)) - 1], 6),
            "mean_value": round(float(np.mean(seg)), 8),
            "std_value": round(float(np.std(seg)), 8),
            "mean_abs_gradient": round(mean_grad, 10),
        })

    return regimes


def _significance_test(
    signal: np.ndarray,
    change_points: list[int],
    alpha: float = 0.05,
) -> list[dict[str, Any]]:
    """
    Statistical significance test for each change point using a
    two-sample t-test (Welch's approximation) on the segments
    before and after.
    """
    if len(change_points) == 0:
        return []

    results: list[dict[str, Any]] = []
    boundaries = [0] + sorted(change_points) + [len(signal)]
    boundaries = sorted(set(boundaries))

    for i in range(1, len(boundaries) - 1):
        cp = boundaries[i]
        seg_before = signal[boundaries[i - 1] : cp]
        seg_after = signal[cp : boundaries[i + 1]]

        if len(seg_before) < 2 or len(seg_after) < 2:
            results.append({
                "change_point_index": cp,
                "significant": False,
                "reason": "segment too short for test",
            })
            continue

        mean_b, var_b, n_b = float(np.mean(seg_before)), float(np.var(seg_before, ddof=1)), len(seg_before)
        mean_a, var_a, n_a = float(np.mean(seg_after)), float(np.var(seg_after, ddof=1)), len(seg_after)

        # Welch's t-statistic
        se = math.sqrt(var_b / n_b + var_a / n_a) if (var_b / n_b + var_a / n_a) > 0 else 1e-30
        t_stat = (mean_b - mean_a) / se

        # Degrees of freedom (Welch-Satterthwaite)
        num = (var_b / n_b + var_a / n_a) ** 2
        denom = (var_b / n_b) ** 2 / max(n_b - 1, 1) + (var_a / n_a) ** 2 / max(n_a - 1, 1)
        df = num / denom if denom > 0 else 1.0

        # Approximate p-value using normal approximation for large df
        # For more precise values scipy.stats.t would be needed
        z = abs(t_stat)
        # Simple approximation of 2-tailed p-value from z
        if z > 8:
            p_value = 0.0
        else:
            # Abramowitz & Stegun approximation
            b1, b2, b3, b4, b5 = 0.319381530, -0.356563782, 1.781477937, -1.821255978, 1.330274429
            p_coeff = 0.2316419
            t_val = 1.0 / (1.0 + p_coeff * z)
            poly = t_val * (b1 + t_val * (b2 + t_val * (b3 + t_val * (b4 + t_val * b5))))
            one_tail = poly * math.exp(-z * z / 2.0) / math.sqrt(2.0 * math.pi)
            p_value = 2.0 * one_tail

        results.append({
            "change_point_index": cp,
            "t_statistic": round(t_stat, 6),
            "degrees_of_freedom": round(df, 2),
            "p_value": round(p_value, 8),
            "significant": p_value < alpha,
            "mean_before": round(mean_b, 8),
            "mean_after": round(mean_a, 8),
            "effect_size": round(abs(mean_b - mean_a) / max(se, 1e-30), 6),
        })

    return results


def _simple_knee(times: list[float], values: list[float]) -> list[float]:
    """Fallback knee detection via max second derivative magnitude."""
    if len(values) < 4:
        return []
    arr = np.array(values, dtype=np.float64)
    d2 = np.diff(arr, n=2)
    if len(d2) == 0:
        return []
    idx = int(np.argmax(np.abs(d2))) + 1  # offset from second-diff
    return [round(times[idx], 6)]


# ------------------------------------------------------------------ #
#  c) Exponential decay fitting                                      #
# ------------------------------------------------------------------ #

def _exp_decay(t: np.ndarray, p0: float, tau: float) -> np.ndarray:
    """Exponential decay model: p(t) = p0 * exp(-t / tau)."""
    return p0 * np.exp(-t / tau)


def _exponential_fit(
    times: list[float], pressure: list[float], params: dict
) -> dict[str, Any]:
    """
    Fit p(t) = p0 * exp(-t/tau) to the midpoint pressure.
    Also computes analytical cv for comparison.
    """
    t = np.array(times, dtype=np.float64)
    p = np.array(pressure, dtype=np.float64)

    # Skip t=0 if pressure is zero (drained boundary)
    mask = (t > 0) & (p > 0)
    if mask.sum() < 3:
        return {
            "p0": None,
            "tau": None,
            "r_squared": None,
            "cv_analytical": None,
            "cv_fitted": None,
            "error": "Not enough positive-pressure points for fit",
        }

    t_fit = t[mask]
    p_fit = p[mask]

    try:
        p0_fit, tau_fit = curve_fit_exp(t_fit, p_fit)

        # R²
        p_pred = _exp_decay(t_fit, p0_fit, tau_fit)
        ss_res = float(np.sum((p_fit - p_pred) ** 2))
        ss_tot = float(np.sum((p_fit - np.mean(p_fit)) ** 2))
        r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else 0.0

    except Exception:
        return {
            "p0": None,
            "tau": None,
            "r_squared": None,
            "cv_analytical": None,
            "cv_fitted": None,
            "error": "curve_fit failed",
        }

    # Analytical cv from parameters if available
    cv_analytical: float | None = params.get("cv", None)
    H = params.get("H", 1.0)

    # cv from fitted tau:  For 1-D consolidation  tau ~ H² / (pi² cv)
    cv_fitted: float | None = None
    if tau_fit > 0 and H > 0:
        cv_fitted = round(H ** 2 / (math.pi ** 2 * tau_fit), 8)

    return {
        "p0": round(p0_fit, 6),
        "tau": round(tau_fit, 6),
        "r_squared": round(r2, 6),
        "cv_analytical": round(cv_analytical, 8) if cv_analytical else None,
        "cv_fitted": cv_fitted,
    }


# ------------------------------------------------------------------ #
#  d) Linear regression on log(pressure) vs time                     #
# ------------------------------------------------------------------ #

def _log_regression(
    times: list[float], pressure: list[float]
) -> dict[str, Any]:
    """
    Linear regression of ln(p) vs t.
    Slope = -1/tau, R² verifies exponential decay.
    """
    t = np.array(times, dtype=np.float64)
    p = np.array(pressure, dtype=np.float64)

    mask = (t > 0) & (p > 0)
    if mask.sum() < 3:
        return {
            "slope": None,
            "intercept": None,
            "r_squared": None,
            "error": "Not enough valid points",
        }

    t_reg = t[mask]
    log_p = np.log(p[mask])

    slope, intercept, r_value = linregress_fn(t_reg, log_p)

    return {
        "slope": round(float(slope), 6),
        "intercept": round(float(intercept), 6),
        "r_squared": round(float(r_value ** 2), 6),
    }


# ------------------------------------------------------------------ #
#  Main analysis pipeline                                            #
# ------------------------------------------------------------------ #

def run_analysis(sim_id: str) -> dict[str, Any]:
    """Run full time-series analysis pipeline and return results dict."""
    data = _load_simulation(sim_id)
    ts = _extract_timeseries(data)

    times = ts["times"]
    pressure = ts["pressure"]
    displacement = ts["displacement"]
    von_mises = ts["von_mises"]
    params = ts["parameters"]

    # a) ARIMA
    arima_res = _arima_analysis(times, pressure)

    # a-2) SARIMAX
    # Build exogenous variables from boundary conditions / material properties
    exog = _build_exogenous(times, params)
    sarimax_res = _sarimax_analysis(times, pressure, exog_vars=exog)

    # b) Change points (legacy)
    cp_res = _change_points(times, pressure, displacement)

    # b-2) Enhanced change points
    enhanced_cp_res = _enhanced_change_points(times, pressure, displacement)

    # c) Exponential fit
    exp_res = _exponential_fit(times, pressure, params)

    # d) Log-linear regression
    reg_res = _log_regression(times, pressure)

    result: dict[str, Any] = {
        "simulation_id": sim_id,
        "monitoring_point": ts["monitoring_point"],
        "arima": arima_res,
        "sarimax": sarimax_res,
        "change_points": cp_res,
        "enhanced_change_points": enhanced_cp_res,
        "exponential_fit": exp_res,
        "regression": reg_res,
        "time_series_data": {
            "times": [round(t, 6) for t in times],
            "pressure": [round(p, 6) for p in pressure],
            "displacement": [round(d, 10) for d in displacement],
            "von_mises": [round(v, 6) for v in von_mises],
        },
    }

    # Write output
    out_path = RESULTS_DIR / "timeseries_results.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)

    return result


def _build_exogenous(times: list[float], params: dict) -> np.ndarray | None:
    """
    Build exogenous variable matrix for SARIMAX from simulation parameters.

    Uses time-dependent boundary-condition proxies and constant material
    properties as exogenous regressors.  Returns (T, n_exog) array or None
    if no parameters are available.
    """
    if not params:
        return None

    t = np.array(times, dtype=np.float64)
    n = len(t)
    cols: list[np.ndarray] = []

    # Time-dependent: normalised time (captures trend)
    if n > 1:
        cols.append((t - t[0]) / max(t[-1] - t[0], 1e-30))

    # Material / geometry constants broadcast to every timestep
    for key in ["E", "nu", "k", "mu_f", "alpha_biot", "H", "cv"]:
        val = params.get(key)
        if val is not None:
            cols.append(np.full(n, float(val), dtype=np.float64))

    if len(cols) == 0:
        return None

    return np.column_stack(cols)


# ------------------------------------------------------------------ #
#  CLI entry point                                                   #
# ------------------------------------------------------------------ #

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Time-series analysis of poroelastic simulation results"
    )
    parser.add_argument(
        "--id",
        required=True,
        help="Simulation ID (file stem inside results/)",
    )
    args = parser.parse_args()

    try:
        result = run_analysis(args.id)
        # Print JSON to stdout so the API route can capture it
        print(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        err = {"error": str(exc)}
        print(json.dumps(err), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
