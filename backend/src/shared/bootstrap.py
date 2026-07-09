"""Application bootstrap: wires cross-context event handlers to the EventBus.

This module is the single entry point (composition root) for configuring
event-driven communication between bounded contexts. It creates the shared
``EventBus`` instance, registers all cross-context event handlers and the
analytics published-language translators, and returns the configured bus
ready for use by the API layer.

Being the composition root, this is the only shared module allowed to import
from every bounded context — the contexts themselves communicate exclusively
through domain events and the published contracts in ``contracts.py``.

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
from typing import Any

from src.shared.event_bus import EventBus
from src.shared.event_handlers import (
    make_simulation_completed_analytics_handler,
    on_simulation_completed_trigger_visualization,
    on_simulation_failed_notify_user,
    on_surrogate_trained_update_simulation,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Application-wide EventBus accessor
# ---------------------------------------------------------------------------
# The API lifespan (src.api.main) stores the bus here so that dependency
# providers (e.g. src.shared.dependencies) can emit domain events without
# holding a reference to the FastAPI app.

_event_bus: EventBus | None = None


def set_event_bus(bus: EventBus | None) -> None:
    """Register the application-wide EventBus instance."""
    global _event_bus  # noqa: PLW0603
    _event_bus = bus


def get_event_bus() -> EventBus | None:
    """Return the application-wide EventBus, or ``None`` before bootstrap."""
    return _event_bus


def _default_training_collection_service() -> Any:
    """Create the default Analytics training-data collection service.

    Uses the in-memory ``TrainingCandidatePort`` adapter; production wiring
    (``src.api.main``) may inject a SQL-backed service instead.
    """
    from src.analytics.adapters.training_candidates import (
        InMemoryTrainingCandidateRepository,
    )
    from src.analytics.application.services import TrainingDataCollectionService

    return TrainingDataCollectionService(InMemoryTrainingCandidateRepository())


def register_cross_context_handlers(
    bus: EventBus,
    *,
    training_collection_service: Any | None = None,
) -> Any:
    """Register cross-context event handlers on an existing EventBus.

    Subscriptions wired here:

    - **Simulation -> Analytics** (real side effect): ``SimulationCompleted``
      is translated into a ``SimulationCompletedContract`` and persisted as a
      surrogate-training candidate via
      ``TrainingDataCollectionService`` (``TrainingCandidatePort``).
    - **Simulation -> Visualization**: ``SimulationCompleted`` triggers
      3D visualization data generation.
    - **Simulation -> User Management**: ``SimulationFailed`` sends a
      failure notification to the owning user.
    - **Analytics published language**: internal analytics events
      (``SurrogateTrainingCompleted``, ``OptimizationCompleted``) are
      republished as shared contracts by the analytics-owned translators.
    - **Analytics -> Simulation**: the ``SurrogateModelTrainedContract``
      updates simulation metadata with surrogate model information.

    Args:
        bus: An existing ``EventBus`` instance to register handlers on.
        training_collection_service: Optional Analytics
            ``TrainingDataCollectionService``. When omitted, a default
            backed by the in-memory adapter is created.

    Returns:
        The ``TrainingDataCollectionService`` used for the
        Simulation -> Analytics integration (so callers can observe the
        registered training candidates).
    """
    from src.analytics.application.event_publishers import (
        register_analytics_contract_publishers,
    )
    from src.shared.contracts import SurrogateModelTrainedContract
    from src.simulation.domain.events import SimulationCompleted, SimulationFailed

    if training_collection_service is None:
        training_collection_service = _default_training_collection_service()

    # ---- Simulation -> Analytics (real training-candidate registration) ----
    bus.subscribe(
        SimulationCompleted,
        make_simulation_completed_analytics_handler(training_collection_service),
    )
    logger.info(
        "Registered: SimulationCompleted -> Analytics "
        "(training-candidate registration)"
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

    # ---- Analytics internal events -> published contracts -----------------
    register_analytics_contract_publishers(bus)
    logger.info(
        "Registered: Analytics contract publishers "
        "(SurrogateModelTrainedContract, AnalyticsOptimizationCompletedContract)"
    )

    # ---- Analytics contract -> Simulation (metadata update) ---------------
    bus.subscribe(
        SurrogateModelTrainedContract.__name__,
        on_surrogate_trained_update_simulation,
    )
    logger.info(
        "Registered: SurrogateModelTrainedContract -> Simulation "
        "(metadata update)"
    )

    logger.info("Cross-context event handler registration complete")
    return training_collection_service


def bootstrap_event_bus(
    *,
    redis_client=None,
    training_collection_service: Any | None = None,
) -> EventBus:
    """Create and configure the application-wide EventBus.

    Instantiates the ``EventBus`` (optionally with a Redis client for
    cross-process pub/sub), registers all cross-context event handlers via
    ``register_cross_context_handlers``, and stores the bus in the
    application-wide accessor (``get_event_bus``).

    Args:
        redis_client: Optional async Redis client for cross-process event
                      distribution. If ``None``, events are dispatched
                      in-process only.
        training_collection_service: Optional Analytics
            ``TrainingDataCollectionService`` (defaults to the in-memory
            adapter).

    Returns:
        A fully configured ``EventBus`` instance.
    """
    bus = EventBus(redis_client=redis_client)
    register_cross_context_handlers(
        bus, training_collection_service=training_collection_service
    )
    set_event_bus(bus)
    logger.info("Event bus bootstrap complete")
    return bus
