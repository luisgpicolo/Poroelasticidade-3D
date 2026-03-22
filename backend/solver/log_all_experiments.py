"""
Log All Experiments

Reads ALL existing results (sensitivity, timeseries, surrogate, optimization,
FEM simulations) and registers each as an experiment in the lightweight tracker.

Run after R7, R8, R9, R10 are complete:
    python log_all_experiments.py
"""

import json
import os
import sys
from pathlib import Path

# Ensure the solver package is importable
sys.path.insert(0, str(Path(__file__).parent))

from experiment_tracker import log_experiment, list_experiments, get_summary

RESULTS_DIR = Path(__file__).parent / "results"


# ── Helpers ──────────────────────────────────────────────────────────────────


def _load_json(filepath: Path) -> dict | list | None:
    """Safely load a JSON file."""
    if not filepath.exists():
        return None
    try:
        return json.loads(filepath.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as exc:
        print(f"  [WARN] Could not parse {filepath.name}: {exc}")
        return None


def _file_duration_heuristic(filepath: Path) -> float | None:
    """Estimate duration from file metadata (created → modified)."""
    try:
        stat = filepath.stat()
        delta = stat.st_mtime - stat.st_ctime
        return round(max(delta, 0.1), 2)
    except OSError:
        return None


# ── Loggers per result type ──────────────────────────────────────────────────


def log_fem_simulations() -> int:
    """Log every FEM result file (fem-*.json, excluding *_progress.json)."""
    count = 0
    for f in sorted(RESULTS_DIR.glob("fem-*.json")):
        if "_progress" in f.name:
            continue
        data = _load_json(f)
        if data is None:
            continue

        params = {}
        metrics = {}

        # Extract parameters
        if isinstance(data, dict):
            for key in ("E", "nu", "alpha", "k", "phi", "mu_f", "Kf", "mesh_size", "dt", "T"):
                if key in data:
                    params[key] = data[key]
            mat = data.get("material", data.get("parameters", {}))
            if isinstance(mat, dict):
                params.update(mat)

            # Extract metrics
            for key in ("max_displacement", "max_pressure", "num_steps", "solve_time_s"):
                if key in data:
                    metrics[key] = data[key]

        duration = None
        if "solve_time_s" in metrics:
            duration = metrics["solve_time_s"]
        else:
            duration = _file_duration_heuristic(f)

        log_experiment(
            name=f"FEM Simulation {f.stem}",
            params=params,
            metrics=metrics,
            artifacts=[str(f)],
            tags=["simulation"],
            duration_s=duration,
            status="completed",
        )
        count += 1
    return count


def log_sensitivity_results() -> int:
    """Log sensitivity analysis results."""
    f = RESULTS_DIR / "sensitivity_results.json"
    data = _load_json(f)
    if data is None:
        return 0

    params = {}
    metrics = {}

    if isinstance(data, dict):
        params["sampling_method"] = data.get("sampling_method", "saltelli")
        params["num_simulations"] = data.get("num_simulations")

        most = data.get("most_influential", {})
        if isinstance(most, dict):
            metrics["most_influential_param"] = most.get("name")
            metrics["most_influential_S1"] = most.get("S1")

        parameters = data.get("parameters", [])
        if isinstance(parameters, list):
            metrics["num_parameters"] = len(parameters)
            for p in parameters:
                if isinstance(p, dict) and "name" in p:
                    metrics[f"S1_{p['name']}"] = p.get("S1")
                    metrics[f"ST_{p['name']}"] = p.get("ST")

    log_experiment(
        name="Sobol Sensitivity Analysis",
        params=params,
        metrics=metrics,
        artifacts=[str(f)],
        tags=["sensitivity"],
        duration_s=_file_duration_heuristic(f),
        status="completed",
    )
    return 1


def log_timeseries_results() -> int:
    """Log time-series analysis results."""
    f = RESULTS_DIR / "timeseries_results.json"
    data = _load_json(f)
    if data is None:
        return 0

    params = {}
    metrics = {}

    if isinstance(data, dict):
        params["num_points"] = data.get("num_points")
        params["num_steps"] = data.get("num_steps")

        stats = data.get("statistics", {})
        if isinstance(stats, dict):
            for field, field_stats in stats.items():
                if isinstance(field_stats, dict):
                    metrics[f"{field}_mean"] = field_stats.get("mean")
                    metrics[f"{field}_max"] = field_stats.get("max")

    log_experiment(
        name="Time-Series Analysis",
        params=params,
        metrics=metrics,
        artifacts=[str(f)],
        tags=["simulation"],
        duration_s=_file_duration_heuristic(f),
        status="completed",
    )
    return 1


def log_surrogate_models() -> int:
    """Log surrogate model training results if present."""
    count = 0
    surrogate_dir = RESULTS_DIR / "surrogate"
    if not surrogate_dir.exists():
        surrogate_dir = RESULTS_DIR

    for f in sorted(surrogate_dir.glob("surrogate*.json")):
        data = _load_json(f)
        if data is None:
            continue

        params = {}
        metrics = {}

        if isinstance(data, dict):
            for key in ("model_type", "n_samples", "n_features", "kernel", "degree", "hidden_layers"):
                if key in data:
                    params[key] = data[key]

            for key in ("r2", "R2", "r2_score", "mae", "MAE", "rmse", "RMSE", "speedup", "Speedup",
                         "train_time_s", "predict_time_s"):
                if key in data:
                    metrics[key] = data[key]

        log_experiment(
            name=f"Surrogate Training {f.stem}",
            params=params,
            metrics=metrics,
            artifacts=[str(f)],
            tags=["surrogate_training"],
            duration_s=metrics.get("train_time_s", _file_duration_heuristic(f)),
            status="completed",
        )
        count += 1
    return count


def log_optimization_results() -> int:
    """Log optimization results if present."""
    count = 0
    opt_dir = RESULTS_DIR / "optimization"
    if not opt_dir.exists():
        opt_dir = RESULTS_DIR

    for f in sorted(opt_dir.glob("optim*.json")):
        data = _load_json(f)
        if data is None:
            continue

        params = {}
        metrics = {}

        if isinstance(data, dict):
            for key in ("method", "n_iterations", "n_initial", "bounds", "objective_name"):
                if key in data:
                    params[key] = data[key]
            for key in ("best_objective", "objective", "best_params", "n_evaluations",
                         "convergence_iter"):
                if key in data:
                    metrics[key] = data[key]

        log_experiment(
            name=f"Optimization Run {f.stem}",
            params=params,
            metrics=metrics,
            artifacts=[str(f)],
            tags=["optimization"],
            duration_s=_file_duration_heuristic(f),
            status="completed",
        )
        count += 1
    return count


# ── Main ─────────────────────────────────────────────────────────────────────


def main() -> None:
    print("=" * 60)
    print("  Logging all existing results as experiments")
    print("=" * 60)

    total = 0

    print("\n[1/5] FEM simulations...")
    n = log_fem_simulations()
    print(f"       Logged {n} simulation(s)")
    total += n

    print("\n[2/5] Sensitivity analysis...")
    n = log_sensitivity_results()
    print(f"       Logged {n} sensitivity result(s)")
    total += n

    print("\n[3/5] Time-series analysis...")
    n = log_timeseries_results()
    print(f"       Logged {n} time-series result(s)")
    total += n

    print("\n[4/5] Surrogate models...")
    n = log_surrogate_models()
    print(f"       Logged {n} surrogate model(s)")
    total += n

    print("\n[5/5] Optimization runs...")
    n = log_optimization_results()
    print(f"       Logged {n} optimization run(s)")
    total += n

    print(f"\n{'=' * 60}")
    print(f"  Total experiments logged: {total}")
    print(f"{'=' * 60}")

    # Print summary
    summary = get_summary()
    print(f"\n  Summary:")
    print(f"    Total experiments : {summary['total_experiments']}")
    print(f"    Total compute time: {summary['total_compute_time_s']:.1f}s")
    print(f"    Best R²           : {summary['best_r2']}")
    print(f"    Best optimization : {summary['best_optimization']}")
    print(f"    By type           : {summary['by_type']}")


if __name__ == "__main__":
    main()
