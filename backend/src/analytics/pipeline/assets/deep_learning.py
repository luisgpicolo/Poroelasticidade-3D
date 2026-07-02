"""Dagster assets for the deep learning surrogates (FNO and PINN).

Trains the PyTorch-based FNO and PINN surrogates on the HDF5 dataset
produced by the generate-training-data stage, via the DeepXDESurrogate
adapter, logging metrics to MLflow like the classical surrogate assets.

Both assets require the [ml] extra (PyTorch). The torch import is guarded
so the asset fails with a clear message instead of an ImportError when
torch is not installed in the image.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import dagster
import numpy as np

from src.analytics.pipeline.resources import MLflowTrackerResource

TRAINING_H5_ENV_VAR = "TRAINING_H5_PATH"
DEFAULT_TRAINING_H5 = "/app/data/training/training_data.h5"


def _require_torch() -> None:
    """Fail with a clear message when PyTorch is not installed."""
    try:
        import torch  # noqa: F401
    except ImportError as exc:
        raise dagster.Failure(
            "PyTorch is not installed in this image. Install the [ml] extra "
            "(pip install '.[ml]') to train the FNO/PINN surrogates."
        ) from exc


def _load_pointwise_dataset(context: dagster.AssetExecutionContext) -> np.ndarray:
    """Build pointwise training rows from the HDF5 LHS dataset.

    Each of the N samples contributes n_z rows of the form
    [k, E, nu, alpha, phi, z | u_z, p, sigma] (all min-max / z-score
    normalised), using the last timestep — the same mapping used by
    data/training/train_fno.py and train_pinn.py.
    """
    import h5py

    h5_path = os.environ.get(TRAINING_H5_ENV_VAR, DEFAULT_TRAINING_H5)
    if not Path(h5_path).exists():
        raise dagster.Failure(
            f"Training dataset not found at {h5_path}. Run the DVC stage "
            "generate-training-data first (or point TRAINING_H5_PATH to the "
            "HDF5 file)."
        )

    with h5py.File(h5_path, "r") as hf:
        params = np.array(hf["parameters"], dtype=np.float64)              # (N, 5)
        disp = np.array(hf["displacement_fields"], dtype=np.float64)[:, -1, :]
        pres = np.array(hf["pressure_fields"], dtype=np.float64)[:, -1, :]
        stress = np.array(hf["stress_fields"], dtype=np.float64)[:, -1, :]
        z_coords = np.array(hf["z_coords"], dtype=np.float64)              # (n_z,)

    n_samples, n_z = disp.shape

    # Normalise parameters to [0, 1]
    p_min = params.min(axis=0)
    p_range = params.max(axis=0) - p_min
    p_range[p_range < 1e-30] = 1.0
    params_norm = (params - p_min) / p_range

    # Normalise z to [0, 1]
    z_range = z_coords.max() - z_coords.min()
    if z_range < 1e-30:
        z_range = 1.0
    z_norm = (z_coords - z_coords.min()) / z_range

    # Normalise fields (z-score per field)
    fields = np.stack([disp, pres, stress], axis=-1)  # (N, n_z, 3)
    means = fields.reshape(-1, 3).mean(axis=0)
    stds = fields.reshape(-1, 3).std(axis=0)
    stds[stds < 1e-30] = 1.0
    fields_norm = (fields - means) / stds

    rows = np.zeros((n_samples * n_z, 6 + 3))
    for i in range(n_samples):
        base = i * n_z
        rows[base:base + n_z, :5] = params_norm[i]
        rows[base:base + n_z, 5] = z_norm
        rows[base:base + n_z, 6:] = fields_norm[i]

    context.log.info(
        "Loaded %d samples x %d z-nodes -> %d pointwise rows from %s",
        n_samples, n_z, rows.shape[0], h5_path,
    )
    return rows


def _train_deep_surrogate(
    context: dagster.AssetExecutionContext,
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
    model_type: str,
    config: dict[str, Any],
) -> dagster.Output[dict[str, Any]]:
    """Shared training body for the FNO and PINN assets."""
    _require_torch()

    from src.analytics.adapters.deepxde_surrogate import DeepXDESurrogate

    data = _load_pointwise_dataset(context)

    adapter = DeepXDESurrogate()
    run_result = adapter.train({"model_type": model_type, **config}, data)

    if run_result.status.value != "completed":
        raise dagster.Failure(
            f"{model_type.upper()} training failed (run {run_result.id}); "
            "see the adapter logs for details."
        )

    loss_history = getattr(run_result, "loss_history", {})
    test_metrics = getattr(run_result, "test_metrics", {})
    n_epochs = len(loss_history.get("train_loss", []))

    # Log to MLflow following the classical surrogate assets
    tracker = mlflow_tracker.get_tracker()
    with tracker.start_run(
        run_name=f"train-{model_type}",
        tags={"model_type": model_type, "pipeline": "dagster"},
    ) as run:
        run.log_params({
            "model_type": model_type,
            "n_training_rows": data.shape[0],
            **{k: str(v) for k, v in config.items()},
        })
        for step, (tr, vl) in enumerate(
            zip(loss_history.get("train_loss", []), loss_history.get("val_loss", []))
        ):
            run.log_metric("train_loss", tr, step=step)
            run.log_metric("val_loss", vl, step=step)
        run.log_metrics({
            "final_train_loss": float(run_result.train_loss or 0.0),
            "best_val_loss": float(run_result.val_loss or 0.0),
            "epochs_trained": n_epochs,
            **{k: float(v) for k, v in test_metrics.items()},
        })

    context.log.info(
        "%s training complete: %d epochs, best val_loss=%.6f",
        model_type.upper(), n_epochs, float(run_result.val_loss or 0.0),
    )

    result = {
        "model_type": model_type,
        "run_id": run_result.id,
        "model_id": run_result.model_id,
        "epochs_trained": n_epochs,
        "train_loss": float(run_result.train_loss or 0.0),
        "best_val_loss": float(run_result.val_loss or 0.0),
        "test_metrics": test_metrics,
        "config": config,
    }
    return dagster.Output(
        result,
        metadata={
            "epochs_trained": dagster.MetadataValue.int(n_epochs),
            "best_val_loss": dagster.MetadataValue.float(
                float(run_result.val_loss or 0.0)
            ),
            "test_r2": dagster.MetadataValue.float(
                float(test_metrics.get("r2", 0.0))
            ),
        },
    )


@dagster.asset(
    group_name="surrogate_models",
    description=(
        "Train the Fourier Neural Operator (FNO, with MC Dropout) surrogate "
        "on the HDF5 LHS dataset. Requires PyTorch ([ml] extra); logs "
        "hyperparameters, loss curves, and test metrics to MLflow."
    ),
    compute_kind="pytorch",
)
def train_fno(
    context: dagster.AssetExecutionContext,
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[dict[str, Any]]:
    """Train the FNO surrogate with early stopping (patience 10)."""
    config = {
        "modes": 10,
        "width": 64,
        "n_layers": 4,
        "epochs": 200,
        "learning_rate": 1e-3,
        "batch_size": 32,
        "patience": 10,
        "n_inputs": 6,
    }
    return _train_deep_surrogate(context, mlflow_tracker, "fno", config)


@dagster.asset(
    group_name="surrogate_models",
    description=(
        "Train the Physics-Informed Neural Network (PINN) surrogate on the "
        "HDF5 LHS dataset. Requires PyTorch ([ml] extra); logs "
        "hyperparameters, loss curves, and validation loss to MLflow."
    ),
    compute_kind="pytorch",
)
def train_pinn(
    context: dagster.AssetExecutionContext,
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[dict[str, Any]]:
    """Train the PINN surrogate with early stopping (patience 10)."""
    config = {
        "layers": [64, 64, 64],
        "epochs": 200,
        "learning_rate": 1e-3,
        "batch_size": 64,
        "pde_weight": 0.1,
        "data_weight": 1.0,
        "patience": 10,
        "n_inputs": 6,
    }
    return _train_deep_surrogate(context, mlflow_tracker, "pinn", config)
