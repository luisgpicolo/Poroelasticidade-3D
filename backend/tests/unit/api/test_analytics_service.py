"""Unit tests for the AnalyticsService facade (src/analytics/service.py).

Adapters are replaced with in-memory fakes so no SALib/Optuna/scikit-learn
installation is required. Coroutines are driven with ``asyncio.run`` so the
tests do not depend on pytest-asyncio being installed.
"""

from __future__ import annotations

import asyncio
import uuid

import pytest

from src.analytics.service import (
    PARAMETER_NAMES,
    AnalyticsService,
    OptimizationStillRunning,
)
from src.api.schemas.analytics import (
    ObjectiveDefinition,
    OptimizationRequest,
    ParameterRange,
    PredictionRequest,
    SensitivityMethod,
    SensitivityRequest,
)

_TARGETS = ["max_displacement", "max_pressure", "consolidation_time"]


# =========================================================================
# Fakes
# =========================================================================

class FakeSensitivityAdapter:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def run_analysis(self, n_samples=64, parameter_ranges=None):
        self.calls.append({
            "n_samples": n_samples,
            "parameter_ranges": parameter_ranges,
        })
        return {
            "parameters": list(PARAMETER_NAMES),
            "outputs": {
                "max_displacement": {
                    "S1": [0.5, 0.2, 0.1, 0.1, 0.1],
                    "ST": [0.6, 0.3, 0.15, 0.15, 0.15],
                    "S1_conf": [0.01, 0.02, 0.03, 0.04, 0.05],
                    "ST_conf": [0.01, 0.02, 0.03, 0.04, 0.05],
                },
            },
        }


class FakeOptimizer:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.calls: list[dict] = []

    def optimize(self, n_trials, n_objectives, parameter_ranges=None):
        self.calls.append({
            "n_trials": n_trials,
            "n_objectives": n_objectives,
            "parameter_ranges": parameter_ranges,
        })
        if self.fail:
            raise RuntimeError("boom")
        return {
            "pareto_front": [
                {
                    # Log-scale parameters are stored as log10 values by the
                    # real OptunaOptimizer (trial.params)
                    "params": {"permeability": -13.0, "porosity": 0.2},
                    "displacement": 0.01,
                    "consolidation_time": 5.0,
                    "trial_number": 3,
                },
            ],
        }


class FakeUncertaintyAdapter:
    def __init__(self, trained: bool = True) -> None:
        self.trained = trained
        self.last_X = None

    def predict_with_uncertainty(self, X):
        if not self.trained:
            raise FileNotFoundError("GP models not found")
        self.last_X = X
        return {
            "feature_names": list(PARAMETER_NAMES),
            "target_names": list(_TARGETS),
            "predictions": {t: [float(i + 1)] for i, t in enumerate(_TARGETS)},
            "uncertainty": {t: [0.1 * (i + 1)] for i, t in enumerate(_TARGETS)},
        }


def _make_service(
    sensitivity: FakeSensitivityAdapter | None = None,
    optimizer: FakeOptimizer | None = None,
    uncertainty: FakeUncertaintyAdapter | None = None,
) -> AnalyticsService:
    return AnalyticsService(
        sensitivity_adapter_factory=lambda: sensitivity or FakeSensitivityAdapter(),
        optimizer_factory=lambda: optimizer or FakeOptimizer(),
        uncertainty_adapter_factory=lambda: uncertainty or FakeUncertaintyAdapter(),
    )


def _sensitivity_payload(**overrides) -> SensitivityRequest:
    defaults = dict(
        parameters=[
            ParameterRange(name="permeability", min_value=1e-16, max_value=1e-12, log_scale=True),
            ParameterRange(name="porosity", min_value=0.05, max_value=0.45),
        ],
        output_field="max_displacement",
        n_samples=64,
    )
    defaults.update(overrides)
    return SensitivityRequest(**defaults)


def _optimization_payload(**overrides) -> OptimizationRequest:
    defaults = dict(
        surrogate_id=uuid.uuid4(),
        parameters=[
            ParameterRange(name="permeability", min_value=1e-16, max_value=1e-12, log_scale=True),
        ],
        objectives=[
            ObjectiveDefinition(name="disp", field="max_displacement"),
            ObjectiveDefinition(name="t90", field="consolidation_time", minimize=False),
        ],
        population_size=10,
        n_generations=1,
    )
    defaults.update(overrides)
    return OptimizationRequest(**defaults)


async def _wait_pareto(service: AnalyticsService, opt_id, attempts: int = 200):
    for _ in range(attempts):
        try:
            return await service.get_pareto_front(opt_id)
        except OptimizationStillRunning:
            await asyncio.sleep(0.01)
    raise AssertionError("optimization did not finish in time")


# =========================================================================
# Sensitivity analysis
# =========================================================================

class TestRunSensitivity:
    def test_returns_indices_for_all_parameters(self) -> None:
        adapter = FakeSensitivityAdapter()
        service = _make_service(sensitivity=adapter)

        result = asyncio.run(service.run_sensitivity(_sensitivity_payload()))

        assert result["method"] == "sobol"
        assert result["output_field"] == "max_displacement"
        assert [i["parameter"] for i in result["indices"]] == list(PARAMETER_NAMES)
        assert result["indices"][0]["first_order"] == 0.5
        assert result["indices"][0]["total_order"] == 0.6
        assert result["indices"][1]["confidence_interval"] == 0.02
        assert result["task_id"]

    def test_log_scale_ranges_converted_to_log10(self) -> None:
        adapter = FakeSensitivityAdapter()
        service = _make_service(sensitivity=adapter)

        asyncio.run(service.run_sensitivity(_sensitivity_payload()))

        ranges = adapter.calls[0]["parameter_ranges"]
        assert ranges["permeability"] == pytest.approx((-16.0, -12.0))
        assert ranges["porosity"] == pytest.approx((0.05, 0.45))

    def test_unsupported_method_raises(self) -> None:
        service = _make_service()
        with pytest.raises(ValueError):
            asyncio.run(service.run_sensitivity(
                _sensitivity_payload(method=SensitivityMethod.MORRIS)
            ))

    def test_unknown_output_field_raises(self) -> None:
        service = _make_service()
        with pytest.raises(ValueError):
            asyncio.run(service.run_sensitivity(
                _sensitivity_payload(output_field="nonexistent")
            ))

    def test_unknown_parameter_raises(self) -> None:
        service = _make_service()
        payload = _sensitivity_payload(
            parameters=[ParameterRange(name="gravity", min_value=1.0, max_value=2.0)]
        )
        with pytest.raises(ValueError):
            asyncio.run(service.run_sensitivity(payload))

    def test_nonpositive_log_scale_bound_raises(self) -> None:
        service = _make_service()
        payload = _sensitivity_payload(
            parameters=[ParameterRange(name="permeability", min_value=-1.0, max_value=1.0)]
        )
        with pytest.raises(ValueError):
            asyncio.run(service.run_sensitivity(payload))


# =========================================================================
# Optimization
# =========================================================================

class TestOptimization:
    def test_run_and_get_pareto_front(self) -> None:
        optimizer = FakeOptimizer()
        service = _make_service(optimizer=optimizer)

        async def scenario():
            response = await service.run_optimization(_optimization_payload())
            assert response["status"] == "running"
            assert response["task_id"] == str(response["id"])
            pareto = await _wait_pareto(service, response["id"])
            return response, pareto

        response, pareto = asyncio.run(scenario())

        assert pareto["optimization_id"] == response["id"]
        assert len(pareto["points"]) == 1
        point = pareto["points"][0]
        # Physical units out: log10(-13.0) from the optimizer becomes 1e-13
        assert point["parameters"] == {
            "permeability": pytest.approx(1e-13),
            "porosity": 0.2,
        }
        assert point["objectives"] == {"displacement": 0.01, "consolidation_time": 5.0}
        assert pareto["hypervolume"] is None

        call = optimizer.calls[0]
        assert call["n_trials"] == 10  # population_size * n_generations
        assert call["n_objectives"] == 2

    def test_unknown_optimization_returns_none(self) -> None:
        service = _make_service()
        assert asyncio.run(service.get_pareto_front(uuid.uuid4())) is None

    def test_failed_optimization_raises_runtime_error(self) -> None:
        service = _make_service(optimizer=FakeOptimizer(fail=True))

        async def scenario():
            response = await service.run_optimization(_optimization_payload())
            for _ in range(200):
                try:
                    return await service.get_pareto_front(response["id"])
                except OptimizationStillRunning:
                    await asyncio.sleep(0.01)
            raise AssertionError("optimization did not finish in time")

        with pytest.raises(RuntimeError, match="boom"):
            asyncio.run(scenario())


# =========================================================================
# Prediction
# =========================================================================

class TestPredict:
    def test_predict_with_trained_models(self) -> None:
        adapter = FakeUncertaintyAdapter()
        service = _make_service(uncertainty=adapter)
        surrogate_id = uuid.uuid4()
        payload = PredictionRequest(
            input_values={
                "permeability": 1e-13,
                "young_modulus": 14.4e9,
                "biot_coefficient": 0.79,
                "porosity": 0.2,
                "poisson_ratio": 0.2,
            },
        )

        result = asyncio.run(service.predict(surrogate_id, payload))

        assert result["surrogate_id"] == surrogate_id
        assert [r["field_name"] for r in result["results"]] == _TARGETS
        assert result["results"][0]["predicted_value"] == 1.0
        assert result["results"][0]["uncertainty"] == pytest.approx(0.1)
        # Input vector follows PARAMETER_NAMES ordering
        assert adapter.last_X.tolist() == [[1e-13, 14.4e9, 0.79, 0.2, 0.2]]

    def test_predict_without_uncertainty(self) -> None:
        service = _make_service()
        payload = PredictionRequest(
            input_values={n: 0.2 for n in PARAMETER_NAMES},
            return_uncertainty=False,
        )
        result = asyncio.run(service.predict(uuid.uuid4(), payload))
        assert all(r["uncertainty"] is None for r in result["results"])

    def test_missing_inputs_raise_value_error(self) -> None:
        service = _make_service()
        payload = PredictionRequest(input_values={"permeability": 1e-13})
        with pytest.raises(ValueError):
            asyncio.run(service.predict(uuid.uuid4(), payload))

    def test_untrained_models_raise_file_not_found(self) -> None:
        service = _make_service(uncertainty=FakeUncertaintyAdapter(trained=False))
        payload = PredictionRequest(input_values={n: 0.2 for n in PARAMETER_NAMES})
        with pytest.raises(FileNotFoundError):
            asyncio.run(service.predict(uuid.uuid4(), payload))
