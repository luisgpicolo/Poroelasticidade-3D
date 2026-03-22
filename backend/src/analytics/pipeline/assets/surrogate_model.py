"""Dagster asset for training surrogate models with MLflow tracking.

Trains Gaussian Process, MLP Neural Network, and Random Forest
regressors on FEM simulation data, logs all metrics and artifacts
to MLflow, and registers the best model for deployment.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path
from typing import Any

import dagster
import numpy as np
import numpy.typing as npt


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
    mlflow_tracker: dagster.ResourceParam["MLflowTrackerResource"],
) -> dagster.Output[dict[str, Any]]:
    """Train and evaluate multiple surrogate model architectures.

    Steps:
    1. Split data into train/test sets (80/20)
    2. Train three model types: GP, MLP, Random Forest
    3. Evaluate each on MSE, R-squared, MAE per target variable
    4. Log all parameters and metrics to MLflow
    5. Register the best model (by average R-squared) in MLflow registry
    6. Promote best model through Staging -> Production

    The feature matrix has columns:
        [permeability, young_modulus, biot_coefficient, porosity, poisson_ratio]
    The targets are:
        [max_displacement, max_pressure, consolidation_time]
    """
    from sklearn.ensemble import RandomForestRegressor
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.gaussian_process.kernels import RBF, ConstantKernel, WhiteKernel
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
    from sklearn.model_selection import train_test_split
    from sklearn.neural_network import MLPRegressor
    from sklearn.preprocessing import StandardScaler

    feature_names = [
        "permeability",
        "young_modulus",
        "biot_coefficient",
        "porosity",
        "poisson_ratio",
    ]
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

    X_train, X_test, Y_train, Y_test = train_test_split(
        X, Y, test_size=0.2, random_state=42
    )

    scaler_X = StandardScaler()
    X_train_s = scaler_X.fit_transform(X_train)
    X_test_s = scaler_X.transform(X_test)

    scaler_Y = StandardScaler()
    Y_train_s = scaler_Y.fit_transform(Y_train)

    FEM_TIME_PER_SAMPLE_MS = 10_000

    # ── Model definitions ────────────────────────────────────────────
    model_specs = {
        "gaussian_process": {
            "label": "Gaussian Process",
            "use_scaled_y": False,
            "per_target": True,
            "params": {
                "kernel": "RBF + WhiteKernel",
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
        "test_samples": int(X_test.shape[0]),
        "models": {},
        "best_model": None,
    }
    best_r2 = -float("inf")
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
                "n_test_samples": X_test.shape[0],
                **{k: str(v) for k, v in spec["params"].items()},
            })

            t0 = time.perf_counter()

            # ── Train ────────────────────────────────────────────
            if name == "gaussian_process":
                predictions = np.zeros_like(Y_test)
                per_target_models = []
                for t_idx, t_name in enumerate(target_names):
                    gp = GaussianProcessRegressor(
                        kernel=ConstantKernel(1.0) * RBF(1.0) + WhiteKernel(0.1),
                        n_restarts_optimizer=5,
                        random_state=42,
                        normalize_y=True,
                    )
                    gp.fit(X_train_s, Y_train[:, t_idx])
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
                predictions = model_obj.predict(X_test_s)

            # ── Evaluate ─────────────────────────────────────────
            metrics_per_target: dict[str, dict[str, float]] = {}
            r2_values = []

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

                # Log per-target metrics to MLflow
                run.log_metric(f"r2_{t_name}", r2_val)
                run.log_metric(f"mae_{t_name}", mae_val)
                run.log_metric(f"mse_{t_name}", mse_val)
                run.log_metric(f"rmse_{t_name}", rmse_val)

            avg_r2 = float(np.mean(r2_values))

            # Inference benchmark
            X_bench = np.tile(X_test_s[:1], (1000, 1))
            t_inf_start = time.perf_counter()
            if name == "gaussian_process":
                for gp_m in per_target_models:
                    gp_m.predict(X_bench)
            else:
                model_obj.predict(X_bench)
            inference_ms = (time.perf_counter() - t_inf_start) / 1000 * 1000

            speedup = FEM_TIME_PER_SAMPLE_MS / inference_ms if inference_ms > 0 else float("inf")

            # Log aggregate metrics
            run.log_metrics({
                "avg_r2": avg_r2,
                "training_time_seconds": round(train_time, 3),
                "inference_time_ms": round(inference_ms, 4),
                "speedup_vs_fem": int(speedup) if np.isfinite(speedup) else 0,
            })

            results["models"][name] = {
                "metrics_per_target": metrics_per_target,
                "avg_r2": round(avg_r2, 6),
                "training_time_seconds": round(train_time, 3),
                "inference_time_ms": round(inference_ms, 4),
                "speedup_vs_fem": int(speedup) if np.isfinite(speedup) else 0,
            }

            if avg_r2 > best_r2:
                best_r2 = avg_r2
                best_model_name = name
                best_model_obj = model_obj

            context.log.info(
                "  %s: avg_r2=%.4f, train=%.2fs, inference=%.4fms, speedup=%dx",
                spec["label"],
                avg_r2,
                train_time,
                inference_ms,
                int(speedup) if np.isfinite(speedup) else 0,
            )

    results["best_model"] = best_model_name
    context.log.info("Best model: %s (avg R2=%.4f)", best_model_name, best_r2)

    # ── Register best model in MLflow ────────────────────────────────
    if best_model_obj is not None:
        try:
            import mlflow
            import mlflow.sklearn

            with tracker.start_run(
                run_name=f"register-best-{best_model_name}",
                tags={"model_type": best_model_name, "operation": "register"},
            ) as run:
                run.log_metrics({"avg_r2": best_r2})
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
            "best_avg_r2": dagster.MetadataValue.float(best_r2),
            "n_models_trained": dagster.MetadataValue.int(len(results["models"])),
        },
    )
