"""Event handlers for the Simulation application layer.

These handlers react to domain events and trigger cross-cutting
side effects such as surrogate data collection, user statistics
updates, WebSocket notifications, model registry updates, and
report generation.

All handlers are async functions that accept a single domain event.
They are registered with the ``EventBus`` at application startup.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.src.simulation.domain.events import (
    DomainEvent,
    SimulationCompleted,
    SimulationFailed,
)
from backend.src.analytics.domain.events import (
    OptimizationCompleted,
    SurrogateTrainingCompleted,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Handler: Collect surrogate training data on simulation completion
# ---------------------------------------------------------------------------

async def on_simulation_completed_collect_data(event: DomainEvent) -> None:
    """Trigger surrogate training data collection when a simulation completes.

    Extracts simulation results and stores them in a dataset that can
    later be used to train surrogate models (FNO, PINN, DeepONet).

    Args:
        event: A ``SimulationCompleted`` domain event.
    """
    if not isinstance(event, SimulationCompleted):
        return

    logger.info(
        "Collecting surrogate training data for simulation %s "
        "(elapsed=%.1f s)",
        event.simulation_id,
        event.elapsed_seconds,
    )
    # Integration point: in a full deployment this would call
    # TrainingDataPort.store_dataset() with the simulation results.
    # The actual adapter (e.g. MinIO, S3) handles persistence.
    #
    # Example (when wired up):
    #   results = await results_storage.get_results(event.simulation_id)
    #   dataset_id = training_data_port.store_dataset(results)
    #   logger.info("Stored dataset %s for simulation %s", dataset_id, event.simulation_id)


# ---------------------------------------------------------------------------
# Handler: Update user statistics on simulation completion
# ---------------------------------------------------------------------------

async def on_simulation_completed_update_stats(event: DomainEvent) -> None:
    """Update user statistics when a simulation completes.

    Increments the user's completed simulation count, total compute
    time, and other aggregate metrics.

    Args:
        event: A ``SimulationCompleted`` domain event.
    """
    if not isinstance(event, SimulationCompleted):
        return

    logger.info(
        "Updating user statistics for simulation %s "
        "(elapsed=%.1f s)",
        event.simulation_id,
        event.elapsed_seconds,
    )
    # Integration point: when user management is fully wired,
    # this would call UserRepositoryPort to update counters.
    #
    # Example:
    #   user = await user_repo.get(user_id)
    #   user.total_simulations += 1
    #   user.total_compute_seconds += event.elapsed_seconds
    #   await user_repo.update(user)


# ---------------------------------------------------------------------------
# Handler: Send WebSocket notification on simulation completion
# ---------------------------------------------------------------------------

async def on_simulation_completed_notify(event: DomainEvent) -> None:
    """Send a real-time WebSocket notification when a simulation completes.

    Uses the Redis pub/sub infrastructure to broadcast the notification
    to all connected WebSocket clients.

    Args:
        event: A ``SimulationCompleted`` domain event.
    """
    if not isinstance(event, SimulationCompleted):
        return

    logger.info(
        "Sending WebSocket notification for completed simulation %s",
        event.simulation_id,
    )
    # Integration point: publish to Redis notification channel.
    #
    # Example:
    #   from backend.src.shared.pubsub import publish_notification
    #   await publish_notification(
    #       "simulation_complete",
    #       {
    #           "simulation_id": str(event.simulation_id),
    #           "elapsed_seconds": event.elapsed_seconds,
    #           "result_summary": event.result_summary,
    #       },
    #       simulation_id=str(event.simulation_id),
    #   )


# ---------------------------------------------------------------------------
# Handler: Send WebSocket notification on simulation failure
# ---------------------------------------------------------------------------

async def on_simulation_failed_notify(event: DomainEvent) -> None:
    """Send a real-time WebSocket notification when a simulation fails.

    Args:
        event: A ``SimulationFailed`` domain event.
    """
    if not isinstance(event, SimulationFailed):
        return

    logger.warning(
        "Sending failure notification for simulation %s: %s",
        event.simulation_id,
        event.error_message,
    )
    # Integration point: publish failure notification via Redis pub/sub.


# ---------------------------------------------------------------------------
# Handler: Update model registry when a surrogate is trained
# ---------------------------------------------------------------------------

async def on_surrogate_trained_update_registry(event: DomainEvent) -> None:
    """Update the model registry when surrogate training completes.

    Registers the newly trained model version in the ML model registry
    (e.g. MLflow) and optionally promotes it to a staging stage.

    Args:
        event: A ``SurrogateTrainingCompleted`` domain event.
    """
    if not isinstance(event, SurrogateTrainingCompleted):
        return

    logger.info(
        "Updating model registry for model %s (metrics: %s)",
        event.model_id,
        event.metrics,
    )
    # Integration point: call ModelRegistryPort.register() / .promote().
    #
    # Example:
    #   model = await registry.get(event.model_id)
    #   model.metrics = event.metrics
    #   model.trained_at = event.timestamp
    #   registry.register(model)
    #   if event.metrics.get("relative_l2_error", 1.0) < 0.05:
    #       registry.promote(event.model_id, "production")


# ---------------------------------------------------------------------------
# Handler: Generate report when optimisation completes
# ---------------------------------------------------------------------------

async def on_optimization_completed_report(event: DomainEvent) -> None:
    """Generate an optimisation report when NSGA-II / BO completes.

    Creates a summary report with the Pareto front, hypervolume
    indicator, and recommended design points.

    Args:
        event: An ``OptimizationCompleted`` domain event.
    """
    if not isinstance(event, OptimizationCompleted):
        return

    logger.info(
        "Generating optimisation report for %s "
        "(hypervolume=%.4f, %d Pareto solutions)",
        event.optimization_id,
        event.hypervolume,
        len(event.pareto_front),
    )
    # Integration point: generate and persist a PDF/HTML report.
    #
    # Example:
    #   report = ReportGenerator.optimisation_report(
    #       optimization_id=event.optimization_id,
    #       pareto_front=event.pareto_front,
    #       hypervolume=event.hypervolume,
    #   )
    #   await report_storage.save(report)


# ---------------------------------------------------------------------------
# Registration helper
# ---------------------------------------------------------------------------

def register_simulation_event_handlers(event_bus: Any) -> None:
    """Register all simulation event handlers with the given event bus.

    Call this at application startup to wire up the event-driven
    side effects.

    Args:
        event_bus: An ``EventBus`` instance.
    """
    from backend.src.simulation.domain.events import SimulationCompleted as SC
    from backend.src.simulation.domain.events import SimulationFailed as SF
    from backend.src.analytics.domain.events import SurrogateTrainingCompleted as STC
    from backend.src.analytics.domain.events import OptimizationCompleted as OC

    event_bus.subscribe(SC, on_simulation_completed_collect_data)
    event_bus.subscribe(SC, on_simulation_completed_update_stats)
    event_bus.subscribe(SC, on_simulation_completed_notify)
    event_bus.subscribe(SF, on_simulation_failed_notify)
    event_bus.subscribe(STC, on_surrogate_trained_update_registry)
    event_bus.subscribe(OC, on_optimization_completed_report)

    logger.info("Registered %d simulation event handlers", 6)
