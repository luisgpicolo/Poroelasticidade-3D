"""Domain events for the Analytics bounded context.

Events capture meaningful state transitions in surrogate model training,
sensitivity analysis, optimisation, and inference workflows.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any

from backend.src.simulation.domain.events import DomainEvent


# ---------------------------------------------------------------------------
# Surrogate training events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class SurrogateTrainingStarted(DomainEvent):
    """Emitted when a surrogate model training run begins.

    Attributes:
        model_id: Unique identifier of the model being trained.
        model_type: Architecture type (e.g. "fno", "pinn", "deeponet").
        hyperparameters: Training hyperparameters dictionary.
    """

    model_id: str = ""
    model_type: str = ""
    hyperparameters: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class SurrogateTrainingCompleted(DomainEvent):
    """Emitted when a surrogate model training run completes successfully.

    Attributes:
        model_id: Unique identifier of the trained model.
        metrics: Evaluation metrics (e.g. MSE, R2, relative L2 error).
        elapsed: Wall-clock training time in seconds.
    """

    model_id: str = ""
    metrics: dict[str, float] = field(default_factory=dict)
    elapsed: float = 0.0


@dataclass(frozen=True)
class SurrogateTrainingFailed(DomainEvent):
    """Emitted when a surrogate model training run fails.

    Attributes:
        model_id: Unique identifier of the model that failed training.
        error: Human-readable error description.
    """

    model_id: str = ""
    error: str = ""


# ---------------------------------------------------------------------------
# Sensitivity analysis events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class SensitivityAnalysisCompleted(DomainEvent):
    """Emitted when a global sensitivity analysis finishes.

    Attributes:
        analysis_id: Unique identifier for the analysis run.
        sobol_indices: Dictionary mapping parameter names to their Sobol indices.
    """

    analysis_id: str = ""
    sobol_indices: dict[str, dict[str, float]] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Optimisation events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class OptimizationCompleted(DomainEvent):
    """Emitted when a multi-objective optimisation run completes.

    Attributes:
        optimization_id: Unique identifier for the optimisation run.
        pareto_front: List of Pareto-optimal solution dictionaries.
        hypervolume: Hypervolume indicator of the Pareto front.
    """

    optimization_id: str = ""
    pareto_front: list[dict[str, Any]] = field(default_factory=list)
    hypervolume: float = 0.0


# ---------------------------------------------------------------------------
# Inference events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class PredictionMade(DomainEvent):
    """Emitted when a surrogate model inference is executed.

    Attributes:
        model_id: Identifier of the model used for prediction.
        input_params: Input physical parameters fed to the model.
        output_fields: Names of the predicted output fields.
        inference_time: Inference wall-clock time in milliseconds.
    """

    model_id: str = ""
    input_params: dict[str, float] = field(default_factory=dict)
    output_fields: list[str] = field(default_factory=list)
    inference_time: float = 0.0


# ---------------------------------------------------------------------------
# Event registry
# ---------------------------------------------------------------------------

ANALYTICS_EVENT_REGISTRY: dict[str, type[DomainEvent]] = {
    cls.__name__: cls
    for cls in [
        SurrogateTrainingStarted,
        SurrogateTrainingCompleted,
        SurrogateTrainingFailed,
        SensitivityAnalysisCompleted,
        OptimizationCompleted,
        PredictionMade,
    ]
}
