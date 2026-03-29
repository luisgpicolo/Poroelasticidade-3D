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
from src.shared.rbac import get_current_user, require_any_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/simulations", tags=["simulations"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_simulation_service():  # noqa: ANN202
    """Return the simulation service instance with PostgreSQL repository."""
    try:
        from src.shared.database import create_session_factory
        from src.simulation.adapters.postgres_repository import PostgresSimulationRepository
        from src.simulation.application.services import SimulationService

        session_factory = create_session_factory()
        sim_repo = PostgresSimulationRepository(session_factory)

        # Minimal service with just the repository (solver/storage not needed for CRUD)
        return SimulationService(
            solver=None,
            mesh_repository=None,
            results_storage=None,
            simulation_repository=sim_repo,
        )
    except Exception:
        logger.exception("Failed to create simulation service")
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
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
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
    current_user: User = Depends(get_current_user),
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
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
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
    current_user: User = Depends(get_current_user),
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
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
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
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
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
    current_user: User = Depends(get_current_user),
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
    current_user: User = Depends(get_current_user),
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
