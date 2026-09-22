"""CRUD and execution endpoints for poroelastic simulations."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from pydantic import ValidationError

from src.api.schemas.simulation import (
    SimulationCancelResponse,
    SimulationCreate,
    SimulationResults,
    SimulationRunResponse,
    SimulationStatus,
    TimeStepResult,
)
from src.shared.rbac import get_current_user, require_any_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/simulations", tags=["simulations"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

_ENTITY_TO_API_STATUS = {
    "PENDING": SimulationStatus.QUEUED,
    "MESHING": SimulationStatus.RUNNING,
    "RUNNING": SimulationStatus.RUNNING,
    "COMPLETED": SimulationStatus.COMPLETED,
    "FAILED": SimulationStatus.FAILED,
    "CANCELLED": SimulationStatus.CANCELLED,
}


def _entity_status_to_api(entity_status) -> SimulationStatus:
    """Map a domain SimulationStatus to the API schema enum."""
    value = entity_status.value if hasattr(entity_status, "value") else str(entity_status)
    return _ENTITY_TO_API_STATUS.get(value, SimulationStatus.QUEUED)


def _format_validation_error(exc: ValidationError) -> str:
    """Render a pydantic ValidationError as one actionable sentence."""
    parts = []
    for error in exc.errors():
        location = ".".join(str(item) for item in error.get("loc", ()) if item != "__init__")
        message = error.get("msg", "invalid value")
        parts.append(f"{location}: {message}" if location else message)
    return "; ".join(parts) or str(exc)


class _SimulationCRUD:
    """Lightweight CRUD adapter wrapping the PostgresSimulationRepository."""

    def __init__(self):
        from src.shared.database import create_session_factory
        from src.simulation.adapters.postgres_repository import PostgresSimulationRepository
        self._session_factory = create_session_factory()
        self._repo = PostgresSimulationRepository(self._session_factory)

    @staticmethod
    def _results_storage():
        import os

        from minio import Minio

        from src.simulation.adapters.results_storage import MinIOResultsStorage

        client = Minio(
            endpoint=os.getenv("MINIO_ENDPOINT", "localhost:9000"),
            access_key=os.getenv("MINIO_ACCESS_KEY", "minioadmin"),
            secret_key=os.getenv("MINIO_SECRET_KEY", "minioadmin"),
            secure=False,
        )
        return MinIOResultsStorage(client=client)

    async def create(self, payload):
        from src.simulation.domain.entities import (
            BCField,
            BCType,
            BoundaryCondition,
            Material,
            ReservoirGeometry,
            Simulation,
            SimulationConfig,
        )
        mat_data = payload.material.model_dump()
        mesh_data = payload.mesh.model_dump()
        time_data = payload.time.model_dump()

        material = Material(
            name=mat_data.get("name", "custom"),
            E=mat_data["youngs_modulus"],
            nu=mat_data["poisson_ratio"],
            k_perm=mat_data["permeability"],
            porosity=mat_data["porosity"],
            biot_coefficient=mat_data["biot_coefficient"],
            # The public API does not expose Biot modulus yet; retain the
            # domain default instead of substituting unrelated request data.
            biot_modulus=12e9,
        )
        geometry = ReservoirGeometry(
            length=mesh_data["dimensions"][0],
            width=mesh_data["dimensions"][1],
            height=mesh_data["dimensions"][2],
        )
        boundary_conditions = [
            BoundaryCondition(
                bc_type=BCType(condition.bc_type.upper()),
                field=BCField(condition.field.upper()),
                region=condition.face,
                value=condition.value,
            )
            for condition in payload.boundary_conditions
        ]
        config = SimulationConfig(
            geometry=geometry,
            material=material,
            boundary_conditions=boundary_conditions,
            dt=time_data["time_step"],
            t_end=time_data["total_time"],
            mesh_divisions=tuple(mesh_data["divisions"]),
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
        from src.simulation.adapters.postgres_repository import SimulationModel
        async with self._session_factory() as session:
            async with session.begin():
                row = await session.get(SimulationModel, simulation_id)
                if row is None:
                    return False
                await session.delete(row)
        return True

    async def run(self, simulation_id):
        sim = await self._repo.get(simulation_id)
        if sim is None:
            return None

        from src.simulation.adapters.celery_tasks import celery_app
        try:
            async_result = celery_app.send_task(
                "simulation.run",
                args=[str(simulation_id)],
                queue="celery",
            )
        except Exception:
            logger.exception("Celery dispatch failed for simulation %s", simulation_id)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Could not enqueue the simulation: the Celery/Redis broker is "
                    "unavailable. Check the broker and retry."
                ),
            ) from None
        return {
            "id": simulation_id,
            "status": SimulationStatus.QUEUED,
            "task_id": async_result.id,
        }

    async def cancel(self, simulation_id):
        sim = await self._repo.get(simulation_id)
        if sim is None:
            return None
        sim.mark_cancelled()
        await self._repo.save(sim)
        return {
            "id": simulation_id,
            "status": SimulationStatus.CANCELLED,
            "message": "Cancellation recorded.",
        }

    async def get_results(self, simulation_id):
        sim = await self._repo.get(simulation_id)
        if sim is None:
            return None
        storage = self._results_storage()
        metadata = await storage.get_results(simulation_id)
        steps = [
            {
                "step": m.get("index", i),
                "time": m.get("time", 0.0),
                # Field summaries the results storage records per step.
                "fields": m.get("fields", []),
                "convergence_iterations": m.get("iterations"),
            }
            for i, m in enumerate(metadata)
        ]
        return {
            "simulation_id": simulation_id,
            "status": _entity_status_to_api(sim.status),
            "total_steps": sim.total_steps or len(steps),
            "completed_steps": len(steps),
            "steps": steps,
        }

    async def get_step_result(self, simulation_id, step):
        import numpy as np

        storage = self._results_storage()
        try:
            data = await storage.get_step(simulation_id, step)
        except KeyError:
            return None

        metadata = data.get("metadata", {})
        fields = []
        for name in ("displacement", "pressure"):
            values = data.get(name)
            if values is None:
                continue
            arr = np.asarray(values, dtype=np.float64).ravel()
            if arr.size == 0:
                continue
            fields.append({
                "field_name": name,
                "min_value": float(arr.min()),
                "max_value": float(arr.max()),
                "mean_value": float(arr.mean()),
            })
        return {
            "step": metadata.get("index", step),
            "time": metadata.get("time", 0.0),
            "fields": fields,
            "convergence_iterations": metadata.get("iterations"),
        }


async def _get_simulation_service():  # noqa: ANN202
    """Return the simulation CRUD adapter."""
    try:
        return _SimulationCRUD()
    except Exception:
        logger.exception("Failed to create simulation service")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Simulation service is not available",
        ) from None


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

def _sim_to_dict(sim) -> dict:
    """Convert a Simulation entity to a JSON-safe dict."""
    return {
        "id": str(sim.id),
        "name": sim.name,
        # The published contract (``SimulationStatus`` in the API schemas) is
        # lowercase: draft | queued | running | completed | failed | cancelled.
        # Serialising the DOMAIN enum here leaked "PENDING"/"COMPLETED" through
        # the CRUD routes, so the same field had two spellings depending on the
        # endpoint. ``_entity_status_to_api`` is the single mapping.
        "status": _entity_status_to_api(sim.status).value,
        "progress": sim.progress,
        "current_step": sim.current_step,
        "total_steps": sim.total_steps,
        "created_at": sim.created_at.isoformat() if sim.created_at else None,
        "updated_at": sim.updated_at.isoformat() if sim.updated_at else None,
        # Why a FAILED/CANCELLED run stopped; None for healthy runs.
        "error_message": getattr(sim, "error_message", None),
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
    """Persist a new simulation configuration.

    The request schema already rejects the configurations the solvers cannot
    run. Any remaining domain-level rule (``SimulationConfig`` validators) is
    reported as 422 with the rule that failed -- never as a 500.
    """
    try:
        sim = await service.create(payload)
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid simulation configuration: {_format_validation_error(exc)}",
        ) from None
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid simulation configuration: {exc}",
        ) from None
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
    try:
        results = await service.get_results(simulation_id)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Failed to read results for simulation %s", simulation_id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Results storage is unavailable (MinIO/Postgres). "
                "Check the storage services and retry."
            ),
        ) from None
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
    try:
        result = await service.get_step_result(simulation_id, step)
    except HTTPException:
        raise
    except Exception:
        logger.exception(
            "Failed to read step %d results for simulation %s", step, simulation_id
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Results storage is unavailable (MinIO/Postgres). "
                "Check the storage services and retry."
            ),
        ) from None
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
        if redis is None:
            raise RuntimeError("Redis client not initialised")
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
