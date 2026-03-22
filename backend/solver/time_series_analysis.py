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
import os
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
    with open(fpath, "r", encoding="utf-8") as f:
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
#  b) Change-point detection                                         #
# ------------------------------------------------------------------ #

def _change_points(
    times: list[float],
    pressure: list[float],
    displacement: list[float],
) -> dict[str, list[float]]:
    """Detect change points in pressure and displacement curves."""
    result: dict[str, list[float]] = {"pressure": [], "displacement": []}

    if not HAS_RUPTURES:
        # Fallback: simple curvature-based knee detection
        result["pressure"] = _simple_knee(times, pressure)
        result["displacement"] = _simple_knee(times, displacement)
        return result

    for key, signal in [("pressure", pressure), ("displacement", displacement)]:
        arr = np.array(signal, dtype=np.float64)
        if len(arr) < 5:
            continue
        try:
            # Pelt change-point detection
            algo = ruptures.Pelt(model="rbf", min_size=2).fit(arr.reshape(-1, 1))
            bkpts = algo.predict(pen=np.std(arr) * 0.5 + 1e-12)
            # Convert indices to times (drop the last which is always len(signal))
            cp_times = [round(times[i], 6) for i in bkpts if i < len(times)]
            result[key] = cp_times
        except Exception:
            result[key] = _simple_knee(times, signal)

    return result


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

    # b) Change points
    cp_res = _change_points(times, pressure, displacement)

    # c) Exponential fit
    exp_res = _exponential_fit(times, pressure, params)

    # d) Log-linear regression
    reg_res = _log_regression(times, pressure)

    result: dict[str, Any] = {
        "simulation_id": sim_id,
        "monitoring_point": ts["monitoring_point"],
        "arima": arima_res,
        "change_points": cp_res,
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
