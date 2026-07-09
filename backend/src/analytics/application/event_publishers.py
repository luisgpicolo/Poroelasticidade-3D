"""Published-language translators for the Analytics bounded context.

The Analytics context owns the translation from its internal domain events
(``SurrogateTrainingCompleted``, ``OptimizationCompleted``) into the shared
contracts defined in ``src.shared.contracts``. Other contexts subscribe to
the contracts only — they never import ``src.analytics.domain.events``.

This is the anti-corruption / published-language pattern of the TCC
architecture: internal event -> (analytics-owned translator) -> contract on
the EventBus -> cross-context consumers.

Usage (composition root)::

    from src.analytics.application.event_publishers import (
        register_analytics_contract_publishers,
    )
    register_analytics_contract_publishers(event_bus)
"""

from __future__ import annotations

import logging
from typing import Any

from src.analytics.domain.events import (
    OptimizationCompleted,
    SurrogateTrainingCompleted,
)
from src.shared.contracts import (
    AnalyticsOptimizationCompletedContract,
    SurrogateModelTrainedContract,
)
from src.shared.events import DomainEvent

logger = logging.getLogger(__name__)


def surrogate_training_completed_to_contract(
    event: SurrogateTrainingCompleted,
) -> SurrogateModelTrainedContract:
    """Translate the internal training event into its published contract."""
    return SurrogateModelTrainedContract(
        model_id=event.model_id,
        metrics=dict(event.metrics),
        elapsed_seconds=event.elapsed,
        timestamp=event.timestamp,
    )


def optimization_completed_to_contract(
    event: OptimizationCompleted,
) -> AnalyticsOptimizationCompletedContract:
    """Translate the internal optimisation event into its published contract."""
    return AnalyticsOptimizationCompletedContract(
        optimization_id=event.optimization_id,
        pareto_front=list(event.pareto_front),
        hypervolume=event.hypervolume,
        timestamp=event.timestamp,
    )


def make_contract_publishers(event_bus: Any) -> dict[str, Any]:
    """Build the async handlers that republish internal events as contracts.

    Args:
        event_bus: The ``EventBus`` on which contracts are published.

    Returns:
        Mapping of internal event type name -> async handler.
    """

    async def publish_surrogate_trained_contract(event: DomainEvent) -> None:
        if not isinstance(event, SurrogateTrainingCompleted):
            return
        contract = surrogate_training_completed_to_contract(event)
        logger.info(
            "Publishing SurrogateModelTrainedContract for model %s",
            contract.model_id,
        )
        await event_bus.publish(contract)

    async def publish_optimization_completed_contract(event: DomainEvent) -> None:
        if not isinstance(event, OptimizationCompleted):
            return
        contract = optimization_completed_to_contract(event)
        logger.info(
            "Publishing AnalyticsOptimizationCompletedContract for run %s",
            contract.optimization_id,
        )
        await event_bus.publish(contract)

    return {
        SurrogateTrainingCompleted.__name__: publish_surrogate_trained_contract,
        OptimizationCompleted.__name__: publish_optimization_completed_contract,
    }


def register_analytics_contract_publishers(event_bus: Any) -> None:
    """Subscribe the analytics -> contract translators on the event bus.

    After registration, any internal ``SurrogateTrainingCompleted`` or
    ``OptimizationCompleted`` event published by the Analytics context is
    automatically republished as its shared contract, which is what the
    other bounded contexts consume.

    Args:
        event_bus: An ``EventBus`` instance.
    """
    for event_name, handler in make_contract_publishers(event_bus).items():
        event_bus.subscribe(event_name, handler)
    logger.info("Analytics contract publishers registered (published language)")
