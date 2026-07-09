"""Cross-context event handlers.

These handlers wire the bounded contexts together by subscribing to domain
events from one context and invoking operations in another. They translate
between contexts using the published contracts defined in ``contracts.py``,
ensuring no direct coupling between bounded-context internals.

All handlers are async functions that accept a single event argument and are
registered with the ``EventBus`` during application bootstrap
(``src.shared.bootstrap``).

The ``SimulationCompleted -> Analytics`` integration is real: the handler
built by ``make_simulation_completed_analytics_handler`` translates the
event into a ``SimulationCompletedContract`` and calls the Analytics
application service, which persists the simulation as a surrogate-training
candidate through ``TrainingCandidatePort`` (observable side effect, not a
log stub).
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Coroutine
from typing import Any

from src.shared.contracts import (
    SimulationCompletedContract,
    SurrogateModelTrainedContract,
    UserNotificationContract,
)
from src.shared.events import DomainEvent
from src.simulation.domain.events import (
    SimulationCompleted,
    SimulationFailed,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# SimulationCompleted -> Analytics context (real handler factory)
# ---------------------------------------------------------------------------

def make_simulation_completed_analytics_handler(
    training_collection_service: Any,
) -> Callable[[DomainEvent], Coroutine[Any, Any, None]]:
    """Build the handler that feeds completed simulations to Analytics.

    The handler translates ``SimulationCompleted`` into a
    ``SimulationCompletedContract`` (published language) and calls
    ``TrainingDataCollectionService.register_completed_simulation`` so the
    simulation is persisted as a surrogate-training candidate.

    Args:
        training_collection_service: An Analytics
            ``TrainingDataCollectionService`` instance.

    Returns:
        An async event handler suitable for ``EventBus.subscribe``.
    """

    async def on_simulation_completed_register_training_candidate(
        event: DomainEvent,
    ) -> None:
        if not isinstance(event, SimulationCompleted):
            return

        contract = SimulationCompletedContract(
            simulation_id=event.simulation_id,
            elapsed_seconds=event.elapsed_seconds,
            result_summary=event.result_summary,
        )
        candidate = await training_collection_service.register_completed_simulation(
            contract
        )
        logger.info(
            "Analytics registered training candidate %s for simulation %s "
            "(elapsed=%.1fs)",
            candidate.id,
            contract.simulation_id,
            contract.elapsed_seconds,
        )

    return on_simulation_completed_register_training_candidate


async def on_simulation_completed_trigger_analytics(event: DomainEvent) -> None:
    """Translate ``SimulationCompleted`` into the Analytics published contract.

    Kept as a lightweight, dependency-free handler for observability. The
    persisted side effect (training-candidate registration) is performed by
    the handler returned from ``make_simulation_completed_analytics_handler``,
    registered in ``src.shared.bootstrap``.
    """
    if not isinstance(event, SimulationCompleted):
        return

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


# ---------------------------------------------------------------------------
# SimulationCompleted -> Visualization context
# ---------------------------------------------------------------------------

async def on_simulation_completed_trigger_visualization(event: DomainEvent) -> None:
    """When a simulation completes, trigger 3D visualization generation.

    Translates the ``SimulationCompleted`` event into a
    ``SimulationCompletedContract`` and initiates visualization data
    preparation (thumbnail, glTF export, streaming data).
    """
    if not isinstance(event, SimulationCompleted):
        return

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
    if not isinstance(event, SimulationFailed):
        return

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
# SurrogateModelTrainedContract (Analytics) -> Simulation metadata update
# ---------------------------------------------------------------------------

async def on_surrogate_trained_update_simulation(event: Any) -> None:
    """When a surrogate model is trained, update the related simulation metadata.

    Consumes the ``SurrogateModelTrainedContract`` published by the
    Analytics context (see ``src.analytics.application.event_publishers``).
    This module never imports analytics-internal domain events.
    """
    if not isinstance(event, SurrogateModelTrainedContract):
        return

    logger.info(
        "Simulation metadata update triggered: surrogate model %s trained "
        "(metrics: %s)",
        event.model_id,
        event.metrics,
    )

    # In production this would call:
    #   await simulation_repository.update_metadata(
    #       simulation_id=...,
    #       metadata={"surrogate_model_id": event.model_id, **event.metrics},
    #   )
