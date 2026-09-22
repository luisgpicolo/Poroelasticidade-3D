"""Pydantic v2 schemas for analytics endpoints."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------

class SurrogateStatus(str, Enum):
    """Training lifecycle states."""

    PENDING = "pending"
    TRAINING = "training"
    READY = "ready"
    FAILED = "failed"


class SurrogateModelType(str, Enum):
    """Supported surrogate model architectures."""

    GAUSSIAN_PROCESS = "gaussian_process"
    NEURAL_NETWORK = "neural_network"
    POLYNOMIAL_CHAOS = "polynomial_chaos"


class SensitivityMethod(str, Enum):
    """Supported sensitivity analysis methods."""

    SOBOL = "sobol"
    MORRIS = "morris"
    FAST = "fast"


class OptimizationAlgorithm(str, Enum):
    """Supported multi-objective optimization algorithms."""

    NSGA2 = "nsga2"
    NSGA3 = "nsga3"
    MOEAD = "moead"


# ---------------------------------------------------------------------------
# Surrogate training
# ---------------------------------------------------------------------------

class ParameterRange(BaseModel):
    """Range for a single input parameter."""

    model_config = ConfigDict(frozen=True)

    name: str
    min_value: float
    max_value: float
    log_scale: bool = False


class SurrogateTrainingRunRequest(BaseModel):
    """Request body accepted by ``POST /analytics/surrogates/train``.

    The shipped training pipeline (``solver/surrogate_model.py``) runs on a
    fixed dataset and takes no parameters, so the only valid body is an empty
    object. Unknown fields are rejected with 422 instead of being silently
    ignored, which used to make a mistyped payload look accepted.

    ``SurrogateTrainRequest`` below describes the richer, parametrised contract
    that this deployment does not implement yet.
    """

    model_config = ConfigDict(extra="forbid")


class SurrogateTrainRequest(BaseModel):
    """Request body to start surrogate model training."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=256)
    model_type: SurrogateModelType = SurrogateModelType.GAUSSIAN_PROCESS
    simulation_ids: list[UUID] = Field(..., min_length=1, description="Training data source simulations")
    input_parameters: list[ParameterRange] = Field(..., min_length=1)
    output_fields: list[str] = Field(..., min_length=1, description="Target output fields")
    hyperparameters: dict[str, Any] = Field(default_factory=dict)


class SurrogateSummary(BaseModel):
    """Compact surrogate model representation."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    model_type: SurrogateModelType
    status: SurrogateStatus
    r2_score: float | None = None
    created_at: datetime
    updated_at: datetime


class SurrogateListResponse(BaseModel):
    """Paginated list of surrogate models."""

    items: list[SurrogateSummary]
    total: int


class SurrogateTrainResponse(BaseModel):
    """Response after starting surrogate training."""

    id: UUID
    status: SurrogateStatus
    task_id: str


# ---------------------------------------------------------------------------
# Prediction
# ---------------------------------------------------------------------------

class PredictionRequest(BaseModel):
    """Request body for running a surrogate prediction."""

    input_values: dict[str, float] = Field(..., description="Parameter name -> value mapping")
    return_uncertainty: bool = Field(True, description="Include uncertainty estimates")


class PredictionResult(BaseModel):
    """Single output field prediction."""

    field_name: str
    predicted_value: float
    uncertainty: float | None = None


class PredictionResponse(BaseModel):
    """Surrogate prediction results."""

    surrogate_id: UUID
    results: list[PredictionResult]


# ---------------------------------------------------------------------------
# Sensitivity analysis
# ---------------------------------------------------------------------------

class SensitivityRequest(BaseModel):
    """Request body for sensitivity analysis."""

    model_config = ConfigDict(str_strip_whitespace=True)

    simulation_id: UUID | None = Field(None, description="Base simulation (if using FE model)")
    surrogate_id: UUID | None = Field(None, description="Surrogate to evaluate (faster)")
    method: SensitivityMethod = SensitivityMethod.SOBOL
    parameters: list[ParameterRange] = Field(..., min_length=1)
    output_field: str
    n_samples: int = Field(1024, ge=64, description="Number of samples")


class SensitivityIndex(BaseModel):
    """Sensitivity index for one parameter."""

    parameter: str
    first_order: float
    total_order: float
    confidence_interval: float | None = None


class SensitivityResponse(BaseModel):
    """Sensitivity analysis results."""

    method: SensitivityMethod
    output_field: str
    indices: list[SensitivityIndex]
    task_id: str


# ---------------------------------------------------------------------------
# Optimization
# ---------------------------------------------------------------------------

class ObjectiveDefinition(BaseModel):
    """Single objective for multi-objective optimization."""

    model_config = ConfigDict(frozen=True)

    name: str
    field: str
    minimize: bool = True


class ConstraintDefinition(BaseModel):
    """Optimization constraint."""

    model_config = ConfigDict(frozen=True)

    field: str
    min_value: float | None = None
    max_value: float | None = None


class OptimizationRequest(BaseModel):
    """Request body to start a multi-objective optimization."""

    model_config = ConfigDict(str_strip_whitespace=True)

    surrogate_id: UUID = Field(..., description="Surrogate model to optimize over")
    algorithm: OptimizationAlgorithm = OptimizationAlgorithm.NSGA2
    parameters: list[ParameterRange] = Field(..., min_length=1)
    objectives: list[ObjectiveDefinition] = Field(..., min_length=1)
    constraints: list[ConstraintDefinition] = Field(default_factory=list)
    population_size: int = Field(100, ge=10)
    n_generations: int = Field(200, ge=1)


class OptimizationResponse(BaseModel):
    """Response after starting optimization."""

    id: UUID
    task_id: str
    status: str


class ParetoPoint(BaseModel):
    """A single point on the Pareto front."""

    parameters: dict[str, float]
    objectives: dict[str, float]


class ParetoFrontResponse(BaseModel):
    """Complete Pareto front for a finished optimization."""

    optimization_id: UUID
    points: list[ParetoPoint]
    hypervolume: float | None = None


# ---------------------------------------------------------------------------
# Explainability (SHAP / LIME)
# ---------------------------------------------------------------------------

class SHAPRequest(BaseModel):
    """Request body for KernelSHAP analysis."""

    parameter_vectors: list[list[float]] = Field(
        ...,
        min_length=1,
        description=(
            "List of parameter vectors to explain.  Each vector has 5 entries: "
            "[permeability, young_modulus, biot_coefficient, porosity, poisson_ratio]"
        ),
    )
    n_samples: int = Field(100, ge=10, description="Number of KernelSHAP coalition samples")
    model_dir: str | None = Field(None, description="Override surrogate model directory")


class SHAPResponse(BaseModel):
    """Response with SHAP values and feature importance."""

    feature_names: list[str]
    target_names: list[str]
    shap_values: dict[str, list[list[float]]]
    feature_importance: dict[str, dict[str, float]]
    expected_values: list[float]


class LIMERequest(BaseModel):
    """Request body for a single-instance LIME explanation."""

    parameter_vector: list[float] = Field(
        ...,
        min_length=5,
        max_length=5,
        description="Single parameter vector (5 entries)",
    )
    target_idx: int = Field(0, ge=0, description="Output target index to explain")
    num_features: int = Field(5, ge=1)
    num_samples: int = Field(500, ge=50)
    model_dir: str | None = Field(None, description="Override surrogate model directory")


class FeatureWeight(BaseModel):
    """A single feature's LIME weight."""

    feature: str
    weight: float


class LIMEResponse(BaseModel):
    """Response with LIME local explanation."""

    target: str
    local_prediction: float | None = None
    intercept: float | None = None
    feature_weights: list[FeatureWeight]
    r2_score: float | None = None


# ---------------------------------------------------------------------------
# Uncertainty quantification
# ---------------------------------------------------------------------------

class UncertaintyRequest(BaseModel):
    """Request body for uncertainty estimation."""

    parameter_vectors: list[list[float]] = Field(
        ...,
        min_length=1,
        description="Parameter vectors (each 5 entries)",
    )
    model_dir: str | None = Field(None, description="Override model directory")
    n_mc: int = Field(50, ge=1, description="MC-Dropout forward passes (FNO only)")


class UncertaintyResponse(BaseModel):
    """Response with predictions and uncertainty estimates."""

    feature_names: list[str]
    target_names: list[str]
    predictions: dict[str, list[float]]
    uncertainty: dict[str, list[float]]
