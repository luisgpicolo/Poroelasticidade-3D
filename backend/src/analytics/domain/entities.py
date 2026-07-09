"""Analytics domain entities for ML surrogate models.

Defines core data structures for surrogate model training,
prediction, and sensitivity analysis in the poroelasticity context.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any

import numpy as np
import numpy.typing as npt


class SurrogateModelType(str, Enum):
    """Supported surrogate model architectures.

    Includes both neural operators (FNO, PINN, DeepONet, POD) and the
    classical regressors trained by the MLOps pipeline (Gaussian Process
    with Matern kernel, MLP, Random Forest).
    """

    FNO = "fno"
    PINN = "pinn"
    DEEPONET = "deeponet"
    POD = "pod"
    GAUSSIAN_PROCESS = "gaussian_process"
    MLP = "mlp"
    RANDOM_FOREST = "random_forest"


class TrainingStatus(str, Enum):
    """Status of a model training run."""

    PENDING = "pending"
    TRAINING = "training"
    COMPLETED = "completed"
    FAILED = "failed"


@dataclass
class SurrogateModel:
    """A trained or registered surrogate model.

    Attributes:
        id: Unique identifier for the model.
        name: Human-readable model name.
        model_type: Architecture type (FNO, PINN, etc.).
        architecture_config: Hyperparameters and architecture details.
        trained_at: Timestamp when training completed.
        metrics: Evaluation metrics (e.g. MSE, R2, relative L2 error).
        version: Semantic version string for model lineage.
    """

    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    name: str = ""
    model_type: SurrogateModelType = SurrogateModelType.FNO
    architecture_config: dict[str, Any] = field(default_factory=dict)
    trained_at: datetime | None = None
    metrics: dict[str, float] = field(default_factory=dict)
    version: str = "0.1.0"


@dataclass
class TrainingRun:
    """Tracks a single training execution.

    Attributes:
        id: Unique identifier for this training run.
        model_id: Reference to the parent SurrogateModel.
        status: Current training status.
        epochs: Total number of training epochs.
        learning_rate: Optimizer learning rate.
        batch_size: Mini-batch size used during training.
        train_loss: Final training loss value.
        val_loss: Final validation loss value.
        started_at: Timestamp when training began.
        completed_at: Timestamp when training finished.
    """

    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    model_id: str = ""
    status: TrainingStatus = TrainingStatus.PENDING
    epochs: int = 1000
    learning_rate: float = 1e-3
    batch_size: int = 32
    train_loss: float | None = None
    val_loss: float | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None


@dataclass
class Prediction:
    """Result of a surrogate model inference.

    Attributes:
        id: Unique identifier for this prediction.
        model_id: Reference to the model that produced this prediction.
        input_params: Physical parameters fed to the model (e.g. Young's modulus,
            Biot coefficient, permeability).
        displacement_field: Predicted 3D displacement field (n_nodes x 3).
        pressure_field: Predicted pore pressure field (n_nodes x 1).
        inference_time_ms: Wall-clock inference time in milliseconds.
        created_at: Timestamp of when the prediction was generated.
    """

    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    model_id: str = ""
    input_params: dict[str, float] = field(default_factory=dict)
    displacement_field: npt.NDArray[np.float64] | None = None
    pressure_field: npt.NDArray[np.float64] | None = None
    inference_time_ms: float = 0.0
    created_at: datetime = field(default_factory=datetime.utcnow)


@dataclass
class TrainingCandidate:
    """A completed simulation registered as candidate training data.

    When the Simulation context publishes a ``SimulationCompletedContract``,
    the Analytics context records the simulation as a candidate sample for
    future surrogate training datasets. The candidate is persisted through
    ``TrainingCandidatePort`` so the intent is observable and testable.

    Attributes:
        id: Unique identifier of the candidate record.
        simulation_id: Identifier of the completed simulation.
        elapsed_seconds: Wall-clock time of the FEM run [s].
        result_summary: Summary statistics of the simulation results.
        status: Candidate lifecycle status ("pending", "ingested", "rejected").
        registered_at: When the candidate was recorded.
    """

    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    simulation_id: str = ""
    elapsed_seconds: float = 0.0
    result_summary: dict[str, Any] = field(default_factory=dict)
    status: str = "pending"
    registered_at: datetime = field(default_factory=datetime.utcnow)


@dataclass
class SensitivityResult:
    """Sobol / Morris sensitivity index for a single parameter.

    Attributes:
        parameter_name: Name of the input parameter analysed.
        first_order_index: First-order Sobol index (main effect).
        total_order_index: Total-order Sobol index (includes interactions).
        confidence_interval: 95% confidence interval as (lower, upper).
    """

    parameter_name: str = ""
    first_order_index: float = 0.0
    total_order_index: float = 0.0
    confidence_interval: tuple[float, float] = (0.0, 0.0)
