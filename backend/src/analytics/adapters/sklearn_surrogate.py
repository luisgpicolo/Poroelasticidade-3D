"""scikit-learn adapter formally implementing the ``MLModelPort``.

Wraps the three classical surrogate architectures used by the MLOps
pipeline (``src.analytics.pipeline.assets.surrogate_model``):

- Gaussian Process regression with a Matern(nu=2.5) kernel (per target),
- MLP neural network regressor,
- Random Forest regressor.

The estimator builders and metric computation live here so both this
adapter and the Dagster training asset share a single definition
(no duplicated hyperparameters).

The models predict scalar quantities of interest per simulation:
``[max_displacement, max_pressure, consolidation_time]`` — matching the
pipeline's training targets. ``Prediction.displacement_field`` and
``Prediction.pressure_field`` therefore carry 1x1 arrays with the scalar
maxima rather than full nodal fields.
"""

from __future__ import annotations

import io
import logging
import time
import uuid
from datetime import datetime
from typing import Any

import joblib
import numpy as np
import numpy.typing as npt
from sklearn.ensemble import RandomForestRegressor
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPRegressor
from sklearn.preprocessing import StandardScaler

from ..domain.entities import (
    Prediction,
    SurrogateModelType,
    TrainingRun,
    TrainingStatus,
)
from ..domain.ports import MLModelPort

logger = logging.getLogger(__name__)

# Default feature order used across the analytics context (see
# src/analytics/service.py PARAMETER_NAMES and the training pipeline).
DEFAULT_PARAM_ORDER = [
    "permeability",
    "young_modulus",
    "biot_coefficient",
    "porosity",
    "poisson_ratio",
]
DEFAULT_TARGET_NAMES = ["max_displacement", "max_pressure", "consolidation_time"]

_SKLEARN_MODEL_TYPES = {
    SurrogateModelType.GAUSSIAN_PROCESS.value,
    SurrogateModelType.MLP.value,
    SurrogateModelType.RANDOM_FOREST.value,
}


# ---------------------------------------------------------------------------
# Estimator builders (shared with the Dagster pipeline asset)
# ---------------------------------------------------------------------------

def build_gp_kernel():
    """Return the GP kernel used across the project: C * Matern(nu=2.5) + White."""
    return ConstantKernel(1.0) * Matern(length_scale=1.0, nu=2.5) + WhiteKernel(0.1)


def build_gp_regressor() -> GaussianProcessRegressor:
    """Build the project-standard Gaussian Process regressor (single target)."""
    return GaussianProcessRegressor(
        kernel=build_gp_kernel(),
        n_restarts_optimizer=5,
        random_state=42,
        normalize_y=True,
    )


def build_mlp_regressor() -> MLPRegressor:
    """Build the project-standard MLP regressor (multi-output, scaled targets)."""
    return MLPRegressor(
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


def build_random_forest_regressor() -> RandomForestRegressor:
    """Build the project-standard Random Forest regressor (multi-output)."""
    return RandomForestRegressor(
        n_estimators=200,
        max_depth=20,
        min_samples_split=3,
        random_state=42,
        n_jobs=-1,
    )


def compute_regression_metrics(
    y_true: npt.NDArray[np.float64],
    y_pred: npt.NDArray[np.float64],
) -> dict[str, float]:
    """Compute the standard regression metrics (R2, MAE, MSE, RMSE)."""
    mse = float(mean_squared_error(y_true, y_pred))
    return {
        "r2": float(r2_score(y_true, y_pred)),
        "mae": float(mean_absolute_error(y_true, y_pred)),
        "mse": mse,
        "rmse": float(np.sqrt(mse)),
    }


# ---------------------------------------------------------------------------
# Adapter
# ---------------------------------------------------------------------------

class SklearnSurrogateAdapter(MLModelPort):
    """``MLModelPort`` implementation backed by scikit-learn regressors.

    Supports the ``gaussian_process``, ``mlp``, and ``random_forest``
    entries of ``SurrogateModelType``. Trained artefacts (estimators plus
    scalers and metadata) are serialised with joblib and kept in the
    in-process artefact store, mirroring ``DeepXDESurrogate``.
    """

    def __init__(self) -> None:
        self._loaded_models: dict[str, dict[str, Any]] = {}
        self._model_artefacts: dict[str, bytes] = {}

    # ------------------------------------------------------------------
    # MLModelPort implementation
    # ------------------------------------------------------------------

    def train(
        self,
        config: dict[str, Any],
        training_data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a scikit-learn surrogate.

        Args:
            config: Must include ``model_type`` (one of ``gaussian_process``,
                ``mlp``, ``random_forest``). Optional keys: ``n_inputs``
                (default: all but the last 3 columns), ``param_order``,
                ``target_names``, ``test_size``.
            training_data: Array of shape (N, n_inputs + n_targets).

        Returns:
            A TrainingRun describing the completed (or failed) run.
        """
        model_type = config.get(
            "model_type", SurrogateModelType.GAUSSIAN_PROCESS.value
        )
        run = TrainingRun(
            id=str(uuid.uuid4()),
            model_id=str(uuid.uuid4()),
            status=TrainingStatus.TRAINING,
            epochs=1,  # sklearn estimators fit in a single call
            learning_rate=config.get("learning_rate", 1e-3),
            batch_size=int(training_data.shape[0]),
            started_at=datetime.utcnow(),
        )

        try:
            if model_type not in _SKLEARN_MODEL_TYPES:
                raise ValueError(
                    f"Unsupported sklearn model type: {model_type} "
                    f"(expected one of {sorted(_SKLEARN_MODEL_TYPES)})"
                )
            run = self._fit(run, model_type, config, training_data)
            run.status = TrainingStatus.COMPLETED
        except Exception:
            logger.exception("sklearn training failed for run %s", run.id)
            run.status = TrainingStatus.FAILED
        finally:
            run.completed_at = datetime.utcnow()

        return run

    def predict(
        self,
        model_id: str,
        params: dict[str, float],
    ) -> Prediction:
        """Run inference on a loaded scikit-learn surrogate.

        Args:
            model_id: Identifier of the loaded model.
            params: Physical input parameters (keys per ``param_order``).

        Returns:
            Prediction whose fields carry the scalar quantities of
            interest (1x1 arrays: max displacement and max pressure).

        Raises:
            KeyError: If the model has not been loaded.
        """
        if model_id not in self._loaded_models:
            raise KeyError(
                f"Model {model_id} is not loaded. Call load_model() first."
            )

        entry = self._loaded_models[model_id]
        metadata = entry.get("metadata", {})
        param_order = metadata.get("param_order", DEFAULT_PARAM_ORDER)

        start = time.perf_counter()

        x = np.array(
            [[params.get(name, 0.0) for name in param_order]], dtype=np.float64
        )
        x_s = entry["scaler_X"].transform(x)

        if entry["model_type"] == SurrogateModelType.GAUSSIAN_PROCESS.value:
            y = np.column_stack(
                [gp.predict(x_s) for gp in entry["models"]]
            )
        else:
            y = np.asarray(entry["model"].predict(x_s))
            if y.ndim == 1:
                y = y.reshape(1, -1)
            scaler_y = entry.get("scaler_Y")
            if scaler_y is not None:
                y = scaler_y.inverse_transform(y)

        elapsed_ms = (time.perf_counter() - start) * 1000.0

        n_targets = y.shape[1]
        displacement = np.array([[float(y[0, 0])]]) if n_targets >= 1 else None
        pressure = np.array([[float(y[0, 1])]]) if n_targets >= 2 else None

        return Prediction(
            model_id=model_id,
            input_params=params,
            displacement_field=displacement,
            pressure_field=pressure,
            inference_time_ms=elapsed_ms,
        )

    def load_model(self, model_id: str) -> None:
        """Load a persisted joblib artefact into memory.

        Args:
            model_id: Identifier of the model to load.

        Raises:
            KeyError: If no artefact is found for the model.
        """
        if model_id in self._loaded_models:
            logger.debug("Model %s already loaded", model_id)
            return

        if model_id not in self._model_artefacts:
            raise KeyError(f"No artefact found for model {model_id}")

        logger.info("Loading sklearn model %s from artefact store", model_id)
        buf = io.BytesIO(self._model_artefacts[model_id])
        self._loaded_models[model_id] = joblib.load(buf)

    def save_model(self, model_id: str, model_data: bytes) -> None:
        """Persist a serialised model artefact.

        Args:
            model_id: Identifier to associate with the saved artefact.
            model_data: Serialised model bytes (joblib dump).
        """
        logger.info(
            "Saving sklearn model artefact for %s (%d bytes)",
            model_id,
            len(model_data),
        )
        self._model_artefacts[model_id] = model_data

    # ------------------------------------------------------------------
    # Private training helper
    # ------------------------------------------------------------------

    def _fit(
        self,
        run: TrainingRun,
        model_type: str,
        config: dict[str, Any],
        data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Fit the requested estimator and persist its artefact."""
        n_targets = len(config.get("target_names", DEFAULT_TARGET_NAMES))
        n_inputs = config.get("n_inputs", data.shape[1] - n_targets)
        test_size = config.get("test_size", 0.15)
        param_order = config.get("param_order", DEFAULT_PARAM_ORDER)
        target_names = config.get("target_names", DEFAULT_TARGET_NAMES)

        X = data[:, :n_inputs]
        Y = data[:, n_inputs:]

        X_train, X_test, Y_train, Y_test = train_test_split(
            X, Y, test_size=test_size, random_state=42
        )

        scaler_X = StandardScaler()
        X_train_s = scaler_X.fit_transform(X_train)
        X_test_s = scaler_X.transform(X_test)

        logger.info(
            "Training sklearn surrogate %s: %d train / %d test samples, "
            "%d features, %d targets",
            model_type,
            X_train.shape[0],
            X_test.shape[0],
            n_inputs,
            Y.shape[1],
        )

        entry: dict[str, Any] = {
            "model_type": model_type,
            "scaler_X": scaler_X,
            "scaler_Y": None,
            "metadata": {
                "param_order": param_order,
                "target_names": target_names,
                "n_inputs": int(n_inputs),
            },
        }

        if model_type == SurrogateModelType.GAUSSIAN_PROCESS.value:
            models = []
            predictions = np.zeros_like(Y_test)
            for t_idx in range(Y.shape[1]):
                gp = build_gp_regressor()
                gp.fit(X_train_s, Y_train[:, t_idx])
                predictions[:, t_idx] = gp.predict(X_test_s)
                models.append(gp)
            entry["models"] = models

        elif model_type == SurrogateModelType.MLP.value:
            scaler_Y = StandardScaler()
            Y_train_s = scaler_Y.fit_transform(Y_train)
            model = build_mlp_regressor()
            model.fit(X_train_s, Y_train_s)
            predictions = scaler_Y.inverse_transform(
                np.asarray(model.predict(X_test_s)).reshape(Y_test.shape)
            )
            entry["model"] = model
            entry["scaler_Y"] = scaler_Y
            if hasattr(model, "loss_curve_") and model.loss_curve_:
                run.train_loss = float(model.loss_curve_[-1])
            if (
                hasattr(model, "validation_scores_")
                and model.validation_scores_
            ):
                run.val_loss = float(1.0 - model.validation_scores_[-1])

        else:  # random_forest
            model = build_random_forest_regressor()
            model.fit(X_train_s, Y_train)
            predictions = np.asarray(model.predict(X_test_s)).reshape(Y_test.shape)
            entry["model"] = model

        # Test metrics (aggregate + per target)
        test_metrics: dict[str, Any] = compute_regression_metrics(
            Y_test.reshape(-1), predictions.reshape(-1)
        )
        test_metrics["per_target"] = {
            name: compute_regression_metrics(Y_test[:, i], predictions[:, i])
            for i, name in enumerate(target_names[: Y.shape[1]])
        }
        run.test_metrics = test_metrics  # type: ignore[attr-defined]
        if run.train_loss is None:
            run.train_loss = test_metrics["mse"]

        # Persist artefact and cache the loaded entry
        buf = io.BytesIO()
        joblib.dump(entry, buf)
        self._model_artefacts[run.model_id] = buf.getvalue()
        self._loaded_models[run.model_id] = entry

        logger.info(
            "sklearn surrogate %s trained: R2=%.4f, RMSE=%.6g",
            model_type,
            test_metrics["r2"],
            test_metrics["rmse"],
        )
        return run
