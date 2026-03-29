"""Cross-context event handlers.

These handlers wire the bounded contexts together by subscribing to domain
events from one context and invoking operations in another. They translate
between contexts using the published contracts defined in ``contracts.py``,
ensuring no direct coupling between bounded-context internals.

All handlers are async functions that accept a single ``DomainEvent`` argument
and are registered with the ``EventBus`` during application bootstrap.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from src.simulation.domain.events import (
    DomainEvent,
    SimulationCompleted,
    SimulationFailed,
)
from src.shared.contracts import (
    AnalyticsResultContract,
    SimulationCompletedContract,
    SimulationFailedContract,
    UserNotificationContract,
    VisualizationReadyContract,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# SimulationCompleted -> Analytics context
# ---------------------------------------------------------------------------

async def on_simulation_completed_trigger_analytics(event: DomainEvent) -> None:
    """When a simulation completes, notify the Analytics context.

    This handler translates the ``SimulationCompleted`` domain event into a
    ``SimulationCompletedContract`` and logs the trigger for surrogate model
    training and sensitivity analysis. In a full implementation, this would
    invoke the ``SurrogateTrainingService`` and ``SensitivityService``.
    """
    assert isinstance(event, SimulationCompleted)

    contract = SimulationCompletedContract(
        simulation_id=event.simulation_id,
        elapsed_seconds=event.elapsed_seconds,
        result_summary=event.result_summary,
    )

    logger.info(
        "Analytics triggered for simulation %s (elapsed=%.1fs): "
        "queueing surrogate training and sensitivity analysis",
        contract.simulation_id,
        contract.elapsed_seconds,
    )

    # In production this would call:
    #   await surrogate_training_service.queue_training(contract)
    #   await sensitivity_service.queue_analysis(contract)


# ---------------------------------------------------------------------------
# SimulationCompleted -> Visualization context
# ---------------------------------------------------------------------------

async def on_simulation_completed_trigger_visualization(event: DomainEvent) -> None:
    """When a simulation completes, trigger 3D visualization generation.

    Translates the ``SimulationCompleted`` event into a
    ``SimulationCompletedContract`` and initiates visualization data
    preparation (thumbnail, glTF export, streaming data).
    """
    assert isinstance(event, SimulationCompleted)

    contract = SimulationCompletedContract(
        simulation_id=event.simulation_id,
        elapsed_seconds=event.elapsed_seconds,
        result_summary=event.result_summary,
    )

    logger.info(
        "Visualization triggered for simulation %s: "
        "generating 3D visualization data",
        contract.simulation_id,
    )

    # In production this would call:
    #   await visualization_service.generate_snapshot(str(contract.simulation_id))
    #   await visualization_service.prepare_streaming_data(
    #       str(contract.simulation_id), step=0, field_name="displacement"
    #   )


# ---------------------------------------------------------------------------
# SimulationFailed -> User Management context (notification)
# ---------------------------------------------------------------------------

async def on_simulation_failed_notify_user(event: DomainEvent) -> None:
    """When a simulation fails, notify the owning user via User Management.

    Translates ``SimulationFailed`` into a ``UserNotificationContract`` for
    the User Management context to deliver (email, in-app notification, etc.).
    """
    assert isinstance(event, SimulationFailed)

    notification = UserNotificationContract(
        simulation_id=event.simulation_id,
        notification_type="simulation_failed",
        message=(
            f"Simulation {event.simulation_id} failed at step {event.step}: "
            f"{event.error_message}"
        ),
    )

    logger.info(
        "User notification queued for failed simulation %s: %s",
        notification.simulation_id,
        notification.message,
    )

    # In production this would call:
    #   await notification_service.send(notification)


# ---------------------------------------------------------------------------
# SurrogateModelTrained (Analytics) -> Simulation metadata update
# ---------------------------------------------------------------------------

async def on_surrogate_trained_update_simulation(event: DomainEvent) -> None:
    """When a surrogate model is trained, update the related simulation metadata.

    Translates ``SurrogateTrainingCompleted`` into an ``AnalyticsResultContract``
    and updates the simulation with the surrogate model information.
    """
    from src.analytics.domain.events import SurrogateTrainingCompleted

    assert isinstance(event, SurrogateTrainingCompleted)

    contract = AnalyticsResultContract(
        result_type="surrogate_trained",
        model_id=event.model_id,
        metrics=event.metrics,
    )

    logger.info(
        "Simulation metadata update triggered: surrogate model %s trained "
        "(metrics: %s)",
        contract.model_id,
        contract.metrics,
    )

    # In production this would call:
    #   await simulation_repository.update_metadata(
    #       simulation_id=contract.simulation_id,
    #       metadata={"surrogate_model_id": contract.model_id, **contract.metrics},
    #   )
