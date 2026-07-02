"""Solver endpoint dispatching to Celery worker (FEniCSx) with Redis progress.

Flow:
  1. POST /solver/run → dispatches Celery task to worker container (has DOLFINx)
  2. Worker runs BiotSolver, writes progress/results to Redis
  3. GET /solver/status/{id} → reads progress from Redis
  4. GET /solver/results/{id} → reads results from Redis
  5. If Celery dispatch fails → falls back to inline analytical Terzaghi
"""

from __future__ import annotations

import json
import logging
import math
import os
import time as _time
from typing import Any, cast

import redis
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, Field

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
    element_type: str = "tet4"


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


def _run_analytical_fallback(sim_id: str, config: SolverConfig) -> None:
    """Terzaghi analytical solution — runs in backend process."""
    t_start = _time.time()

    mat_dict = config.material
    geo = config.geometry
    sol = config.solver

    Lx = geo.get("length", 1.0)
    Ly = geo.get("width", 1.0)
    Lz = geo.get("height", 1.0)
    total_time = sol.get("total_time", 10.0)
    num_steps = sol.get("time_steps", 100)
    dt = total_time / max(num_steps, 1)
    P0 = config.load_magnitude

    E = mat_dict.get("young_modulus", 14.4e9)
    nu = mat_dict.get("poisson_ratio", 0.2)
    k = mat_dict.get("permeability", 190e-15)
    alpha = mat_dict.get("biot_coefficient", 0.79)
    phi = mat_dict.get("porosity", 0.21)
    mu_f = mat_dict.get("fluid_viscosity", 1e-3)

    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    K_f, K_s = 2.2e9, 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
    S_e = (alpha ** 2) / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)
    mv = 1.0 / (K_dr + (4.0 * G) / 3.0)
    H = Lz

    n_side = 5
    vertices = []
    for iz in range(n_side + 1):
        for iy in range(n_side + 1):
            for ix in range(n_side + 1):
                vertices.extend([ix / n_side * Lx, iy / n_side * Ly, iz / n_side * Lz])
    n_pts = (n_side + 1) ** 3

    n_fourier = 20
    Ms = [((2 * n + 1) * math.pi) / 2.0 for n in range(n_fourier)]

    time_steps_arr = [round(i * dt, 8) for i in range(num_steps + 1)]
    disp_steps, pres_steps, vm_steps = [], [], []

    for si in range(num_steps + 1):
        if _stop_requested(sim_id):
            _clear_stop(sim_id)
            elapsed = round(_time.time() - t_start, 2)
            _write_progress(sim_id, {
                "status": "stopped", "step": si, "total_steps": num_steps,
                "progress": round((si / num_steps) * 100, 1),
                "elapsed": elapsed,
                "solver_type": "analytical_terzaghi", "element_type": config.element_type,
            })
            _write_results(sim_id, {
                "simulation_id": sim_id, "solver_type": "analytical_terzaghi",
                "element_type": config.element_type, "status": "stopped",
                "elapsed_seconds": elapsed, "steps_completed": si,
            })
            return

        t = time_steps_arr[si]
        T_dim = cv * t / (H * H) if H > 0 else 0

        U = 1.0
        for M in Ms:
            U -= (2.0 / (M * M)) * math.exp(-M * M * T_dim)

        d_arr, p_arr, v_arr = [], [], []
        for pi in range(n_pts):
            z = vertices[pi * 3 + 2]
            z_norm = z / H if H > 0 else 0

            p_val = 0.0
            dpdz = 0.0
            for M in Ms:
                exp_t = math.exp(-M * M * T_dim)
                p_val += (2.0 / M) * math.sin(M * z_norm) * exp_t
                dpdz += (2.0 / H) * math.cos(M * z_norm) * exp_t
            p_val *= P0
            dpdz *= P0

            u_z = mv * P0 * H * (1.0 - z_norm) * U
            vm_val = abs(dpdz) * 0.5 + (G * mv * P0) * U * (1 - z_norm) * (1 - 0.5 * (1 - z_norm))

            d_arr.append(round(u_z, 10))
            p_arr.append(round(p_val, 4))
            v_arr.append(round(vm_val, 4))

        disp_steps.append(d_arr)
        pres_steps.append(p_arr)
        vm_steps.append(v_arr)

        _write_progress(sim_id, {
            "status": "running", "step": si, "total_steps": num_steps,
            "time": t, "progress": round((si / num_steps) * 100, 1),
            "elapsed": round(_time.time() - t_start, 2),
            "solver_type": "analytical_terzaghi", "element_type": config.element_type,
        })

    elapsed = round(_time.time() - t_start, 2)
    results = {
        "simulation_id": sim_id, "solver_type": "analytical_terzaghi",
        "element_type": config.element_type, "status": "completed",
        "elapsed_seconds": elapsed,
        "mesh": {
            "vertices": vertices, "cells": [],
            "time_steps": time_steps_arr,
            "fields": {"displacement": disp_steps, "pressure": pres_steps, "von_mises": vm_steps},
        },
        "parameters": {
            "E": E, "nu": nu, "k": k, "alpha": alpha, "phi": phi, "mu_f": mu_f,
            "P0": P0, "cv": cv, "H": H, "Lx": Lx, "Ly": Ly,
            "total_time": total_time, "num_steps": num_steps,
        },
    }
    _write_progress(sim_id, {"status": "completed", "progress": 100,
                             "solver_type": "analytical_terzaghi",
                             "element_type": config.element_type})
    _write_results(sim_id, results)


# ── Endpoints ───────────────────────────────────────────────────────────────

@router.post(
    "/run",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def run_solver(config: SolverConfig, background_tasks: BackgroundTasks):
    """Start a solver run.

    Dispatches to Celery worker (FEniCSx) if available.
    Falls back to inline analytical Terzaghi if Celery fails.
    """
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

    except Exception:
        logger.warning(
            "Celery dispatch failed for %s, falling back to analytical",
            sim_id, exc_info=True,
        )
        background_tasks.add_task(_run_analytical_fallback, sim_id, config)
        return {"simulation_id": sim_id, "status": "running", "solver_type": "analytical_terzaghi"}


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
