"""Published language / shared contracts between bounded contexts.

These data-transfer objects form the anti-corruption layer that prevents
bounded contexts from depending directly on each other's internal domain
models. Each context translates its internal state into these contracts
before publishing, and translates from contracts when consuming events
from other contexts.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

# ---------------------------------------------------------------------------
# Simulation -> Analytics / Visualization contracts
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class SimulationCompletedContract:
    """Published when a simulation completes successfully.

    Consumed by the Analytics context (to trigger surrogate training and
    sensitivity analysis) and by the Visualization context (to generate
    3D visualization data).

    Attributes:
        simulation_id: UUID of the completed simulation.
        elapsed_seconds: Wall-clock time for the simulation run.
        result_summary: Summary statistics of the results.
        timestamp: When the simulation completed.
    """

    simulation_id: uuid.UUID
    elapsed_seconds: float
    result_summary: dict[str, Any] = field(default_factory=dict)
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "simulation_id": str(self.simulation_id),
            "elapsed_seconds": self.elapsed_seconds,
            "result_summary": self.result_summary,
            "timestamp": self.timestamp.isoformat(),
        }


@dataclass(frozen=True)
class SimulationFailedContract:
    """Published when a simulation fails.

    Consumed by the User Management context to send failure notifications.

    Attributes:
        simulation_id: UUID of the failed simulation.
        error_message: Human-readable failure description.
        step: Step index at which the failure occurred.
        timestamp: When the failure occurred.
    """

    simulation_id: uuid.UUID
    error_message: str
    step: int = -1
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "simulation_id": str(self.simulation_id),
            "error_message": self.error_message,
            "step": self.step,
            "timestamp": self.timestamp.isoformat(),
        }


# ---------------------------------------------------------------------------
# Analytics -> Simulation contracts
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class AnalyticsResultContract:
    """Published when an analytics workflow produces results.

    Consumed by the Simulation context to update simulation metadata
    with surrogate model or sensitivity analysis information.

    Attributes:
        simulation_id: UUID of the related simulation (if applicable).
        result_type: Type of analytics result ("surrogate_trained",
                     "sensitivity_completed", "optimization_completed").
        model_id: Identifier of the trained model (if applicable).
        metrics: Result metrics dictionary.
        timestamp: When the result was produced.
    """

    simulation_id: uuid.UUID | None = None
    result_type: str = ""
    model_id: str = ""
    metrics: dict[str, Any] = field(default_factory=dict)
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "simulation_id": str(self.simulation_id) if self.simulation_id else None,
            "result_type": self.result_type,
            "model_id": self.model_id,
            "metrics": self.metrics,
            "timestamp": self.timestamp.isoformat(),
        }


@dataclass(frozen=True)
class SurrogateModelTrainedContract:
    """Published when the Analytics context finishes training a surrogate.

    This is the published-language translation of the internal
    ``SurrogateTrainingCompleted`` analytics event. Consumers (e.g. the
    Simulation context updating metadata, or the model registry handler)
    must depend on this contract, never on the analytics-internal event.

    Attributes:
        model_id: Identifier of the trained surrogate model.
        metrics: Evaluation metrics (e.g. MSE, R2, relative L2 error).
        elapsed_seconds: Wall-clock training time in seconds.
        timestamp: When training completed.
    """

    model_id: str
    metrics: dict[str, float] = field(default_factory=dict)
    elapsed_seconds: float = 0.0
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "model_id": self.model_id,
            "metrics": self.metrics,
            "elapsed_seconds": self.elapsed_seconds,
            "timestamp": self.timestamp.isoformat(),
        }


@dataclass(frozen=True)
class AnalyticsOptimizationCompletedContract:
    """Published when the Analytics context finishes an optimisation run.

    Published-language translation of the internal ``OptimizationCompleted``
    analytics event (NSGA-II / Bayesian optimisation). Consumed by other
    contexts, e.g. the Simulation context generating optimisation reports.

    Attributes:
        optimization_id: Unique identifier of the optimisation run.
        pareto_front: List of Pareto-optimal solution dictionaries.
        hypervolume: Hypervolume indicator of the Pareto front.
        timestamp: When the optimisation completed.
    """

    optimization_id: str
    pareto_front: list[dict[str, Any]] = field(default_factory=list)
    hypervolume: float = 0.0
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "optimization_id": self.optimization_id,
            "pareto_front": self.pareto_front,
            "hypervolume": self.hypervolume,
            "timestamp": self.timestamp.isoformat(),
        }


# ---------------------------------------------------------------------------
# Visualization -> other contexts contracts
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class VisualizationReadyContract:
    """Published when a visualization has been generated and is ready.

    Can be consumed by any context that needs to know when 3D data is
    available for a simulation.

    Attributes:
        simulation_id: UUID of the simulation.
        visualization_id: UUID of the visualization.
        format: The output format generated.
        size_bytes: Size of the visualization payload.
        timestamp: When the visualization was generated.
    """

    simulation_id: uuid.UUID
    visualization_id: uuid.UUID
    format: str = "gltf"
    size_bytes: int = 0
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "simulation_id": str(self.simulation_id),
            "visualization_id": str(self.visualization_id),
            "format": self.format,
            "size_bytes": self.size_bytes,
            "timestamp": self.timestamp.isoformat(),
        }


# ---------------------------------------------------------------------------
# User Management -> other contexts contracts
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class UserNotificationContract:
    """Published when a notification needs to be sent to a user.

    Consumed by the User Management context to deliver notifications
    about simulation failures, completion, or other events.

    Attributes:
        user_id: UUID of the user to notify (None if system-wide).
        simulation_id: UUID of the related simulation.
        notification_type: Type of notification ("simulation_failed",
                          "simulation_completed", "surrogate_trained").
        message: Human-readable notification message.
        timestamp: When the notification was created.
    """

    user_id: uuid.UUID | None = None
    simulation_id: uuid.UUID | None = None
    notification_type: str = ""
    message: str = ""
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        return {
            "user_id": str(self.user_id) if self.user_id else None,
            "simulation_id": str(self.simulation_id) if self.simulation_id else None,
            "notification_type": self.notification_type,
            "message": self.message,
            "timestamp": self.timestamp.isoformat(),
        }
