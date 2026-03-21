"""Unit tests for the Analytics bounded-context domain entities."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest

from src.analytics.domain.entities import (
    Prediction,
    SensitivityResult,
    SurrogateModel,
    SurrogateModelType,
    TrainingRun,
    TrainingStatus,
)

from tests.conftest import make_surrogate_model, make_training_run


# =========================================================================
# SurrogateModel
# =========================================================================

class TestSurrogateModel:
    def test_default_creation(self) -> None:
        model = make_surrogate_model()
        assert model.name == "Test FNO Model"
        assert model.model_type == SurrogateModelType.FNO
        assert model.version == "0.1.0"

    def test_id_is_valid_uuid(self) -> None:
        model = make_surrogate_model()
        parsed = uuid.UUID(model.id)
        assert str(parsed) == model.id

    def test_custom_architecture_config(self) -> None:
        model = make_surrogate_model(
            model_type=SurrogateModelType.PINN,
            architecture_config={"layers": [64, 64, 64], "activation": "tanh"},
        )
        assert model.model_type == SurrogateModelType.PINN
        assert "layers" in model.architecture_config

    def test_metrics_default_empty(self) -> None:
        model = make_surrogate_model()
        assert model.metrics == {}

    def test_model_types_enum(self) -> None:
        assert SurrogateModelType.FNO.value == "fno"
        assert SurrogateModelType.PINN.value == "pinn"
        assert SurrogateModelType.DEEPONET.value == "deeponet"
        assert SurrogateModelType.POD.value == "pod"


# =========================================================================
# TrainingRun
# =========================================================================

class TestTrainingRun:
    def test_default_creation(self) -> None:
        run = make_training_run()
        assert run.status == TrainingStatus.PENDING
        assert run.epochs == 500

    def test_linked_to_model(self) -> None:
        model = make_surrogate_model()
        run = make_training_run(model_id=model.id)
        assert run.model_id == model.id

    def test_training_status_values(self) -> None:
        assert TrainingStatus.PENDING.value == "pending"
        assert TrainingStatus.TRAINING.value == "training"
        assert TrainingStatus.COMPLETED.value == "completed"
        assert TrainingStatus.FAILED.value == "failed"

    def test_losses_initially_none(self) -> None:
        run = make_training_run()
        assert run.train_loss is None
        assert run.val_loss is None

    def test_timestamps_initially_none(self) -> None:
        run = make_training_run()
        assert run.started_at is None
        assert run.completed_at is None


# =========================================================================
# Prediction
# =========================================================================

class TestPrediction:
    def test_default_prediction(self) -> None:
        pred = Prediction()
        assert pred.model_id == ""
        assert pred.inference_time_ms == 0.0
        assert pred.displacement_field is None
        assert pred.pressure_field is None

    def test_prediction_with_input_params(self) -> None:
        pred = Prediction(
            model_id=str(uuid.uuid4()),
            input_params={"E": 14.4e9, "nu": 0.2, "k_perm": 1.9e-13},
            inference_time_ms=12.5,
        )
        assert "E" in pred.input_params
        assert pred.inference_time_ms == 12.5

    def test_prediction_has_unique_id(self) -> None:
        p1 = Prediction()
        p2 = Prediction()
        assert p1.id != p2.id


# =========================================================================
# SensitivityResult
# =========================================================================

class TestSensitivityResult:
    def test_default_values(self) -> None:
        sr = SensitivityResult()
        assert sr.parameter_name == ""
        assert sr.first_order_index == 0.0
        assert sr.total_order_index == 0.0
        assert sr.confidence_interval == (0.0, 0.0)

    def test_custom_sensitivity(self) -> None:
        sr = SensitivityResult(
            parameter_name="biot_coefficient",
            first_order_index=0.45,
            total_order_index=0.52,
            confidence_interval=(0.40, 0.50),
        )
        assert sr.parameter_name == "biot_coefficient"
        assert sr.total_order_index > sr.first_order_index
