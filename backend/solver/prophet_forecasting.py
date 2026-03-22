"""
Prophet-based time-series decomposition and forecasting for poroelastic
simulation data.

Uses Facebook Prophet (now maintained as *prophet*) for:
  - Trend + seasonality decomposition
  - Custom seasonalities tuned to consolidation cycles
  - Built-in changepoint detection
  - Uncertainty intervals
  - Rolling-origin cross-validation

CLI
---
    python prophet_forecasting.py --id <simulation_id> --output-dir results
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
#  Optional Prophet import                                            #
# ------------------------------------------------------------------ #
try:
    from prophet import Prophet
    from prophet.diagnostics import cross_validation, performance_metrics

    HAS_PROPHET = True
except (ImportError, OSError):
    HAS_PROPHET = False

warnings.filterwarnings("ignore")

SCRIPT_DIR = Path(__file__).resolve().parent
RESULTS_DIR = SCRIPT_DIR / "results"


# ====================================================================
#  Data loading (shared helpers with time_series_analysis)
# ====================================================================

def _load_simulation(sim_id: str, results_dir: Path | None = None) -> dict:
    rd = results_dir or RESULTS_DIR
    fpath = rd / f"{sim_id}.json"
    if not fpath.exists():
        raise FileNotFoundError(f"Result file not found: {fpath}")
    with open(fpath, "r", encoding="utf-8") as f:
        return json.load(f)


def _extract_timeseries(data: dict) -> dict[str, Any]:
    """
    Extract monitoring-point time series.

    Returns dict with times, pressure, displacement, von_mises, parameters.
    """
    probe_lines = data.get("probes", {}).get("probe_lines", [])
    if not probe_lines:
        raise ValueError("No probe_lines in simulation data")

    probe = probe_lines[0]
    positions: list[float] = probe["positions"]
    timesteps: list[dict] = probe["timesteps"]

    params = data.get("parameters", {})
    H = params.get("H", max(positions) if positions else 1.0)

    mid_idx = int(np.argmin([abs(p - H / 2.0) for p in positions]))
    bot_idx = int(np.argmin([abs(p) for p in positions]))

    times: list[float] = []
    pressure: list[float] = []
    displacement: list[float] = []
    von_mises: list[float] = []

    for ts in timesteps:
        times.append(float(ts["time"]))
        pressure.append(float(ts["pressure"][mid_idx]))
        displacement.append(float(ts["displacement_z"][bot_idx]))
        von_mises.append(float(ts["von_mises"][mid_idx]))

    return {
        "times": times,
        "pressure": pressure,
        "displacement": displacement,
        "von_mises": von_mises,
        "parameters": params,
    }


# ====================================================================
#  Prophet helpers
# ====================================================================

def _detect_consolidation_period(times: list[float], values: list[float]) -> float | None:
    """
    Detect dominant consolidation cycle period via FFT.

    Returns period in the same units as *times*, or None if no clear
    periodicity is found.
    """
    n = len(values)
    if n < 8:
        return None

    arr = np.array(values, dtype=np.float64)
    detrended = arr - np.linspace(arr[0], arr[-1], n)
    fft_vals = np.fft.rfft(detrended)
    power = np.abs(fft_vals) ** 2
    power[0] = 0  # skip DC

    if len(power) < 3:
        return None

    peak_idx = int(np.argmax(power[1:])) + 1
    if peak_idx == 0:
        return None

    total_duration = times[-1] - times[0]
    period = total_duration / peak_idx

    # Only return if there are at least 2 full cycles
    if period > 0 and total_duration / period >= 2:
        return float(period)
    return None


def _times_to_datetime_strings(times: list[float]) -> list[str]:
    """
    Convert simulation times (floats, usually in seconds) to synthetic
    datetime strings that Prophet can ingest.  We map t=0 to
    2000-01-01 00:00:00 and add *t* seconds.
    """
    from datetime import datetime, timedelta

    base = datetime(2000, 1, 1)
    return [(base + timedelta(seconds=t)).strftime("%Y-%m-%d %H:%M:%S") for t in times]


def run_prophet_analysis(
    sim_id: str,
    *,
    target: str = "pressure",
    forecast_horizon: int = 20,
    changepoint_prior_scale: float = 0.05,
    seasonality_prior_scale: float = 10.0,
    n_cv_folds: int = 3,
    results_dir: str | None = None,
) -> dict[str, Any]:
    """
    End-to-end Prophet pipeline.

    Parameters
    ----------
    sim_id                   : simulation ID
    target                   : which signal to model ("pressure", "displacement", "von_mises")
    forecast_horizon         : number of future steps
    changepoint_prior_scale  : flexibility of trend changepoints
    seasonality_prior_scale  : regularisation on seasonality
    n_cv_folds               : number of cross-validation folds (rolling origin)
    results_dir              : override for results directory

    Returns
    -------
    JSON-serialisable dict with decomposition, forecasts, changepoints,
    uncertainty intervals, and cross-validation metrics.
    """
    if not HAS_PROPHET:
        return {"error": "Prophet is not installed. Install with: pip install prophet>=1.1"}

    rd = Path(results_dir) if results_dir else RESULTS_DIR
    data = _load_simulation(sim_id, rd)
    ts = _extract_timeseries(data)

    times = ts["times"]
    values = ts.get(target, ts["pressure"])

    if len(values) < 6:
        return {"error": f"Time series too short ({len(values)} points) for Prophet."}

    # ── Build Prophet DataFrame ──────────────────────────────────────
    import pandas as pd

    ds = _times_to_datetime_strings(times)
    df = pd.DataFrame({"ds": pd.to_datetime(ds), "y": values})

    # ── Model ────────────────────────────────────────────────────────
    model = Prophet(
        changepoint_prior_scale=changepoint_prior_scale,
        seasonality_prior_scale=seasonality_prior_scale,
        uncertainty_samples=1000,
        daily_seasonality=False,
        weekly_seasonality=False,
        yearly_seasonality=False,
    )

    # Add custom seasonality for consolidation cycles if detected
    consol_period = _detect_consolidation_period(times, values)
    if consol_period is not None:
        # Prophet wants period in days; our times are in seconds
        period_days = consol_period / 86400.0
        if period_days > 0:
            model.add_seasonality(
                name="consolidation",
                period=period_days,
                fourier_order=5,
            )

    model.fit(df)

    # ── Forecast ─────────────────────────────────────────────────────
    dt = times[-1] - times[-2] if len(times) > 1 else 0.1
    future_times = [times[-1] + dt * (i + 1) for i in range(forecast_horizon)]
    future_ds = _times_to_datetime_strings(times + future_times)
    future_df = pd.DataFrame({"ds": pd.to_datetime(future_ds)})

    forecast_df = model.predict(future_df)

    n_hist = len(times)
    hist_forecast = forecast_df.iloc[:n_hist]
    future_forecast = forecast_df.iloc[n_hist:]

    # ── Decomposition ────────────────────────────────────────────────
    decomposition: dict[str, Any] = {
        "trend": [round(float(v), 8) for v in hist_forecast["trend"].tolist()],
    }
    # Add seasonality components if present
    for col in forecast_df.columns:
        if col.endswith("_lower") or col.endswith("_upper"):
            continue
        if col in ("ds", "trend", "yhat", "yhat_lower", "yhat_upper",
                    "additive_terms", "additive_terms_lower", "additive_terms_upper",
                    "multiplicative_terms", "multiplicative_terms_lower",
                    "multiplicative_terms_upper"):
            continue
        if col.startswith("trend"):
            continue
        vals = hist_forecast[col].tolist()
        if any(abs(v) > 1e-15 for v in vals):
            decomposition[col] = [round(float(v), 8) for v in vals]

    # ── Changepoints ─────────────────────────────────────────────────
    changepoints_info: dict[str, Any] = {}
    if hasattr(model, "changepoints") and model.changepoints is not None:
        cp_dates = model.changepoints.tolist()
        # Convert back to simulation times
        from datetime import datetime

        base = datetime(2000, 1, 1)
        cp_sim_times = [
            round((pd.Timestamp(c).to_pydatetime() - base).total_seconds(), 6)
            for c in cp_dates
        ]
        changepoints_info["times"] = cp_sim_times
        changepoints_info["n_changepoints"] = len(cp_sim_times)

        # Changepoint magnitudes
        if hasattr(model, "params") and "delta" in model.params:
            deltas = model.params["delta"].flatten().tolist()
            changepoints_info["magnitudes"] = [
                round(float(d), 8) for d in deltas[: len(cp_sim_times)]
            ]

    # ── Uncertainty intervals ────────────────────────────────────────
    forecast_result: dict[str, Any] = {
        "forecast_times": [round(t, 6) for t in future_times],
        "forecast_values": [round(float(v), 8) for v in future_forecast["yhat"].tolist()],
        "lower_80": [round(float(v), 8) for v in future_forecast["yhat_lower"].tolist()],
        "upper_80": [round(float(v), 8) for v in future_forecast["yhat_upper"].tolist()],
        "fitted_values": [round(float(v), 8) for v in hist_forecast["yhat"].tolist()],
    }

    # ── Cross-validation ─────────────────────────────────────────────
    cv_result: dict[str, Any] = {}
    try:
        total_duration = times[-1] - times[0]
        # horizon ~10% of data, initial ~50%
        horizon_sec = max(dt * 3, total_duration * 0.10)
        initial_sec = max(dt * 5, total_duration * 0.50)

        # Prophet expects timedelta strings
        horizon_str = f"{int(math.ceil(horizon_sec))} seconds"
        initial_str = f"{int(math.ceil(initial_sec))} seconds"
        period_str = f"{int(math.ceil(horizon_sec))} seconds"

        cv_df = cross_validation(
            model,
            initial=initial_str,
            period=period_str,
            horizon=horizon_str,
        )
        perf_df = performance_metrics(cv_df, rolling_window=1.0)

        cv_result = {
            "mse": round(float(perf_df["mse"].iloc[-1]), 8),
            "mae": round(float(perf_df["mae"].iloc[-1]), 8),
            "mape": round(float(perf_df["mape"].iloc[-1]) * 100, 4),
            "coverage": round(float(perf_df["coverage"].iloc[-1]), 6),
            "n_folds": int(len(cv_df["cutoff"].unique())),
        }
    except Exception as exc:
        cv_result = {"error": str(exc)}

    # ── Metrics on fitted data ───────────────────────────────────────
    y_true = np.array(values, dtype=np.float64)
    y_pred = np.array(hist_forecast["yhat"].tolist(), dtype=np.float64)
    mse = float(np.mean((y_true - y_pred) ** 2))
    mae = float(np.mean(np.abs(y_true - y_pred)))
    nonzero = np.abs(y_true) > 1e-12
    mape = float(np.mean(np.abs((y_true[nonzero] - y_pred[nonzero]) / y_true[nonzero]))) * 100 if nonzero.sum() > 0 else float("nan")
    ss_res = float(np.sum((y_true - y_pred) ** 2))
    ss_tot = float(np.sum((y_true - np.mean(y_true)) ** 2))
    r2 = 1.0 - ss_res / ss_tot if ss_tot > 1e-30 else 0.0

    result: dict[str, Any] = {
        "simulation_id": sim_id,
        "target_variable": target,
        "model": {
            "type": "Prophet",
            "changepoint_prior_scale": changepoint_prior_scale,
            "seasonality_prior_scale": seasonality_prior_scale,
            "consolidation_period_detected": consol_period,
        },
        "decomposition": decomposition,
        "changepoints": changepoints_info,
        "forecast": forecast_result,
        "metrics": {
            "mse": round(mse, 8),
            "mae": round(mae, 8),
            "mape": round(mape, 4),
            "r_squared": round(r2, 6),
        },
        "cross_validation": cv_result,
        "data": {
            "n_timesteps": len(times),
            "time_range": [round(times[0], 6), round(times[-1], 6)],
        },
    }

    return result


# ====================================================================
#  CLI
# ====================================================================

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Prophet forecasting for poroelastic simulation time series"
    )
    parser.add_argument(
        "--id",
        required=True,
        help="Simulation ID (file stem inside results/)",
    )
    parser.add_argument(
        "--target",
        default="pressure",
        choices=["pressure", "displacement", "von_mises"],
        help="Target variable to forecast",
    )
    parser.add_argument(
        "--forecast-horizon",
        type=int,
        default=20,
        help="Number of future steps to predict",
    )
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Directory for output JSON",
    )

    args = parser.parse_args()
    output_dir = Path(args.output_dir) if args.output_dir else RESULTS_DIR
    output_dir.mkdir(parents=True, exist_ok=True)

    try:
        result = run_prophet_analysis(
            args.id,
            target=args.target,
            forecast_horizon=args.forecast_horizon,
            results_dir=args.output_dir,
        )

        out_path = output_dir / f"prophet_{args.id}.json"
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2, ensure_ascii=False)

        print(json.dumps(result, ensure_ascii=False))

    except Exception as exc:
        err = {"error": str(exc)}
        print(json.dumps(err), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
