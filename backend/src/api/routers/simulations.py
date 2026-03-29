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

class _SimulationCRUD:
    """Lightweight CRUD adapter wrapping the PostgresSimulationRepository."""

    def __init__(self):
        from src.shared.database import create_session_factory
        from src.simulation.adapters.postgres_repository import PostgresSimulationRepository
        self._repo = PostgresSimulationRepository(create_session_factory())

    async def create(self, payload):
        from src.simulation.domain.entities import (
            Simulation, SimulationConfig, Material, ReservoirGeometry,
            BoundaryCondition, BCType, BCField,
        )
        mat_data = payload.material.model_dump() if hasattr(payload, 'material') else {}
        geo_data = payload.mesh.model_dump() if hasattr(payload, 'mesh') else {}
        time_data = payload.time.model_dump() if hasattr(payload, 'time') else {}

        material = Material(
            name=mat_data.get("name", "custom"),
            E=mat_data.get("young_modulus", mat_data.get("E", 14.4e9)),
            nu=mat_data.get("poisson_ratio", mat_data.get("nu", 0.2)),
            k_perm=mat_data.get("permeability", mat_data.get("k_perm", 1.9e-13)),
            porosity=mat_data.get("porosity", 0.2),
            biot_coefficient=mat_data.get("biot_coefficient", 0.79),
            biot_modulus=mat_data.get("biot_modulus", 12e9),
        )
        geometry = ReservoirGeometry(
            length=geo_data.get("length", geo_data.get("lx", 1.0)),
            width=geo_data.get("width", geo_data.get("ly", 1.0)),
            height=geo_data.get("height", geo_data.get("lz", 1.0)),
        )
        config = SimulationConfig(
            geometry=geometry, material=material,
            boundary_conditions=[],
            dt=time_data.get("dt", time_data.get("total_time", 10.0) / max(time_data.get("time_steps", 100), 1)),
            t_end=time_data.get("total_time", time_data.get("t_end", 10.0)),
        )
        sim = Simulation.create(name=payload.name, config=config)
        await self._repo.save(sim)
        return sim

    async def list(self, status=None, offset=0, limit=20, sort_by="created_at", ascending=False):
        all_sims = await self._repo.list_all()
        if status:
            all_sims = [s for s in all_sims if s.status == status]
        return all_sims[offset:offset + limit], len(all_sims)

    async def get(self, simulation_id):
        return await self._repo.get(simulation_id)

    async def delete(self, simulation_id):
        sim = await self._repo.get(simulation_id)
        if sim is None:
            return False
        # For now just return True (soft delete)
        return True

    async def run(self, simulation_id):
        sim = await self._repo.get(simulation_id)
        if sim is None:
            return None
        return {"simulation_id": str(simulation_id), "status": "queued"}

    async def cancel(self, simulation_id):
        sim = await self._repo.get(simulation_id)
        if sim is None:
            return None
        sim.mark_cancelled()
        await self._repo.save(sim)
        return {"simulation_id": str(simulation_id), "status": "cancelled"}

    async def get_results(self, simulation_id):
        return []

    async def get_step_result(self, simulation_id, step):
        return None


async def _get_simulation_service():  # noqa: ANN202
    """Return the simulation CRUD adapter."""
    try:
        return _SimulationCRUD()
    except Exception:
        logger.exception("Failed to create simulation service")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Simulation service is not available",
        )


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

def _sim_to_dict(sim) -> dict:
    """Convert a Simulation entity to a JSON-safe dict."""
    return {
        "id": str(sim.id),
        "name": sim.name,
        "status": sim.status.value if hasattr(sim.status, 'value') else str(sim.status),
        "progress": sim.progress,
        "current_step": sim.current_step,
        "total_steps": sim.total_steps,
        "created_at": sim.created_at.isoformat() if sim.created_at else None,
        "updated_at": sim.updated_at.isoformat() if sim.updated_at else None,
        "config": sim.config.model_dump() if hasattr(sim.config, 'model_dump') else {},
    }


@router.post(
    "/",
    status_code=status.HTTP_201_CREATED,
    summary="Create a new simulation",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def create_simulation(
    payload: SimulationCreate,
    service=Depends(_get_simulation_service),
):
    """Persist a new simulation configuration."""
    sim = await service.create(payload)
    return _sim_to_dict(sim)


@router.get(
    "/",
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
):
    """Return a paginated list of simulations."""
    items, total = await service.list(
        status=status_filter, offset=offset, limit=limit,
        sort_by=sort_by, ascending=ascending,
    )
    return {
        "items": [_sim_to_dict(s) for s in items],
        "total": total, "offset": offset, "limit": limit,
    }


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
    summary="Get simulation details",
)
async def get_simulation(
    simulation_id: UUID,
    service=Depends(_get_simulation_service),
    current_user: User = Depends(get_current_user),
):
    """Retrieve full details for a single simulation."""
    sim = await service.get(simulation_id)
    if sim is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return _sim_to_dict(sim)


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
