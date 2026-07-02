"""Application bootstrap: wires cross-context event handlers to the EventBus.

This module is the single entry point for configuring event-driven
communication between bounded contexts. It creates the shared ``EventBus``
instance, registers all cross-context event handlers, and returns the
configured bus ready for use by the API layer.

Usage::

    # Option A: create a new EventBus with handlers pre-registered
    from src.shared.bootstrap import bootstrap_event_bus
    event_bus = bootstrap_event_bus()

    # Option B: register handlers on an existing EventBus
    from src.shared.bootstrap import register_cross_context_handlers
    register_cross_context_handlers(existing_bus)
"""

from __future__ import annotations

import logging

from src.shared.event_bus import EventBus
from src.shared.event_handlers import (
    on_simulation_completed_trigger_analytics,
    on_simulation_completed_trigger_visualization,
    on_simulation_failed_notify_user,
    on_surrogate_trained_update_simulation,
)

logger = logging.getLogger(__name__)


def bootstrap_event_bus(*, redis_client=None) -> EventBus:
    """Create and configure the application-wide EventBus.

    Instantiates the ``EventBus`` (optionally with a Redis client for
    cross-process pub/sub) and registers all cross-context event handlers
    that wire the four bounded contexts together:

    - **Simulation -> Analytics**: ``SimulationCompleted`` triggers
      surrogate model training and sensitivity analysis.
    - **Simulation -> Visualization**: ``SimulationCompleted`` triggers
      3D visualization data generation.
    - **Simulation -> User Management**: ``SimulationFailed`` sends a
      failure notification to the owning user.
    - **Analytics -> Simulation**: ``SurrogateTrainingCompleted`` updates
      simulation metadata with surrogate model information.

    Args:
        redis_client: Optional async Redis client for cross-process event
                      distribution. If ``None``, events are dispatched
                      in-process only.

    Returns:
        A fully configured ``EventBus`` instance.
    """
    from src.analytics.domain.events import SurrogateTrainingCompleted
    from src.simulation.domain.events import SimulationCompleted, SimulationFailed

    bus = EventBus(redis_client=redis_client)

    # ---- Simulation -> Analytics ------------------------------------------
    bus.subscribe(SimulationCompleted, on_simulation_completed_trigger_analytics)
    logger.info(
        "Registered: SimulationCompleted -> Analytics "
        "(surrogate training + sensitivity analysis)"
    )

    # ---- Simulation -> Visualization --------------------------------------
    bus.subscribe(SimulationCompleted, on_simulation_completed_trigger_visualization)
    logger.info(
        "Registered: SimulationCompleted -> Visualization "
        "(3D data generation)"
    )

    # ---- Simulation -> User Management (failure notification) -------------
    bus.subscribe(SimulationFailed, on_simulation_failed_notify_user)
    logger.info(
        "Registered: SimulationFailed -> User Management "
        "(failure notification)"
    )

    # ---- Analytics -> Simulation (metadata update) ------------------------
    bus.subscribe(SurrogateTrainingCompleted, on_surrogate_trained_update_simulation)
    logger.info(
        "Registered: SurrogateTrainingCompleted -> Simulation "
        "(metadata update)"
    )

    logger.info("Event bus bootstrap complete: %d cross-context handlers registered", 4)
    return bus


def register_cross_context_handlers(bus: EventBus) -> None:
    """Register cross-context event handlers on an existing EventBus.

    This is the preferred entry point when the ``EventBus`` has already been
    created (e.g. during the API lifespan with CQRS projections). It adds
    the same four cross-context subscriptions as ``bootstrap_event_bus``
    without creating a new bus instance.

    Args:
        bus: An existing ``EventBus`` instance to register handlers on.
    """
    from src.analytics.domain.events import SurrogateTrainingCompleted
    from src.simulation.domain.events import SimulationCompleted, SimulationFailed

    bus.subscribe(SimulationCompleted, on_simulation_completed_trigger_analytics)
    bus.subscribe(SimulationCompleted, on_simulation_completed_trigger_visualization)
    bus.subscribe(SimulationFailed, on_simulation_failed_notify_user)
    bus.subscribe(SurrogateTrainingCompleted, on_surrogate_trained_update_simulation)

    logger.info("Cross-context event handlers registered: 4 subscriptions added")
