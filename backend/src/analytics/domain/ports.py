"""Port interfaces (driven / driving) for the Analytics bounded context.

These protocols define the boundaries of the hexagonal architecture.
Adapters implement these contracts to integrate concrete ML frameworks
(DeepXDE, MLflow, SALib, etc.) without leaking infrastructure details
into the domain.
"""

from __future__ import annotations

from typing import Any, Protocol

import numpy as np
import numpy.typing as npt

from .entities import Prediction, SensitivityResult, SurrogateModel, TrainingRun


class MLModelPort(Protocol):
    """Port for training and running ML surrogate models."""

    def train(
        self,
        config: dict[str, Any],
        training_data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Launch a training run with the given configuration and data.

        Args:
            config: Hyperparameters and architecture specification.
            training_data: Array of (input, output) sample pairs.

        Returns:
            A TrainingRun instance tracking the execution.
        """
        ...

    def predict(
        self,
        model_id: str,
        params: dict[str, float],
    ) -> Prediction:
        """Run inference on a loaded surrogate model.

        Args:
            model_id: Identifier of the trained model to use.
            params: Physical input parameters for the prediction.

        Returns:
            A Prediction containing displacement and pressure fields.
        """
        ...

    def load_model(self, model_id: str) -> None:
        """Load a trained model into memory for inference.

        Args:
            model_id: Identifier of the model to load.
        """
        ...

    def save_model(self, model_id: str, model_data: bytes) -> None:
        """Persist a trained model's weights and metadata.

        Args:
            model_id: Identifier to associate with the saved artefact.
            model_data: Serialised model bytes.
        """
        ...


class TrainingDataPort(Protocol):
    """Port for generating and managing training datasets."""

    def generate_samples(
        self,
        n: int,
        param_ranges: dict[str, tuple[float, float]],
    ) -> list[dict[str, Any]]:
        """Generate Latin Hypercube or Sobol-sequence sample points.

        Args:
            n: Number of samples to generate.
            param_ranges: Mapping of parameter names to (min, max) ranges.

        Returns:
            List of sample-point dictionaries.
        """
        ...

    def store_dataset(self, sim_results: list[dict[str, Any]]) -> str:
        """Persist FEM simulation results as a training dataset.

        Args:
            sim_results: List of simulation result records.

        Returns:
            Dataset identifier string.
        """
        ...

    def load_dataset(self, dataset_id: str) -> list[dict[str, Any]]:
        """Load a previously stored training dataset.

        Args:
            dataset_id: Identifier of the dataset to retrieve.

        Returns:
            List of simulation result records.
        """
        ...


class SensitivityAnalysisPort(Protocol):
    """Port for global sensitivity analysis methods."""

    def sobol_analysis(
        self,
        params: dict[str, tuple[float, float]],
        outputs: npt.NDArray[np.float64],
    ) -> list[SensitivityResult]:
        """Run variance-based Sobol sensitivity analysis.

        Args:
            params: Parameter names mapped to their (min, max) ranges.
            outputs: Model output samples corresponding to the Sobol design.

        Returns:
            List of SensitivityResult per parameter.
        """
        ...

    def morris_screening(
        self,
        params: dict[str, tuple[float, float]],
        outputs: npt.NDArray[np.float64],
    ) -> list[SensitivityResult]:
        """Run Morris elementary-effects screening.

        Args:
            params: Parameter names mapped to their (min, max) ranges.
            outputs: Model output samples corresponding to the Morris design.

        Returns:
            List of SensitivityResult per parameter.
        """
        ...


class ModelRegistryPort(Protocol):
    """Port for ML model versioning and lifecycle management."""

    def register(self, model: SurrogateModel) -> str:
        """Register a new model version in the registry.

        Args:
            model: The surrogate model metadata to register.

        Returns:
            Registry-assigned version identifier.
        """
        ...

    def get(self, model_id: str) -> SurrogateModel:
        """Retrieve model metadata by identifier.

        Args:
            model_id: Unique model identifier.

        Returns:
            The corresponding SurrogateModel instance.
        """
        ...

    def list_models(self) -> list[SurrogateModel]:
        """List all registered surrogate models.

        Returns:
            List of all SurrogateModel entries in the registry.
        """
        ...

    def promote(self, model_id: str, stage: str) -> None:
        """Promote a model to a lifecycle stage (e.g. staging, production).

        Args:
            model_id: Identifier of the model to promote.
            stage: Target stage name.
        """
        ...
