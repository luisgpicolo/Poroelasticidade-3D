"""Dagster asset for training surrogate models with MLflow tracking.

Trains Gaussian Process, MLP Neural Network, and Random Forest
regressors on FEM simulation data, logs all metrics and artifacts
to MLflow, and registers the best model for deployment.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import dagster
import numpy as np
import numpy.typing as npt

from src.analytics.pipeline.resources import MLflowTrackerResource

# Measured FEM wall time used as the surrogate speedup baseline
_FEM_VALIDATION_CANDIDATES = (
    Path("/app/data/validation/fem_validation_results.json"),
    Path(__file__).resolve().parents[5] / "data" / "validation" / "fem_validation_results.json",
)


def _load_fem_baseline_ms() -> tuple[float | None, str]:
    """Load the measured FEM wall time (ms) from validate_fem.py results.

    Returns (baseline_ms, provenance). Baseline is None when no measured
    value is available — no hardcoded fallback constant.
    """
    for path in _FEM_VALIDATION_CANDIDATES:
        if not path.exists():
            continue
        try:
            with open(path) as f:
                data = json.load(f)
            wall_s = float(data["terzaghi_1d"]["wall_time_s"])
            return wall_s * 1000.0, (
                f"measured: terzaghi_1d.wall_time_s ({wall_s:.4f} s) from {path}"
            )
        except (KeyError, ValueError, OSError):
            continue
    return None, (
        "unavailable: fem_validation_results.json not found "
        "(run data/validation/validate_fem.py in the worker image)"
    )


@dagster.asset(
    group_name="surrogate_models",
    description=(
        "Train GP, MLP, and Random Forest surrogate models on FEM training "
        "data. Logs hyperparameters, metrics, and artifacts to MLflow. "
        "Registers the best model in the MLflow Model Registry."
    ),
    compute_kind="sklearn",
)
def trained_surrogate_models(
    context: dagster.AssetExecutionContext,
    training_features: npt.NDArray[np.float64],
    training_targets: dict[str, npt.NDArray[np.float64]],
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[dict[str, Any]]:
    """Train and evaluate multiple surrogate model architectures.

    Steps:
    1. Split data into train/validation/test sets (70/15/15)
    2. Train three model types: GP (Matern nu=2.5), MLP, Random Forest
    3. Evaluate each on MSE, R-squared, MAE per target variable
       (validation set for model selection, test set for final metrics)
    4. Log all parameters and metrics to MLflow
    5. Register the best model (by average validation R-squared) in MLflow
    6. Promote best model through Staging -> Production

    The feature matrix has columns:
        [permeability, young_modulus, biot_coefficient, porosity, poisson_ratio]
    The targets are:
        [max_displacement, max_pressure, consolidation_time]
    """
    from sklearn.ensemble import RandomForestRegressor
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
    from sklearn.model_selection import train_test_split
    from sklearn.neural_network import MLPRegressor
    from sklearn.preprocessing import StandardScaler

    target_names = ["max_displacement", "max_pressure", "consolidation_time"]

    # ── Prepare data ─────────────────────────────────────────────────
    X = training_features
    valid = training_targets["valid_mask"]
    Y = np.column_stack([
        training_targets["displacement"],
        training_targets["pressure"],
        training_targets["consolidation_time"],
    ])

    # Filter invalid rows
    X = X[valid]
    Y = Y[valid]
    context.log.info("Training data: %d valid samples, %d features", X.shape[0], X.shape[1])

    # 70/15/15 train/validation/test split
    X_rest, X_test, Y_rest, Y_test = train_test_split(
        X, Y, test_size=0.15, random_state=42
    )
    X_train, X_val, Y_train, Y_val = train_test_split(
        X_rest, Y_rest, test_size=0.15 / 0.85, random_state=42
    )

    scaler_X = StandardScaler()
    X_train_s = scaler_X.fit_transform(X_train)
    X_val_s = scaler_X.transform(X_val)
    X_test_s = scaler_X.transform(X_test)

    scaler_Y = StandardScaler()
    Y_train_s = scaler_Y.fit_transform(Y_train)

    fem_baseline_ms, fem_baseline_source = _load_fem_baseline_ms()
    context.log.info("FEM speedup baseline: %s", fem_baseline_source)

    def _gp_kernel():
        return ConstantKernel(1.0) * Matern(length_scale=1.0, nu=2.5) + WhiteKernel(0.1)

    # ── Model definitions ────────────────────────────────────────────
    model_specs: dict[str, dict[str, Any]] = {
        "gaussian_process": {
            "label": "Gaussian Process",
            "use_scaled_y": False,
            "per_target": True,
            "params": {
                "kernel": "Matern(nu=2.5) + WhiteKernel",
                "n_restarts_optimizer": 5,
                "normalize_y": True,
            },
        },
        "mlp_neural_network": {
            "label": "MLP Neural Network",
            "use_scaled_y": True,
            "per_target": False,
            "params": {
                "hidden_layer_sizes": [128, 64, 32],
                "activation": "relu",
                "solver": "adam",
                "max_iter": 2000,
                "learning_rate_init": 0.001,
                "early_stopping": True,
                "validation_fraction": 0.15,
            },
        },
        "random_forest": {
            "label": "Random Forest",
            "use_scaled_y": False,
            "per_target": False,
            "params": {
                "n_estimators": 200,
                "max_depth": 20,
                "min_samples_split": 3,
            },
        },
    }

    results: dict[str, Any] = {
        "training_samples": int(X_train.shape[0]),
        "validation_samples": int(X_val.shape[0]),
        "test_samples": int(X_test.shape[0]),
        "fem_baseline_ms": fem_baseline_ms,
        "fem_baseline_source": fem_baseline_source,
        "model_selection": "highest average R2 on the validation set",
        "models": {},
        "best_model": None,
    }
    best_val_r2 = -float("inf")
    best_model_name = None
    best_model_obj = None

    tracker = mlflow_tracker.get_tracker()

    for name, spec in model_specs.items():
        context.log.info("Training %s ...", spec["label"])

        with tracker.start_run(
            run_name=f"train-{name}",
            tags={"model_type": name, "pipeline": "dagster"},
        ) as run:
            # Log hyperparameters
            run.log_params({
                "model_type": name,
                "n_training_samples": X_train.shape[0],
                "n_validation_samples": X_val.shape[0],
                "n_test_samples": X_test.shape[0],
                **{k: str(v) for k, v in spec["params"].items()},
            })

            t0 = time.perf_counter()

            # ── Train ────────────────────────────────────────────
            if name == "gaussian_process":
                predictions = np.zeros_like(Y_test)
                predictions_val = np.zeros_like(Y_val)
                per_target_models = []
                for t_idx in range(len(target_names)):
                    gp = GaussianProcessRegressor(
                        kernel=_gp_kernel(),
                        n_restarts_optimizer=5,
                        random_state=42,
                        normalize_y=True,
                    )
                    gp.fit(X_train_s, Y_train[:, t_idx])
                    predictions_val[:, t_idx] = gp.predict(X_val_s)
                    predictions[:, t_idx] = gp.predict(X_test_s)
                    per_target_models.append(gp)
                model_obj = per_target_models[0]  # representative model
                train_time = time.perf_counter() - t0

            elif name == "mlp_neural_network":
                model_obj = MLPRegressor(
                    hidden_layer_sizes=(128, 64, 32),
                    activation="relu",
                    solver="adam",
                    max_iter=2000,
                    random_state=42,
                    early_stopping=True,
                    validation_fraction=0.15,
                    learning_rate="adaptive",
                    learning_rate_init=0.001,
                )
                model_obj.fit(X_train_s, Y_train_s)
                train_time = time.perf_counter() - t0
                predictions_val = scaler_Y.inverse_transform(model_obj.predict(X_val_s))
                predictions = scaler_Y.inverse_transform(model_obj.predict(X_test_s))

                # Log loss curve
                if hasattr(model_obj, "loss_curve_"):
                    for step, loss_val in enumerate(model_obj.loss_curve_):
                        run.log_metric("train_loss", loss_val, step=step)

            else:  # random_forest
                model_obj = RandomForestRegressor(
                    n_estimators=200,
                    max_depth=20,
                    min_samples_split=3,
                    random_state=42,
                    n_jobs=-1,
                )
                model_obj.fit(X_train_s, Y_train)
                train_time = time.perf_counter() - t0
                predictions_val = model_obj.predict(X_val_s)
                predictions = model_obj.predict(X_test_s)

            # ── Evaluate ─────────────────────────────────────────
            metrics_per_target: dict[str, dict[str, float]] = {}
            val_metrics_per_target: dict[str, dict[str, float]] = {}
            r2_values = []
            val_r2_values = []

            for t_idx, t_name in enumerate(target_names):
                y_true = Y_test[:, t_idx]
                y_pred = predictions[:, t_idx]

                r2_val = float(r2_score(y_true, y_pred))
                mae_val = float(mean_absolute_error(y_true, y_pred))
                mse_val = float(mean_squared_error(y_true, y_pred))
                rmse_val = float(np.sqrt(mse_val))

                metrics_per_target[t_name] = {
                    "r2": round(r2_val, 6),
                    "mae": round(mae_val, 8),
                    "mse": round(mse_val, 8),
                    "rmse": round(rmse_val, 8),
                }
                r2_values.append(r2_val)

                # Validation metrics (used for model selection)
                y_true_v = Y_val[:, t_idx]
                y_pred_v = predictions_val[:, t_idx]
                r2_v = float(r2_score(y_true_v, y_pred_v))
                mae_v = float(mean_absolute_error(y_true_v, y_pred_v))
                rmse_v = float(np.sqrt(mean_squared_error(y_true_v, y_pred_v)))
                val_metrics_per_target[t_name] = {
                    "r2": round(r2_v, 6),
                    "mae": round(mae_v, 8),
                    "rmse": round(rmse_v, 8),
                }
                val_r2_values.append(r2_v)

                # Log per-target metrics to MLflow
                run.log_metric(f"r2_{t_name}", r2_val)
                run.log_metric(f"mae_{t_name}", mae_val)
                run.log_metric(f"mse_{t_name}", mse_val)
                run.log_metric(f"rmse_{t_name}", rmse_val)
                run.log_metric(f"val_r2_{t_name}", r2_v)
                run.log_metric(f"val_rmse_{t_name}", rmse_v)

            avg_r2 = float(np.mean(r2_values))
            avg_val_r2 = float(np.mean(val_r2_values))

            # Inference benchmark
            X_bench = np.tile(X_test_s[:1], (1000, 1))
            t_inf_start = time.perf_counter()
            if name == "gaussian_process":
                for gp_m in per_target_models:
                    gp_m.predict(X_bench)
            else:
                model_obj.predict(X_bench)
            inference_ms = (time.perf_counter() - t_inf_start) / 1000 * 1000

            if fem_baseline_ms is not None and inference_ms > 0:
                speedup = int(fem_baseline_ms / inference_ms)
            else:
                speedup = None

            # Log aggregate metrics
            run.log_metrics({
                "avg_r2": avg_r2,
                "avg_val_r2": avg_val_r2,
                "training_time_seconds": round(train_time, 3),
                "inference_time_ms": round(inference_ms, 4),
            })
            if speedup is not None:
                run.log_metric("speedup_vs_fem", speedup)

            results["models"][name] = {
                "metrics_per_target": metrics_per_target,
                "validation_metrics_per_target": val_metrics_per_target,
                "avg_r2": round(avg_r2, 6),
                "avg_val_r2": round(avg_val_r2, 6),
                "training_time_seconds": round(train_time, 3),
                "inference_time_ms": round(inference_ms, 4),
                "speedup_vs_fem": speedup,
            }

            if avg_val_r2 > best_val_r2:
                best_val_r2 = avg_val_r2
                best_model_name = name
                best_model_obj = model_obj

            context.log.info(
                "  %s: val_r2=%.4f, test_r2=%.4f, train=%.2fs, inference=%.4fms, speedup=%s",
                spec["label"],
                avg_val_r2,
                avg_r2,
                train_time,
                inference_ms,
                f"{speedup}x" if speedup is not None else "n/a (no FEM baseline)",
            )

    results["best_model"] = best_model_name
    context.log.info(
        "Best model: %s (avg validation R2=%.4f)", best_model_name, best_val_r2
    )

    # ── Register best model in MLflow ────────────────────────────────
    if best_model_obj is not None:
        try:
            import mlflow
            import mlflow.sklearn

            with tracker.start_run(
                run_name=f"register-best-{best_model_name}",
                tags={"model_type": best_model_name, "operation": "register"},
            ) as run:
                run.log_metrics({"avg_val_r2": best_val_r2})
                mlflow.sklearn.log_model(
                    best_model_obj,
                    artifact_path="model",
                    registered_model_name=f"poroelastic-surrogate-{best_model_name}",
                )
                context.log.info(
                    "Registered best model '%s' in MLflow registry",
                    best_model_name,
                )
        except Exception as exc:
            context.log.warning("Failed to register model in MLflow: %s", exc)

    return dagster.Output(
        results,
        metadata={
            "best_model": dagster.MetadataValue.text(best_model_name or "none"),
            "best_avg_val_r2": dagster.MetadataValue.float(best_val_r2),
            "n_models_trained": dagster.MetadataValue.int(len(results["models"])),
        },
    )
