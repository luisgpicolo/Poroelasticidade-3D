"""CLI entry point for the DVC pipeline stages.

Each dvc.yaml stage maps to one subcommand so that ``dvc repro`` can run
the whole pipeline end to end. Run it from a checkout of the repository
root with the ``[mlops]`` extra installed
(``pip install -e backend[mlops]``); the Docker images ship neither dvc
nor the repository root, so ``dvc repro`` does not work inside them:

    python -m backend.src.analytics.pipeline.run generate
    python -m backend.src.analytics.pipeline.run train
    python -m backend.src.analytics.pipeline.run evaluate
    python -m backend.src.analytics.pipeline.run sensitivity
    python -m backend.src.analytics.pipeline.run optimize

Heavy dependencies (sklearn, SALib, optuna, matplotlib, h5py) are imported
lazily inside each stage handler so this module imports cleanly without
the optional extras.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[4]
SOLVER_DIR = PROJECT_ROOT / "backend" / "solver"
PARAMS_FILE = PROJECT_ROOT / "params.yaml"
TRAINING_DIR = PROJECT_ROOT / "data" / "training"
MODELS_DIR = PROJECT_ROOT / "data" / "models"
EVALUATION_DIR = PROJECT_ROOT / "data" / "evaluation"
SOLVER_RESULTS_DIR = SOLVER_DIR / "results"

TARGET_NAMES = ["max_displacement", "max_pressure", "consolidation_time"]
# Serving/training feature order (surrogate_model.FEATURE_NAMES) and the
# column order written by generate_lhs_dataset.py (PARAM_NAMES there)
FEATURE_NAMES = ["permeability", "young_modulus", "biot_coefficient",
                 "porosity", "poisson_ratio"]
GENERATOR_PARAM_NAMES = ["permeability", "young_modulus", "poisson_ratio",
                         "biot_coefficient", "porosity"]
TARGET_FILES = {
    "max_displacement": "targets_displacement.npy",
    "max_pressure": "targets_pressure.npy",
    "consolidation_time": "targets_consolidation.npy",
}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def load_params_yaml() -> dict[str, Any]:
    """Load params.yaml from the repository root (empty dict if absent)."""
    if not PARAMS_FILE.exists():
        return {}
    import yaml

    with open(PARAMS_FILE) as f:
        return yaml.safe_load(f) or {}


def load_solver_module(name: str) -> ModuleType:
    """Import a script from backend/solver by file path.

    File-path loading keeps the standalone scripts usable both from the
    repo root (dvc repro) and inside the Docker images where the solver
    package lives at /app/solver.
    """
    path = SOLVER_DIR / f"{name}.py"
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load solver module from {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def _get_pyplot():
    """Return matplotlib.pyplot with the non-interactive Agg backend."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    return plt


# ---------------------------------------------------------------------------
# Stage: generate  (Terzaghi analytical LHS dataset)
# ---------------------------------------------------------------------------
def cmd_generate(_args: argparse.Namespace) -> int:
    module = load_solver_module("generate_lhs_dataset")
    cfg = module.load_params(str(PARAMS_FILE) if PARAMS_FILE.exists() else None)
    module.generate_dataset(
        n_samples=cfg["n_samples"],
        output_dir=str(TRAINING_DIR),
        seed=cfg["seed"],
        bounds=cfg["bounds"],
        n_z=cfg["n_z"],
        n_timesteps=cfg["n_timesteps"],
        n_fourier=cfg["n_fourier"],
    )
    return 0


# ---------------------------------------------------------------------------
# Stage: train  (classical surrogates on the LHS dataset)
# ---------------------------------------------------------------------------
def cmd_train(_args: argparse.Namespace) -> int:
    module = load_solver_module("surrogate_model")
    module.train_and_evaluate(
        data_dir=str(TRAINING_DIR),
        output_dir=str(MODELS_DIR),
        params_file=str(PARAMS_FILE) if PARAMS_FILE.exists() else None,
    )
    return 0


# ---------------------------------------------------------------------------
# Stage: evaluate  (held-out test metrics + plots for trained surrogates)
# ---------------------------------------------------------------------------
def _reorder_features(features):
    """Permute raw feature columns into FEATURE_NAMES (training) order."""
    param_names = None
    metadata_path = TRAINING_DIR / "metadata.json"
    if metadata_path.exists():
        with open(metadata_path) as f:
            param_names = json.load(f).get("param_names")
    if not param_names:
        param_names = GENERATOR_PARAM_NAMES
    return features[:, [param_names.index(name) for name in FEATURE_NAMES]]


def _load_test_split(features, targets) -> tuple:
    """Return (X_test, Y_test) using the split indices from metadata.json."""
    import numpy as np

    metadata_path = TRAINING_DIR / "metadata.json"
    if metadata_path.exists():
        with open(metadata_path) as f:
            metadata = json.load(f)
        test_idx = np.array(metadata["splits"]["test"], dtype=int)
    else:
        # Fallback: last 15% of samples (same fraction as the canonical split)
        n = features.shape[0]
        test_idx = np.arange(int(n * 0.85), n)
    return features[test_idx], targets[test_idx]


def _predict_all_models(X_scaled, scaler_Y):
    """Load each trained model from data/models and predict on X_scaled."""
    import joblib
    import numpy as np

    predictions: dict[str, Any] = {}

    gp_dir = MODELS_DIR / "gaussian_process"
    gp_preds = np.zeros((X_scaled.shape[0], len(TARGET_NAMES)))
    for t_idx, t_name in enumerate(TARGET_NAMES):
        gp = joblib.load(gp_dir / f"gp_{t_name}.joblib")
        gp_preds[:, t_idx] = gp.predict(X_scaled)
    predictions["gaussian_process"] = gp_preds

    mlp = joblib.load(MODELS_DIR / "mlp_neural_network" / "mlp_neural_network.joblib")
    predictions["mlp_neural_network"] = scaler_Y.inverse_transform(mlp.predict(X_scaled))

    rf = joblib.load(MODELS_DIR / "random_forest" / "random_forest.joblib")
    predictions["random_forest"] = rf.predict(X_scaled)

    return predictions


def cmd_evaluate(_args: argparse.Namespace) -> int:
    import joblib
    import numpy as np
    from sklearn.metrics import (
        max_error,
        mean_absolute_error,
        mean_squared_error,
        r2_score,
    )

    EVALUATION_DIR.mkdir(parents=True, exist_ok=True)

    eval_cfg = load_params_yaml().get("evaluation", {})
    metric_fns = {
        "r2": lambda yt, yp: round(float(r2_score(yt, yp)), 6),
        "mae": lambda yt, yp: round(float(mean_absolute_error(yt, yp)), 8),
        "rmse": lambda yt, yp: round(
            float(np.sqrt(mean_squared_error(yt, yp))), 8
        ),
        "max_error": lambda yt, yp: round(float(max_error(yt, yp)), 8),
    }
    metric_names = [
        m for m in eval_cfg.get("metrics", list(metric_fns)) if m in metric_fns
    ]
    if "r2" not in metric_names:
        # avg_r2 and the model comparison plot always need r2
        metric_names.insert(0, "r2")

    features = np.load(TRAINING_DIR / "features.npy")
    features = _reorder_features(features)
    targets = np.column_stack(
        [np.load(TRAINING_DIR / TARGET_FILES[t]) for t in TARGET_NAMES]
    )

    valid = np.all(np.isfinite(features), axis=1) & np.all(np.isfinite(targets), axis=1)
    X_test, Y_test = _load_test_split(features, targets)
    finite = np.all(np.isfinite(X_test), axis=1) & np.all(np.isfinite(Y_test), axis=1)
    X_test, Y_test = X_test[finite], Y_test[finite]

    scaler_X = joblib.load(MODELS_DIR / "scalers" / "scaler_X.joblib")
    scaler_Y = joblib.load(MODELS_DIR / "scalers" / "scaler_Y.joblib")
    X_test_s = scaler_X.transform(X_test)

    predictions = _predict_all_models(X_test_s, scaler_Y)

    report: dict[str, Any] = {
        "n_test_samples": int(X_test.shape[0]),
        "n_valid_samples": int(valid.sum()),
        "target_names": TARGET_NAMES,
        "metrics": metric_names,
        "models": {},
    }
    for name, preds in predictions.items():
        per_target = {}
        for t_idx, t_name in enumerate(TARGET_NAMES):
            y_true = Y_test[:, t_idx]
            y_pred = preds[:, t_idx]
            per_target[t_name] = {
                m: metric_fns[m](y_true, y_pred) for m in metric_names
            }
        report["models"][name] = {
            "metrics_per_target": per_target,
            "avg_r2": round(
                float(np.mean([m["r2"] for m in per_target.values()])), 6
            ),
        }

    report_path = EVALUATION_DIR / "evaluation_report.json"
    with open(report_path, "w") as f:
        json.dump(report, f, indent=2)
    print(f"[evaluate] Report saved to {report_path}")

    _plot_evaluation(Y_test, predictions, report)
    return 0


def _plot_evaluation(Y_test, predictions, report) -> None:
    """Render the three evaluation plots declared in dvc.yaml."""
    import numpy as np

    plt = _get_pyplot()

    # 1. Predicted vs actual (max_displacement) per model
    fig, axes = plt.subplots(1, len(predictions), figsize=(5 * len(predictions), 4))
    for ax, (name, preds) in zip(np.atleast_1d(axes), predictions.items()):
        y_true = Y_test[:, 0]
        y_pred = preds[:, 0]
        ax.scatter(y_true, y_pred, s=12, alpha=0.7)
        lims = [min(y_true.min(), y_pred.min()), max(y_true.max(), y_pred.max())]
        ax.plot(lims, lims, "k--", linewidth=1)
        ax.set_title(name)
        ax.set_xlabel("actual max_displacement")
        ax.set_ylabel("predicted")
    fig.tight_layout()
    fig.savefig(EVALUATION_DIR / "predictions_vs_actual.png", dpi=120)
    plt.close(fig)

    # 2. Residuals (max_displacement) per model
    fig, ax = plt.subplots(figsize=(8, 4))
    for name, preds in predictions.items():
        residuals = preds[:, 0] - Y_test[:, 0]
        ax.scatter(Y_test[:, 0], residuals, s=12, alpha=0.6, label=name)
    ax.axhline(0.0, color="k", linewidth=1)
    ax.set_xlabel("actual max_displacement")
    ax.set_ylabel("residual")
    ax.legend()
    fig.tight_layout()
    fig.savefig(EVALUATION_DIR / "residuals.png", dpi=120)
    plt.close(fig)

    # 3. Model comparison (avg R2 across targets)
    fig, ax = plt.subplots(figsize=(6, 4))
    names = list(report["models"].keys())
    avg_r2 = [report["models"][n]["avg_r2"] for n in names]
    ax.bar(names, avg_r2)
    ax.set_ylabel("average R2 (test set)")
    ax.set_ylim(0.0, 1.05)
    fig.tight_layout()
    fig.savefig(EVALUATION_DIR / "model_comparison.png", dpi=120)
    plt.close(fig)

    print(f"[evaluate] Plots saved to {EVALUATION_DIR}")


# ---------------------------------------------------------------------------
# Stage: sensitivity  (Sobol indices via SALib)
# ---------------------------------------------------------------------------
def cmd_sensitivity(_args: argparse.Namespace) -> int:
    params = load_params_yaml().get("sensitivity", {})
    module = load_solver_module("sensitivity_analysis")
    module.main(
        n_samples=params.get("n_samples"),
        seed=params.get("seed"),
    )
    _plot_sensitivity_bar_chart()
    return 0


def _plot_sensitivity_bar_chart() -> None:
    import numpy as np

    results_file = SOLVER_RESULTS_DIR / "sensitivity_results.json"
    with open(results_file) as f:
        result = json.load(f)

    plt = _get_pyplot()
    param_names = result["parameters"]
    outputs = result["outputs"]

    fig, axes = plt.subplots(1, len(outputs), figsize=(5 * len(outputs), 4))
    for ax, (metric, data) in zip(np.atleast_1d(axes), outputs.items()):
        x = np.arange(len(param_names))
        width = 0.38
        ax.bar(x - width / 2, data["S1"], width, label="S1")
        ax.bar(x + width / 2, data["ST"], width, label="ST")
        ax.set_xticks(x)
        ax.set_xticklabels(param_names, rotation=45, ha="right")
        ax.set_title(metric)
        ax.legend()
    fig.tight_layout()
    chart_path = SOLVER_RESULTS_DIR / "sensitivity_bar_chart.png"
    fig.savefig(chart_path, dpi=120)
    plt.close(fig)
    print(f"[sensitivity] Bar chart saved to {chart_path}")


# ---------------------------------------------------------------------------
# Stage: optimize  (multi-objective Bayesian optimization via Optuna)
# ---------------------------------------------------------------------------
def cmd_optimize(_args: argparse.Namespace) -> int:
    module = load_solver_module("optimization")
    module.main()
    _plot_pareto_front()
    return 0


def _plot_pareto_front() -> None:
    results_file = SOLVER_RESULTS_DIR / "optimization_results.json"
    with open(results_file) as f:
        result = json.load(f)

    plt = _get_pyplot()
    pareto = result.get("pareto_front", [])
    trials = [
        t for t in result.get("all_trials", [])
        if t.get("displacement") is not None and t.get("consolidation_time") is not None
    ]

    fig, ax = plt.subplots(figsize=(7, 5))
    if trials:
        ax.scatter(
            [t["displacement"] for t in trials],
            [t["consolidation_time"] for t in trials],
            s=10, alpha=0.3, label="trials",
        )
    if pareto:
        ax.plot(
            [p["displacement"] for p in pareto],
            [p["consolidation_time"] for p in pareto],
            "o-", color="crimson", label="Pareto front",
        )
    ax.set_xlabel("max displacement [m]")
    ax.set_ylabel("consolidation time t90 [s]")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.legend()
    fig.tight_layout()
    chart_path = SOLVER_RESULTS_DIR / "pareto_front.png"
    fig.savefig(chart_path, dpi=120)
    plt.close(fig)
    print(f"[optimize] Pareto front plot saved to {chart_path}")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m backend.src.analytics.pipeline.run",
        description="Run one stage of the poroelasticity ML pipeline (dvc.yaml).",
    )
    subparsers = parser.add_subparsers(dest="stage", required=True)

    handlers = {
        "generate": (cmd_generate, "Generate the LHS training dataset (Terzaghi)"),
        "train": (cmd_train, "Train GP/MLP/RF surrogate models"),
        "evaluate": (cmd_evaluate, "Evaluate trained surrogates on the test split"),
        "sensitivity": (cmd_sensitivity, "Run Sobol sensitivity analysis"),
        "optimize": (cmd_optimize, "Run multi-objective Bayesian optimization"),
    }
    for stage, (handler, help_text) in handlers.items():
        sub = subparsers.add_parser(stage, help=help_text)
        sub.set_defaults(handler=handler)

    args = parser.parse_args(argv)
    return args.handler(args)


if __name__ == "__main__":
    sys.exit(main())
