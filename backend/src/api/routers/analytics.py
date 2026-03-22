"""Analytics endpoints: surrogates, sensitivity, and optimization."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.src.api.schemas.analytics import (
    OptimizationRequest,
    OptimizationResponse,
    ParetoFrontResponse,
    PredictionRequest,
    PredictionResponse,
    SensitivityRequest,
    SensitivityResponse,
    SurrogateListResponse,
    SurrogateTrainRequest,
    SurrogateTrainResponse,
)
from shared.rbac import require_any_role

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/analytics", tags=["analytics"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_analytics_service():  # noqa: ANN202
    """Return the analytics service instance."""
    from backend.src.analytics.service import AnalyticsService  # type: ignore[import-untyped]

    return AnalyticsService()


# ---------------------------------------------------------------------------
# Surrogate model endpoints
# ---------------------------------------------------------------------------

@router.post(
    "/surrogates/train",
    response_model=SurrogateTrainResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start surrogate model training",
    dependencies=[Depends(require_any_role(["Admin", "Engineer"]))],
)
async def train_surrogate(
    payload: SurrogateTrainRequest,
    service=Depends(_get_analytics_service),
) -> SurrogateTrainResponse:
    """Launch asynchronous training of a surrogate model.

    The training job runs in the background; poll the surrogate status or
    subscribe to notifications to know when it completes.
    """
    result = await service.train_surrogate(payload)
    return result


@router.get(
    "/surrogates",
    response_model=SurrogateListResponse,
    summary="List surrogate models",
)
async def list_surrogates(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    service=Depends(_get_analytics_service),
) -> SurrogateListResponse:
    """Return a paginated list of surrogate models."""
    items, total = await service.list_surrogates(offset=offset, limit=limit)
    return SurrogateListResponse(items=items, total=total)


@router.post(
    "/surrogates/{surrogate_id}/predict",
    response_model=PredictionResponse,
    summary="Run surrogate prediction",
    dependencies=[Depends(require_any_role(["Admin", "Engineer"]))],
)
async def predict(
    surrogate_id: UUID,
    payload: PredictionRequest,
    service=Depends(_get_analytics_service),
) -> PredictionResponse:
    """Evaluate the surrogate model at the given input point.

    Returns predicted output values and optional uncertainty estimates.
    """
    result = await service.predict(surrogate_id, payload)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Surrogate model not found")
    return result


# ---------------------------------------------------------------------------
# Sensitivity analysis
# ---------------------------------------------------------------------------

@router.post(
    "/sensitivity",
    response_model=SensitivityResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Run sensitivity analysis",
    dependencies=[Depends(require_any_role(["Admin", "Engineer"]))],
)
async def run_sensitivity(
    payload: SensitivityRequest,
    service=Depends(_get_analytics_service),
) -> SensitivityResponse:
    """Launch a global sensitivity analysis (Sobol, Morris, or FAST).

    The analysis runs asynchronously; the response includes a ``task_id``
    that can be used to poll for completion.
    """
    result = await service.run_sensitivity(payload)
    return result


# ---------------------------------------------------------------------------
# Multi-objective optimization
# ---------------------------------------------------------------------------

@router.post(
    "/optimization",
    response_model=OptimizationResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Run multi-objective optimization",
    dependencies=[Depends(require_any_role(["Admin", "Engineer"]))],
)
async def run_optimization(
    payload: OptimizationRequest,
    service=Depends(_get_analytics_service),
) -> OptimizationResponse:
    """Launch a multi-objective optimization using NSGA-II/III or MOEA/D.

    Uses the specified surrogate model as the objective evaluator for
    computational efficiency.
    """
    result = await service.run_optimization(payload)
    return result


@router.get(
    "/optimization/{optimization_id}/pareto",
    response_model=ParetoFrontResponse,
    summary="Get Pareto front",
)
async def get_pareto_front(
    optimization_id: UUID,
    service=Depends(_get_analytics_service),
) -> ParetoFrontResponse:
    """Retrieve the Pareto-optimal solution set for a completed optimization."""
    result = await service.get_pareto_front(optimization_id)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Optimization not found")
    return result
