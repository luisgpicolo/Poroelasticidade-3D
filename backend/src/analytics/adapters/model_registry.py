"""MLflow adapter implementing the ModelRegistryPort.

Provides model versioning, lifecycle stage management, and metric
logging through the MLflow Tracking and Model Registry APIs.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

from ..domain.entities import SurrogateModel, SurrogateModelType
from ..domain.ports import ModelRegistryPort

logger = logging.getLogger(__name__)


class MLflowModelRegistry:
    """ModelRegistryPort implementation backed by MLflow.

    Attributes:
        _tracking_uri: MLflow tracking server URI.
        _experiment_name: MLflow experiment name for this project.
    """

    def __init__(
        self,
        tracking_uri: str = "http://localhost:5000",
        experiment_name: str = "poroelasticidade-surrogates",
    ) -> None:
        self._tracking_uri = tracking_uri
        self._experiment_name = experiment_name
        self._models: dict[str, SurrogateModel] = {}
        self._stages: dict[str, str] = {}

        self._initialise_client()

    # ------------------------------------------------------------------
    # ModelRegistryPort implementation
    # ------------------------------------------------------------------

    def register(self, model: SurrogateModel) -> str:
        """Register a surrogate model in MLflow Model Registry.

        Creates a new registered model (if needed) and logs a new
        model version with its metrics and architecture config.

        Args:
            model: The SurrogateModel to register.

        Returns:
            The version string assigned by MLflow.
        """
        logger.info(
            "Registering model '%s' (type=%s, version=%s)",
            model.name,
            model.model_type.value,
            model.version,
        )

        # Stub: in production this would call:
        #   import mlflow
        #   mlflow.set_tracking_uri(self._tracking_uri)
        #   mlflow.set_experiment(self._experiment_name)
        #   with mlflow.start_run():
        #       mlflow.log_params(model.architecture_config)
        #       mlflow.log_metrics(model.metrics)
        #       mlflow.register_model(model_uri, model.name)

        self._models[model.id] = model
        self._stages[model.id] = "None"

        return model.version

    def get(self, model_id: str) -> SurrogateModel:
        """Retrieve model metadata from the registry.

        Args:
            model_id: Unique model identifier.

        Returns:
            The SurrogateModel instance.

        Raises:
            KeyError: If model_id does not exist in the registry.
        """
        if model_id not in self._models:
            raise KeyError(f"Model {model_id} not found in registry")

        # Stub: in production this would call:
        #   import mlflow
        #   client = mlflow.tracking.MlflowClient(self._tracking_uri)
        #   model_version = client.get_model_version(name, version)

        return self._models[model_id]

    def list_models(self) -> list[SurrogateModel]:
        """List all registered surrogate models.

        Returns:
            List of SurrogateModel entries.
        """
        logger.debug("Listing %d registered models", len(self._models))

        # Stub: in production this would call:
        #   import mlflow
        #   client = mlflow.tracking.MlflowClient(self._tracking_uri)
        #   return [
        #       self._to_entity(rm)
        #       for rm in client.search_registered_models()
        #   ]

        return list(self._models.values())

    def promote(self, model_id: str, stage: str) -> None:
        """Promote a model to a lifecycle stage.

        Valid stages: 'Staging', 'Production', 'Archived'.

        Args:
            model_id: Identifier of the model to promote.
            stage: Target lifecycle stage.

        Raises:
            KeyError: If model_id does not exist in the registry.
            ValueError: If stage is not a recognised lifecycle stage.
        """
        valid_stages = {"None", "Staging", "Production", "Archived"}
        if stage not in valid_stages:
            raise ValueError(
                f"Invalid stage '{stage}'. Must be one of {valid_stages}"
            )

        if model_id not in self._models:
            raise KeyError(f"Model {model_id} not found in registry")

        logger.info("Promoting model %s to stage '%s'", model_id, stage)

        # Stub: in production this would call:
        #   import mlflow
        #   client = mlflow.tracking.MlflowClient(self._tracking_uri)
        #   client.transition_model_version_stage(
        #       name=model_name, version=version, stage=stage
        #   )

        self._stages[model_id] = stage

    # ------------------------------------------------------------------
    # Private helpers
    # ------------------------------------------------------------------

    def _initialise_client(self) -> None:
        """Initialise the MLflow client connection.

        Stub: deferred until MLflow is available in the environment.
        """
        logger.info(
            "MLflow registry configured: uri=%s, experiment=%s",
            self._tracking_uri,
            self._experiment_name,
        )
        # Stub: in production this would call:
        #   import mlflow
        #   mlflow.set_tracking_uri(self._tracking_uri)
        #   mlflow.set_experiment(self._experiment_name)
