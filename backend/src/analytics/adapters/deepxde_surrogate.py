"""DeepXDE adapter implementing the MLModelPort.

Provides FNO and PINN training/inference via the DeepXDE library,
which wraps TensorFlow / PyTorch backends for scientific ML.
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime
from typing import Any

import numpy as np
import numpy.typing as npt

from ..domain.entities import (
    Prediction,
    SurrogateModelType,
    TrainingRun,
    TrainingStatus,
)
from ..domain.ports import MLModelPort

logger = logging.getLogger(__name__)


class DeepXDESurrogate:
    """MLModelPort implementation backed by DeepXDE.

    Supports training and inference for:
    - Fourier Neural Operators (FNO)
    - Physics-Informed Neural Networks (PINN)

    Attributes:
        _loaded_models: In-memory cache of model_id -> model object.
        _model_artefacts: Persisted model bytes keyed by model_id.
    """

    def __init__(self) -> None:
        self._loaded_models: dict[str, Any] = {}
        self._model_artefacts: dict[str, bytes] = {}

    # ------------------------------------------------------------------
    # MLModelPort implementation
    # ------------------------------------------------------------------

    def train(
        self,
        config: dict[str, Any],
        training_data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a surrogate model using DeepXDE.

        Dispatches to the appropriate training routine based on the
        ``model_type`` key in *config*.

        Args:
            config: Must include 'model_type' plus architecture-specific
                hyperparameters.
            training_data: Array of (input, output) sample pairs.

        Returns:
            A TrainingRun describing the completed (or failed) run.
        """
        model_type = config.get("model_type", SurrogateModelType.FNO.value)
        run = TrainingRun(
            id=str(uuid.uuid4()),
            model_id=str(uuid.uuid4()),
            status=TrainingStatus.TRAINING,
            epochs=config.get("epochs", 1000),
            learning_rate=config.get("learning_rate", 1e-3),
            batch_size=config.get("batch_size", 32),
            started_at=datetime.utcnow(),
        )

        try:
            if model_type == SurrogateModelType.FNO.value:
                run = self._train_fno(run, config, training_data)
            elif model_type == SurrogateModelType.PINN.value:
                run = self._train_pinn(run, config, training_data)
            else:
                raise ValueError(f"Unsupported model type: {model_type}")

            run.status = TrainingStatus.COMPLETED
        except Exception:
            logger.exception("Training failed for run %s", run.id)
            run.status = TrainingStatus.FAILED
        finally:
            run.completed_at = datetime.utcnow()

        return run

    def predict(
        self,
        model_id: str,
        params: dict[str, float],
    ) -> Prediction:
        """Run inference on a loaded DeepXDE model.

        Args:
            model_id: Identifier of the loaded model.
            params: Physical input parameters.

        Returns:
            Prediction with displacement and pressure fields.

        Raises:
            KeyError: If the model has not been loaded.
        """
        if model_id not in self._loaded_models:
            raise KeyError(
                f"Model {model_id} is not loaded. Call load_model() first."
            )

        start = time.perf_counter()

        # Stub: real implementation would call model.predict()
        # Placeholder outputs with shape (100, 3) for displacement,
        # (100, 1) for pressure.
        displacement_field = np.zeros((100, 3), dtype=np.float64)
        pressure_field = np.zeros((100, 1), dtype=np.float64)

        elapsed_ms = (time.perf_counter() - start) * 1000.0

        return Prediction(
            model_id=model_id,
            input_params=params,
            displacement_field=displacement_field,
            pressure_field=pressure_field,
            inference_time_ms=elapsed_ms,
        )

    def load_model(self, model_id: str) -> None:
        """Load a persisted model into memory.

        Args:
            model_id: Identifier of the model to load.

        Raises:
            KeyError: If model artefact is not found.
        """
        if model_id in self._loaded_models:
            logger.debug("Model %s already loaded", model_id)
            return

        if model_id not in self._model_artefacts:
            raise KeyError(f"No artefact found for model {model_id}")

        # Stub: deserialise model from bytes via deepxde / torch.load
        logger.info("Loading model %s from artefact store", model_id)
        self._loaded_models[model_id] = {"stub": True}

    def save_model(self, model_id: str, model_data: bytes) -> None:
        """Persist model weights and metadata.

        Args:
            model_id: Identifier to associate with the saved artefact.
            model_data: Serialised model bytes.
        """
        logger.info("Saving model artefact for %s (%d bytes)", model_id, len(model_data))
        self._model_artefacts[model_id] = model_data

    # ------------------------------------------------------------------
    # Private training helpers
    # ------------------------------------------------------------------

    def _train_fno(
        self,
        run: TrainingRun,
        config: dict[str, Any],
        data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a Fourier Neural Operator via DeepXDE.

        Args:
            run: The TrainingRun to update with results.
            config: FNO-specific hyperparameters (modes, width, etc.).
            data: Training data array.

        Returns:
            Updated TrainingRun with loss values.
        """
        modes = config.get("modes", 16)
        width = config.get("width", 64)
        epochs = config.get("epochs", 500)

        logger.info(
            "FNO training: modes=%d, width=%d, epochs=%d, data_shape=%s",
            modes,
            width,
            epochs,
            data.shape,
        )

        # Stub: in production this would call:
        #   import deepxde as dde
        #   net = dde.nn.FNN(...)  or custom FNO architecture
        #   model = dde.Model(data_obj, net)
        #   model.compile("adam", lr=config["learning_rate"])
        #   losshistory, train_state = model.train(epochs=epochs)

        run.train_loss = 0.0
        run.val_loss = 0.0
        return run

    def _train_pinn(
        self,
        run: TrainingRun,
        config: dict[str, Any],
        data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a Physics-Informed Neural Network via DeepXDE.

        Incorporates poroelasticity PDE residuals (Biot's consolidation
        equations) into the loss function alongside data-fitting terms.

        Args:
            run: The TrainingRun to update with results.
            config: PINN-specific hyperparameters (layers, PDE/data weights).
            data: Training data array.

        Returns:
            Updated TrainingRun with loss values.
        """
        layers = config.get("layers", [64, 64, 64])
        epochs = config.get("epochs", 10000)
        pde_weight = config.get("pde_weight", 1.0)
        data_weight = config.get("data_weight", 1.0)

        logger.info(
            "PINN training: layers=%s, epochs=%d, pde_w=%.2f, data_w=%.2f, "
            "data_shape=%s",
            layers,
            epochs,
            pde_weight,
            data_weight,
            data.shape,
        )

        # Stub: in production this would call:
        #   import deepxde as dde
        #   def biot_pde(x, y):
        #       ... Biot consolidation residuals ...
        #   geom = dde.geometry.Hypercube(...)
        #   data_obj = dde.data.PDE(geom, biot_pde, ...)
        #   net = dde.nn.FNN([input_dim] + layers + [output_dim], "tanh", ...)
        #   model = dde.Model(data_obj, net)
        #   model.compile("adam", lr=config["learning_rate"],
        #                  loss_weights=[pde_weight, data_weight])
        #   losshistory, train_state = model.train(epochs=epochs)

        run.train_loss = 0.0
        run.val_loss = 0.0
        return run
