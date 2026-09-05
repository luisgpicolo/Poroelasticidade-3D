"""Solver endpoint dispatching to Celery worker (FEniCSx) with Redis progress.

Flow:
  1. POST /solver/run → dispatches Celery task to worker container (has DOLFINx)
  2. Worker runs BiotSolver, writes progress/results to Redis
  3. GET /solver/status/{id} → reads progress from Redis
  4. GET /solver/results/{id} → reads results from Redis
  5. If Celery dispatch fails → return 503 without substitute results
"""

from __future__ import annotations

import json
import logging
import os
import time as _time
from typing import Any, cast

import redis
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, Field

from solver.consolidation import validate_fem_payload
from src.shared.rbac import get_current_user, require_any_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/solver", tags=["solver"])

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")

# In-memory fallback for analytical solver (same process)
_solver_state: dict[str, dict[str, Any]] = {}


# ── Schemas ─────────────────────────────────────────────────────────────────

class SolverConfig(BaseModel):
    geometry: dict = Field(default_factory=lambda: {"length": 1.0, "width": 1.0, "height": 1.0})
    material: dict = Field(default_factory=dict)
    solver: dict = Field(default_factory=lambda: {"total_time": 10.0, "time_steps": 100})
    load_magnitude: float = 1e6
    element_type: str = "tet10"
    structure: dict | None = None


# ── Redis helpers ───────────────────────────────────────────────────────────

def _redis_client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def _write_progress(sim_id: str, data: dict) -> None:
    try:
        r = _redis_client()
        r.set(f"solver:{sim_id}:progress", json.dumps(data, default=str), ex=3600)
        r.close()
    except Exception:
        pass


def _write_results(sim_id: str, data: dict) -> None:
    try:
        r = _redis_client()
        r.set(f"solver:{sim_id}:results", json.dumps(data, default=str), ex=7200)
        r.close()
    except Exception:
        pass


def _read_progress(sim_id: str) -> dict | None:
    try:
        r = _redis_client()
        val = cast("str | None", r.get(f"solver:{sim_id}:progress"))
        r.close()
        return json.loads(val) if val else None
    except Exception:
        return None


def _read_results(sim_id: str) -> dict | None:
    try:
        r = _redis_client()
        val = cast("str | None", r.get(f"solver:{sim_id}:results"))
        r.close()
        return json.loads(val) if val else None
    except Exception:
        return None


def _stop_requested(sim_id: str) -> bool:
    try:
        r = _redis_client()
        val = r.get(f"solver:{sim_id}:stop")
        r.close()
        return val is not None
    except Exception:
        return False


def _clear_stop(sim_id: str) -> None:
    try:
        r = _redis_client()
        r.delete(f"solver:{sim_id}:stop")
        r.close()
    except Exception:
        pass


# ── Analytical fallback (runs inline in backend) ───────────────────────────

class _MaterialParams:
    def __init__(self, E=14.4e9, nu=0.2, k=190e-15, alpha=0.79, phi=0.21, mu_f=1e-3):
        self.E, self.nu, self.k = E, nu, k
        self.alpha, self.phi, self.mu_f = alpha, phi, mu_f


# ── Endpoints ───────────────────────────────────────────────────────────────

@router.post(
    "/run",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def run_solver(config: SolverConfig, background_tasks: BackgroundTasks):
    """Start a solver run.

    Dispatches to Celery worker (FEniCSx) if available.
    Dispatch failure returns 503 without substituting the requested physics.
    """
    try:
        validate_fem_payload(config.model_dump())
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    sim_id = f"fem-{int(_time.time() * 1000)}"

    _write_progress(sim_id, {
        "status": "starting", "step": 0,
        "total_steps": config.solver.get("time_steps", 100),
        "progress": 0, "solver_type": "dispatching",
        "element_type": config.element_type,
    })

    # Try Celery dispatch to worker (has FEniCSx)
    try:
        from src.simulation.adapters.celery_tasks import celery_app

        task_payload = {
            "sim_id": sim_id,
            "geometry": config.geometry,
            "material": config.material,
            "solver": config.solver,
            "load_magnitude": config.load_magnitude,
            "element_type": config.element_type,
        }

        celery_app.send_task(
            "solver.run_fenicsx",
            args=[task_payload],
            queue="celery",
        )

        logger.info("Dispatched FEniCSx solver task to Celery worker for %s", sim_id)
        return {"simulation_id": sim_id, "status": "running", "solver_type": "fenicsx_biot"}

    except Exception as exc:
        logger.warning(
            "Celery dispatch failed for %s",
            sim_id, exc_info=True,
        )
        raise HTTPException(status_code=503, detail="FEM worker unavailable. No analytical result was substituted.") from exc


@router.get("/status/{sim_id}")
async def solver_status(sim_id: str, current_user: User = Depends(get_current_user)):
    """Poll solver progress from Redis. Results fetched separately via /results/{id}."""
    progress = _read_progress(sim_id)
    if not progress:
        return {"simulation_id": sim_id, "status": "not_found"}

    return {"simulation_id": sim_id, **progress}


@router.get("/results/{sim_id}")
async def solver_results(sim_id: str, current_user: User = Depends(get_current_user)):
    """Get full solver results from Redis."""
    results = _read_results(sim_id)
    if not results:
        return {"simulation_id": sim_id, "status": "not_found", "error": "Results not ready"}
    return results


@router.get("/list")
async def list_solver_runs(current_user: User = Depends(get_current_user)):
    """List all solver runs from Redis."""
    try:
        r = _redis_client()
        keys = cast("list[str]", r.keys("solver:fem-*:progress"))
        r.close()
        runs = []
        for key in keys:
            sim_id = key.replace("solver:", "").replace(":progress", "")
            progress = _read_progress(sim_id)
            if progress and progress.get("status") == "completed":
                runs.append({
                    "id": sim_id,
                    "name": f"FEniCSx {progress.get('element_type', 'tet4').upper()} — {progress.get('solver_type', 'fenicsx_biot')}",
                    "status": "completed",
                    "solver_type": progress.get("solver_type", "fenicsx_biot"),
                    "element_type": progress.get("element_type", "tet4"),
                    "total_steps": progress.get("total_steps", 0),
                    "elapsed_seconds": progress.get("elapsed", 0),
                    "created_at": "2026-03-30T00:00:00Z",
                })
        return runs
    except Exception:
        return []


@router.post(
    "/stop",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def stop_solver(sim_id: str = ""):
    """Request solver stop.

    Writes a ``solver:{sim_id}:stop`` flag to Redis; both the Celery FEniCSx
    task and the inline analytical fallback check it between timesteps and
    finish gracefully with status ``stopped``.
    """
    if not sim_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Informe o identificador da simulação (sim_id).",
        )
    try:
        r = _redis_client()
        r.set(f"solver:{sim_id}:stop", "1", ex=3600)
        r.close()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Redis indisponível; não foi possível registrar o pedido de parada.",
        ) from None
    return {"simulation_id": sim_id, "status": "stop_requested"}
