"""CRUD and execution endpoints for poroelastic simulations."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status

from src.api.schemas.simulation import (
    SimulationCancelResponse,
    SimulationCreate,
    SimulationDetail,
    SimulationListResponse,
    SimulationResults,
    SimulationRunResponse,
    SimulationStatus,
    SimulationSummary,
    TimeStepResult,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/simulations", tags=["simulations"])


# ---------------------------------------------------------------------------
# RBAC helpers -- imported lazily so the router can load even when
# Keycloak / DB dependencies are unavailable.
# ---------------------------------------------------------------------------

def _get_current_user_or_none():
    """Return the current user dependency, or None if RBAC is unavailable."""
    try:
        from src.shared.rbac import get_current_user
        return get_current_user
    except Exception:
        return None


def _require_any_role_or_noop(roles: list[str]):
    """Return a dependency that checks roles, or a no-op if RBAC is unavailable."""
    try:
        from src.shared.rbac import require_any_role
        return Depends(require_any_role(roles))
    except Exception:
        return Depends(lambda: None)


def _require_role_or_noop(role: str):
    """Return a dependency that checks a single role, or a no-op."""
    try:
        from src.shared.rbac import require_role
        return Depends(require_role(role))
    except Exception:
        return Depends(lambda: None)


def _filter_by_ownership_safe(items: Any, current_user: Any) -> Any:
    """Filter items by ownership if the RBAC module is available."""
    try:
        from src.shared.rbac import filter_by_ownership
        return filter_by_ownership(items, current_user)
    except Exception:
        return items


# ---------------------------------------------------------------------------
# Dependencies (placeholder stubs resolved at runtime)
# ---------------------------------------------------------------------------

async def _get_simulation_service():  # noqa: ANN202
    """Return the simulation service instance.

    Wired up at application startup via dependency overrides.
    """
    try:
        from src.simulation.service import SimulationService  # type: ignore[import-untyped]
        return SimulationService()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Simulation service is not available",
        )


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.post(
    "/",
    response_model=SimulationDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new simulation",
)
async def create_simulation(
    payload: SimulationCreate,
    service=Depends(_get_simulation_service),
) -> SimulationDetail:
    """Persist a new simulation configuration."""
    sim = await service.create(payload)
    return sim


@router.get(
    "/",
    response_model=SimulationListResponse,
    summary="List simulations",
)
async def list_simulations(
    status_filter: SimulationStatus | None = Query(None, alias="status"),
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    sort_by: str = Query("created_at"),
    ascending: bool = Query(False),
    service=Depends(_get_simulation_service),
) -> SimulationListResponse:
    """Return a paginated list of simulations, optionally filtered by status."""
    items, total = await service.list(
        status=status_filter,
        offset=offset,
        limit=limit,
        sort_by=sort_by,
        ascending=ascending,
    )
    return SimulationListResponse(
        items=items,
        total=total,
        offset=offset,
        limit=limit,
    )


@router.delete(
    "/{simulation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a simulation",
)
async def delete_simulation(
    simulation_id: UUID,
    service=Depends(_get_simulation_service),
) -> None:
    """Delete a simulation."""
    result = await service.delete(simulation_id)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found"
        )


@router.get(
    "/{simulation_id}",
    response_model=SimulationDetail,
    summary="Get simulation details",
)
async def get_simulation(
    simulation_id: UUID,
    service=Depends(_get_simulation_service),
) -> SimulationDetail:
    """Retrieve full details for a single simulation."""
    sim = await service.get(simulation_id)
    if sim is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return sim


@router.post(
    "/{simulation_id}/run",
    response_model=SimulationRunResponse,
    summary="Start simulation execution",
)
async def run_simulation(
    simulation_id: UUID,
    service=Depends(_get_simulation_service),
) -> SimulationRunResponse:
    """Enqueue the simulation for execution."""
    result = await service.run(simulation_id)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return result


@router.post(
    "/{simulation_id}/cancel",
    response_model=SimulationCancelResponse,
    summary="Cancel a running simulation",
)
async def cancel_simulation(
    simulation_id: UUID,
    service=Depends(_get_simulation_service),
) -> SimulationCancelResponse:
    """Request cancellation of a running or queued simulation."""
    result = await service.cancel(simulation_id)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return result


@router.get(
    "/{simulation_id}/results",
    response_model=SimulationResults,
    summary="Get simulation results",
)
async def get_results(
    simulation_id: UUID,
    service=Depends(_get_simulation_service),
) -> SimulationResults:
    """Retrieve aggregated results across all completed time steps."""
    results = await service.get_results(simulation_id)
    if results is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation or results not found")
    return results


@router.get(
    "/{simulation_id}/results/{step}",
    response_model=TimeStepResult,
    summary="Get results for a specific time step",
)
async def get_step_result(
    simulation_id: UUID,
    step: int,
    service=Depends(_get_simulation_service),
) -> TimeStepResult:
    """Retrieve results for a single time step."""
    result = await service.get_step_result(simulation_id, step)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Time step not found")
    return result


@router.websocket("/{simulation_id}/progress")
async def simulation_progress(
    websocket: WebSocket,
    simulation_id: UUID,
) -> None:
    """Stream real-time progress updates for a running simulation."""
    await websocket.accept()

    try:
        from src.shared.cache import get_redis  # type: ignore[import-untyped]

        redis = get_redis()
        pubsub = redis.pubsub()
        channel = f"simulation:{simulation_id}:progress"
        await pubsub.subscribe(channel)

        logger.info("WebSocket client connected for simulation %s", simulation_id)

        async for message in pubsub.listen():
            if message["type"] == "message":
                await websocket.send_text(message["data"])

    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected for simulation %s", simulation_id)
    except Exception:
        logger.exception("WebSocket error for simulation %s", simulation_id)
        try:
            await websocket.close(code=1011)
        except Exception:
            pass
    finally:
        try:
            await pubsub.unsubscribe(channel)  # type: ignore[possibly-undefined]
        except Exception:
            pass
