"""Direct solver endpoint for the frontend FEniCSx Solver page.

Accepts configuration from the frontend and runs the BiotSolver (or
analytical fallback) synchronously, returning progress updates and
final results.  This bridges the gap between the frontend's
``/api/v1/solver/run`` calls and the backend's hexagonal architecture.
"""

from __future__ import annotations

import asyncio
import logging
import time as _time
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends
from pydantic import BaseModel, Field

from src.shared.rbac import get_current_user, require_any_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/solver", tags=["solver"])

# ── In-memory progress/results store (per-process) ───────────────────────────

_solver_state: dict[str, dict[str, Any]] = {}


# ── Request / Response schemas ───────────────────────────────────────────────

class SolverConfig(BaseModel):
    geometry: dict = Field(default_factory=lambda: {"length": 1.0, "width": 1.0, "height": 1.0})
    material: dict = Field(default_factory=dict)
    solver: dict = Field(default_factory=lambda: {"total_time": 10.0, "time_steps": 100})
    load_magnitude: float = 1e6
    element_type: str = "tet4"


# ── Background solver task ───────────────────────────────────────────────────

class _MaterialParams:
    """Simple container for material properties (no FEniCSx dependency)."""
    def __init__(self, E=14.4e9, nu=0.2, k=190e-15, alpha=0.79, phi=0.21, mu_f=1e-3):
        self.E, self.nu, self.k = E, nu, k
        self.alpha, self.phi, self.mu_f = alpha, phi, mu_f


def _run_solver(sim_id: str, config: SolverConfig) -> None:
    """Run the solver in the background, updating _solver_state with progress."""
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

    material = _MaterialParams(
        E=mat_dict.get("young_modulus", 14.4e9),
        nu=mat_dict.get("poisson_ratio", 0.2),
        k=mat_dict.get("permeability", 190e-15),
        alpha=mat_dict.get("biot_coefficient", 0.79),
        phi=mat_dict.get("porosity", 0.21),
        mu_f=mat_dict.get("fluid_viscosity", 1e-3),
    )

    params = {
        "material": material,
        "geometry": {"lx": Lx, "ly": Ly, "lz": Lz},
        "time": {"T": total_time, "num_steps": num_steps, "dt": dt},
        "loading": {"P0": P0},
    }

    try:
        # Try FEniCSx first
        from solver.material import PoroelasticMaterial
        from solver.biot_solver import BiotSolver

        n_per_side = {"tet4": 5, "tet10": 4, "hex8": 5, "hex27": 4}.get(config.element_type, 5)
        fenicsx_material = PoroelasticMaterial(
            E=material.E, nu=material.nu, k=material.k,
            alpha=material.alpha, phi=material.phi, mu_f=material.mu_f,
        )
        biot_params = {
            **params,
            "material": fenicsx_material,
            "mesh": {"element_type": config.element_type, "n_elements": n_per_side},
        }

        logger.info("Starting FEniCSx BiotSolver for %s", sim_id)
        biot = BiotSolver(biot_params)
        biot.create_mesh()
        biot.setup_function_spaces()
        biot.apply_boundary_conditions()
        biot.assemble_system()

        def on_step(step, t, u_array, p_array, info):
            elapsed = _time.time() - t_start
            _solver_state[sim_id]["progress"] = {
                "status": "running",
                "step": step,
                "total_steps": num_steps,
                "time": t,
                "progress": round((step / num_steps) * 100, 1),
                "elapsed": round(elapsed, 2),
                "solver_type": "fenicsx_biot",
                "element_type": config.element_type,
            }

        results = biot.solve(callback=on_step)
        vertices = biot.domain.geometry.x.flatten().tolist() if biot.domain else []
        n_pts = len(vertices) // 3
        time_steps_arr = [round(i * dt, 8) for i in range(num_steps + 1)]

        displacement_steps, pressure_steps, von_mises_steps = [], [], []
        for res in results:
            u = res.get("displacement", [0.0] * n_pts)
            p = res.get("pressure", [0.0] * n_pts)
            vm = res.get("von_mises", [0.0] * n_pts)
            displacement_steps.append(list(u) if hasattr(u, '__iter__') else [u] * n_pts)
            pressure_steps.append(list(p) if hasattr(p, '__iter__') else [p] * n_pts)
            von_mises_steps.append(list(vm) if hasattr(vm, '__iter__') else [vm] * n_pts)

        elapsed = round(_time.time() - t_start, 2)
        _solver_state[sim_id]["results"] = {
            "simulation_id": sim_id, "solver_type": "fenicsx_biot",
            "element_type": config.element_type, "status": "completed",
            "elapsed_seconds": elapsed,
            "mesh": {"vertices": vertices, "cells": [], "time_steps": time_steps_arr,
                     "fields": {"displacement": displacement_steps, "pressure": pressure_steps, "von_mises": von_mises_steps}},
            "parameters": {"E": material.E, "nu": material.nu, "k": material.k, "alpha": material.alpha,
                           "phi": material.phi, "mu_f": material.mu_f, "P0": P0, "H": Lz, "Lx": Lx, "Ly": Ly,
                           "total_time": total_time, "num_steps": num_steps},
        }
        _solver_state[sim_id]["progress"]["status"] = "completed"
        _solver_state[sim_id]["progress"]["progress"] = 100
        logger.info("FEniCSx solver completed for %s in %.1fs", sim_id, elapsed)

    except (ImportError, ModuleNotFoundError):
        logger.warning("FEniCSx not available, using analytical Terzaghi fallback for %s", sim_id)
        _run_analytical_fallback(sim_id, config, params, t_start)
    except Exception as exc:
        logger.exception("Solver failed for %s: %s", sim_id, exc)
        _solver_state[sim_id]["progress"] = {"status": "error", "message": str(exc)}


def _run_analytical_fallback(sim_id: str, config: SolverConfig, params: dict, t_start: float) -> None:
    """Terzaghi analytical solution as fallback."""
    import math

    mat = params["material"]
    geo = params["geometry"]
    Lz = geo["lz"]
    Lx = geo["lx"]
    Ly = geo["ly"]
    total_time = params["time"]["T"]
    num_steps = params["time"]["num_steps"]
    P0 = params["loading"]["P0"]

    E, nu, k, alpha, phi, mu_f = mat.E, mat.nu, mat.k, mat.alpha, mat.phi, mat.mu_f
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    K_f, K_s = 2.2e9, 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
    S_e = (alpha ** 2) / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)
    mv = 1.0 / (K_dr + (4.0 * G) / 3.0)
    H = Lz
    dt = total_time / max(num_steps, 1)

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

        elapsed = round(_time.time() - t_start, 2)
        _solver_state[sim_id]["progress"] = {
            "status": "running",
            "step": si,
            "total_steps": num_steps,
            "time": t,
            "progress": round((si / num_steps) * 100, 1),
            "elapsed": elapsed,
            "solver_type": "analytical_terzaghi",
            "element_type": config.element_type,
        }

    elapsed = round(_time.time() - t_start, 2)
    _solver_state[sim_id]["results"] = {
        "simulation_id": sim_id,
        "solver_type": "analytical_terzaghi",
        "element_type": config.element_type,
        "status": "completed",
        "elapsed_seconds": elapsed,
        "mesh": {
            "vertices": vertices,
            "cells": [],
            "time_steps": time_steps_arr,
            "fields": {
                "displacement": disp_steps,
                "pressure": pres_steps,
                "von_mises": vm_steps,
            },
        },
        "parameters": {
            "E": E, "nu": nu, "k": k, "alpha": alpha, "phi": phi, "mu_f": mu_f,
            "P0": P0, "cv": cv, "H": H, "Lx": Lx, "Ly": Ly,
            "total_time": total_time, "num_steps": num_steps,
        },
    }
    _solver_state[sim_id]["progress"]["status"] = "completed"
    _solver_state[sim_id]["progress"]["progress"] = 100


# ── Endpoints ────────────────────────────────────────────────────────────────

@router.post(
    "/run",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def run_solver(config: SolverConfig, background_tasks: BackgroundTasks):
    """Start a solver run. Returns immediately with a simulation_id."""
    sim_id = f"fem-{int(_time.time() * 1000)}"
    _solver_state[sim_id] = {
        "progress": {
            "status": "starting",
            "step": 0,
            "total_steps": config.solver.get("time_steps", 100),
            "progress": 0,
            "solver_type": "unknown",
            "element_type": config.element_type,
        },
        "results": None,
    }
    background_tasks.add_task(_run_solver, sim_id, config)
    return {"simulation_id": sim_id, "status": "running"}


@router.get("/status/{sim_id}")
async def solver_status(sim_id: str, current_user: User = Depends(get_current_user)):
    """Poll solver progress."""
    state = _solver_state.get(sim_id)
    if not state:
        return {"simulation_id": sim_id, "status": "not_found"}

    progress = state.get("progress", {})
    response = {"simulation_id": sim_id, **progress}

    # Include results inline when completed
    if progress.get("status") == "completed" and state.get("results"):
        response["_results"] = state["results"]

    return response


@router.get("/results/{sim_id}")
async def solver_results(sim_id: str, current_user: User = Depends(get_current_user)):
    """Get full solver results."""
    state = _solver_state.get(sim_id)
    if not state or not state.get("results"):
        return {"simulation_id": sim_id, "status": "not_found", "error": "Results not ready"}
    return state["results"]


@router.post(
    "/stop",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def stop_solver(sim_id: str = ""):
    """Request solver stop (best-effort)."""
    return {"simulation_id": sim_id, "status": "stop_requested"}
