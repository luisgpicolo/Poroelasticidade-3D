"""Unit tests for the published-language contracts between bounded contexts.

The contracts in ``src.shared.contracts`` are the anti-corruption layer of
the architecture: they must be JSON-serialisable, immutable, and preserve
every field through a serialise/deserialise round-trip so that consuming
contexts can reconstruct them without depending on the producer's domain
model.
"""

from __future__ import annotations

import dataclasses
import json
import uuid
from datetime import UTC, datetime

import pytest

from src.shared.contracts import (
    AnalyticsResultContract,
    SimulationCompletedContract,
    SimulationFailedContract,
    UserNotificationContract,
    VisualizationReadyContract,
)

# Contracts added by the Phase 3 cross-context wiring; guarded so this
# module keeps working against older revisions of the published language.
try:
    from src.shared.contracts import (
        AnalyticsOptimizationCompletedContract,
        SurrogateModelTrainedContract,
    )

    HAS_ANALYTICS_EVENT_CONTRACTS = True
except ImportError:  # pragma: no cover - pre-Phase 3 fallback
    HAS_ANALYTICS_EVENT_CONTRACTS = False

FIXED_TS = datetime(2026, 7, 9, 12, 0, 0, tzinfo=UTC)


def _json_roundtrip(contract) -> dict:
    """Serialise via to_dict + JSON and parse back — the wire format."""
    return json.loads(json.dumps(contract.to_dict()))


class TestSimulationCompletedContract:
    def test_roundtrip_preserves_all_fields(self):
        sim_id = uuid.uuid4()
        original = SimulationCompletedContract(
            simulation_id=sim_id,
            elapsed_seconds=12.5,
            result_summary={"max_pressure": 1.0e6, "steps": 24},
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = SimulationCompletedContract(
            simulation_id=uuid.UUID(data["simulation_id"]),
            elapsed_seconds=data["elapsed_seconds"],
            result_summary=data["result_summary"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_required_fields_enforced(self):
        with pytest.raises(TypeError):
            SimulationCompletedContract()  # type: ignore[call-arg]

    def test_is_immutable(self):
        contract = SimulationCompletedContract(
            simulation_id=uuid.uuid4(), elapsed_seconds=1.0
        )
        with pytest.raises(dataclasses.FrozenInstanceError):
            contract.elapsed_seconds = 2.0  # type: ignore[misc]

    def test_default_timestamp_is_utc_aware(self):
        contract = SimulationCompletedContract(
            simulation_id=uuid.uuid4(), elapsed_seconds=1.0
        )
        assert contract.timestamp.tzinfo is not None


class TestSimulationFailedContract:
    def test_roundtrip_preserves_all_fields(self):
        sim_id = uuid.uuid4()
        original = SimulationFailedContract(
            simulation_id=sim_id,
            error_message="Newton solver diverged at step 7",
            step=7,
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = SimulationFailedContract(
            simulation_id=uuid.UUID(data["simulation_id"]),
            error_message=data["error_message"],
            step=data["step"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_required_fields_enforced(self):
        with pytest.raises(TypeError):
            SimulationFailedContract(simulation_id=uuid.uuid4())  # type: ignore[call-arg]

    def test_default_step_signals_pre_solve_failure(self):
        contract = SimulationFailedContract(
            simulation_id=uuid.uuid4(), error_message="mesh generation failed"
        )
        assert contract.step == -1


class TestAnalyticsResultContract:
    def test_roundtrip_preserves_all_fields(self):
        sim_id = uuid.uuid4()
        original = AnalyticsResultContract(
            simulation_id=sim_id,
            result_type="surrogate_trained",
            model_id="fno-v3",
            metrics={"rmse": 0.012, "r2": 0.98},
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = AnalyticsResultContract(
            simulation_id=uuid.UUID(data["simulation_id"]),
            result_type=data["result_type"],
            model_id=data["model_id"],
            metrics=data["metrics"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_optional_simulation_id_serialises_as_none(self):
        contract = AnalyticsResultContract(result_type="sensitivity_completed")
        data = _json_roundtrip(contract)
        assert data["simulation_id"] is None


class TestVisualizationReadyContract:
    def test_roundtrip_preserves_all_fields(self):
        sim_id = uuid.uuid4()
        viz_id = uuid.uuid4()
        original = VisualizationReadyContract(
            simulation_id=sim_id,
            visualization_id=viz_id,
            format="vtk",
            size_bytes=2048,
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = VisualizationReadyContract(
            simulation_id=uuid.UUID(data["simulation_id"]),
            visualization_id=uuid.UUID(data["visualization_id"]),
            format=data["format"],
            size_bytes=data["size_bytes"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_required_fields_enforced(self):
        with pytest.raises(TypeError):
            VisualizationReadyContract(simulation_id=uuid.uuid4())  # type: ignore[call-arg]

    def test_default_format_is_gltf(self):
        contract = VisualizationReadyContract(
            simulation_id=uuid.uuid4(), visualization_id=uuid.uuid4()
        )
        assert contract.format == "gltf"


class TestUserNotificationContract:
    def test_roundtrip_preserves_all_fields(self):
        user_id = uuid.uuid4()
        sim_id = uuid.uuid4()
        original = UserNotificationContract(
            user_id=user_id,
            simulation_id=sim_id,
            notification_type="simulation_failed",
            message="Your simulation failed at step 7",
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = UserNotificationContract(
            user_id=uuid.UUID(data["user_id"]),
            simulation_id=uuid.UUID(data["simulation_id"]),
            notification_type=data["notification_type"],
            message=data["message"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_system_wide_notification_has_null_user(self):
        contract = UserNotificationContract(
            notification_type="maintenance", message="scheduled downtime"
        )
        data = _json_roundtrip(contract)
        assert data["user_id"] is None
        assert data["simulation_id"] is None


@pytest.mark.skipif(
    not HAS_ANALYTICS_EVENT_CONTRACTS,
    reason="analytics event contracts not present in this revision",
)
class TestSurrogateModelTrainedContract:
    def test_roundtrip_preserves_all_fields(self):
        original = SurrogateModelTrainedContract(
            model_id="fno-v2",
            metrics={"mse": 0.001, "r2": 0.99},
            elapsed_seconds=120.0,
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = SurrogateModelTrainedContract(
            model_id=data["model_id"],
            metrics=data["metrics"],
            elapsed_seconds=data["elapsed_seconds"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_required_fields_enforced(self):
        with pytest.raises(TypeError):
            SurrogateModelTrainedContract()  # type: ignore[call-arg]


@pytest.mark.skipif(
    not HAS_ANALYTICS_EVENT_CONTRACTS,
    reason="analytics event contracts not present in this revision",
)
class TestAnalyticsOptimizationCompletedContract:
    def test_roundtrip_preserves_all_fields(self):
        original = AnalyticsOptimizationCompletedContract(
            optimization_id="opt-7",
            pareto_front=[{"E": 1.0e9, "objective": 0.42}],
            hypervolume=0.87,
            timestamp=FIXED_TS,
        )

        data = _json_roundtrip(original)
        restored = AnalyticsOptimizationCompletedContract(
            optimization_id=data["optimization_id"],
            pareto_front=data["pareto_front"],
            hypervolume=data["hypervolume"],
            timestamp=datetime.fromisoformat(data["timestamp"]),
        )

        assert restored == original

    def test_required_fields_enforced(self):
        with pytest.raises(TypeError):
            AnalyticsOptimizationCompletedContract()  # type: ignore[call-arg]


class TestContractsSerialiseWithoutCustomEncoder:
    """to_dict output must be plain JSON types (str/int/float/dict/None)."""

    @pytest.mark.parametrize(
        "contract",
        [
            SimulationCompletedContract(simulation_id=uuid.uuid4(), elapsed_seconds=1.0),
            SimulationFailedContract(simulation_id=uuid.uuid4(), error_message="x"),
            AnalyticsResultContract(result_type="optimization_completed"),
            VisualizationReadyContract(
                simulation_id=uuid.uuid4(), visualization_id=uuid.uuid4()
            ),
            UserNotificationContract(notification_type="info", message="hello"),
        ],
        ids=lambda c: type(c).__name__,
    )
    def test_json_dumps_needs_no_default(self, contract):
        json.dumps(contract.to_dict())  # must not raise
