"""Unit tests for cross-context event communication (published language).

Covers the two architectural integrations wired in ``src.shared.bootstrap``:

1. The REAL ``SimulationCompleted -> Analytics`` handler: the event is
   translated into a ``SimulationCompletedContract`` and persisted as a
   surrogate-training candidate through ``TrainingCandidatePort`` — an
   observable side effect, not a log stub.
2. The analytics published-language translators: internal analytics events
   (``SurrogateTrainingCompleted``, ``OptimizationCompleted``) are
   republished as the shared contracts that other contexts consume.

All tests use the in-process ``EventBus`` (no Redis) and the in-memory
``TrainingCandidatePort`` adapter — no external dependencies.
"""

from __future__ import annotations

import uuid

from src.analytics.adapters.training_candidates import (
    InMemoryTrainingCandidateRepository,
)
from src.analytics.application.event_publishers import (
    register_analytics_contract_publishers,
)
from src.analytics.application.services import TrainingDataCollectionService
from src.analytics.domain.events import (
    OptimizationCompleted,
    SurrogateTrainingCompleted,
)
from src.shared.bootstrap import register_cross_context_handlers
from src.shared.contracts import (
    AnalyticsOptimizationCompletedContract,
    SurrogateModelTrainedContract,
)
from src.shared.event_bus import EventBus
from src.shared.events import DomainEvent
from src.simulation.domain.events import SimulationCompleted


def _make_service() -> TrainingDataCollectionService:
    return TrainingDataCollectionService(InMemoryTrainingCandidateRepository())


# ---------------------------------------------------------------------------
# SimulationCompleted -> Analytics (real training-candidate registration)
# ---------------------------------------------------------------------------

class TestSimulationCompletedRegistersTrainingCandidate:
    async def test_candidate_is_persisted_with_contract_data(self) -> None:
        bus = EventBus()
        service = _make_service()
        register_cross_context_handlers(bus, training_collection_service=service)

        sim_id = uuid.uuid4()
        await bus.publish(
            SimulationCompleted(
                simulation_id=sim_id,
                elapsed_seconds=12.5,
                result_summary={"max_pressure": 1.0e5, "max_displacement": 0.02},
            )
        )

        candidates = await service.list_candidates()
        assert len(candidates) == 1
        candidate = candidates[0]
        assert candidate.simulation_id == str(sim_id)
        assert candidate.elapsed_seconds == 12.5
        assert candidate.result_summary["max_pressure"] == 1.0e5
        assert candidate.status == "pending"

    async def test_bootstrap_returns_default_service_when_none_given(self) -> None:
        bus = EventBus()
        service = register_cross_context_handlers(bus)

        await bus.publish(
            SimulationCompleted(simulation_id=uuid.uuid4(), elapsed_seconds=1.0)
        )

        candidates = await service.list_candidates(status="pending")
        assert len(candidates) == 1

    async def test_each_completed_simulation_creates_one_candidate(self) -> None:
        bus = EventBus()
        service = _make_service()
        register_cross_context_handlers(bus, training_collection_service=service)

        for _ in range(3):
            await bus.publish(
                SimulationCompleted(
                    simulation_id=uuid.uuid4(), elapsed_seconds=2.0
                )
            )

        assert len(await service.list_candidates()) == 3

    async def test_unrelated_events_do_not_create_candidates(self) -> None:
        bus = EventBus()
        service = _make_service()
        register_cross_context_handlers(bus, training_collection_service=service)

        await bus.publish(
            SurrogateTrainingCompleted(model_id="m-1", metrics={"r2": 0.9})
        )

        assert await service.list_candidates() == []


# ---------------------------------------------------------------------------
# Analytics internal events -> published-language contracts
# ---------------------------------------------------------------------------

class TestAnalyticsContractPublication:
    async def test_surrogate_training_completed_republished_as_contract(
        self,
    ) -> None:
        bus = EventBus()
        register_analytics_contract_publishers(bus)

        received: list[SurrogateModelTrainedContract] = []

        async def collector(event) -> None:  # noqa: ANN001
            received.append(event)

        bus.subscribe(SurrogateModelTrainedContract.__name__, collector)

        await bus.publish(
            SurrogateTrainingCompleted(
                model_id="fno-42",
                metrics={"r2": 0.98, "relative_l2": 0.015},
                elapsed=42.0,
            )
        )

        assert len(received) == 1
        contract = received[0]
        assert isinstance(contract, SurrogateModelTrainedContract)
        # Consumers get the published language, never the internal event.
        assert not isinstance(contract, DomainEvent)
        assert contract.model_id == "fno-42"
        assert contract.metrics == {"r2": 0.98, "relative_l2": 0.015}
        assert contract.elapsed_seconds == 42.0

    async def test_optimization_completed_republished_as_contract(self) -> None:
        bus = EventBus()
        register_analytics_contract_publishers(bus)

        received: list[AnalyticsOptimizationCompletedContract] = []

        async def collector(event) -> None:  # noqa: ANN001
            received.append(event)

        bus.subscribe(
            AnalyticsOptimizationCompletedContract.__name__, collector
        )

        pareto = [{"permeability": 1e-14, "objective": 0.1}]
        await bus.publish(
            OptimizationCompleted(
                optimization_id="opt-7",
                pareto_front=pareto,
                hypervolume=0.85,
            )
        )

        assert len(received) == 1
        contract = received[0]
        assert isinstance(contract, AnalyticsOptimizationCompletedContract)
        assert not isinstance(contract, DomainEvent)
        assert contract.optimization_id == "opt-7"
        assert contract.pareto_front == pareto
        assert contract.hypervolume == 0.85

    async def test_bootstrap_wires_publishers_end_to_end(self) -> None:
        """The full bootstrap chain republishes internal events as contracts."""
        bus = EventBus()
        register_cross_context_handlers(
            bus, training_collection_service=_make_service()
        )

        received: list[SurrogateModelTrainedContract] = []

        async def collector(event) -> None:  # noqa: ANN001
            received.append(event)

        bus.subscribe(SurrogateModelTrainedContract.__name__, collector)

        await bus.publish(
            SurrogateTrainingCompleted(model_id="gp-1", metrics={"r2": 0.91})
        )

        assert len(received) == 1
        assert received[0].model_id == "gp-1"

    async def test_contract_serialises_for_redis_transport(self) -> None:
        """Contracts expose to_dict() as required by EventBus Redis publishing."""
        contract = SurrogateModelTrainedContract(
            model_id="m-9", metrics={"r2": 0.5}, elapsed_seconds=1.5
        )
        payload = contract.to_dict()
        assert payload["model_id"] == "m-9"
        assert payload["metrics"] == {"r2": 0.5}
        assert payload["elapsed_seconds"] == 1.5
        assert isinstance(payload["timestamp"], str)
