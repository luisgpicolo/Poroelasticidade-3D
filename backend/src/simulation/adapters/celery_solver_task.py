"""Celery task for running FEniCSx BiotSolver on the worker container.

This task runs INSIDE the worker container which has DOLFINx installed.
Progress and results are written to Redis for the backend API to poll.
"""

from __future__ import annotations

import json
import logging
import os
import time as _time

import numpy as np
import redis

from src.simulation.adapters.celery_tasks import celery_app

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")


def _redis_client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def _write_progress(sim_id: str, data: dict) -> None:
    r = _redis_client()
    r.set(f"solver:{sim_id}:progress", json.dumps(data, default=str), ex=3600)
    r.close()


def _write_results(sim_id: str, data: dict) -> None:
    r = _redis_client()
    r.set(f"solver:{sim_id}:results", json.dumps(data, default=str), ex=7200)
    r.close()


def _stop_requested(sim_id: str) -> bool:
    r = _redis_client()
    val = r.get(f"solver:{sim_id}:stop")
    r.close()
    return val is not None


def _clear_stop(sim_id: str) -> None:
    r = _redis_client()
    r.delete(f"solver:{sim_id}:stop")
    r.close()


class _StopRequested(Exception):
    """Raised from the solve callback when a stop flag is found in Redis."""


@celery_app.task(
    name="solver.run_fenicsx",
    bind=True,
    max_retries=0,
    acks_late=True,
)
def run_fenicsx_task(self, payload: dict) -> dict:
    """Run BiotSolver with FEniCSx inside the worker container.

    Args:
        payload: Dict with keys: sim_id, geometry, material, solver,
                 load_magnitude, element_type.

    Returns:
        Dict with simulation_id and status.
    """
    sim_id = payload["sim_id"]
    t_start = _time.time()

    geo = payload.get("geometry", {})
    mat_dict = payload.get("material", {})
    sol = payload.get("solver", {})
    P0 = payload.get("load_magnitude", 1e6)
    element_type = payload.get("element_type", "tet4")

    Lx = geo.get("length", 1.0)
    Ly = geo.get("width", 1.0)
    Lz = geo.get("height", 1.0)
    total_time = sol.get("total_time", 10.0)
    num_steps = sol.get("time_steps", 100)
    dt = total_time / max(num_steps, 1)

    E = mat_dict.get("young_modulus", 14.4e9)
    nu = mat_dict.get("poisson_ratio", 0.2)
    k = mat_dict.get("permeability", 190e-15)
    alpha = mat_dict.get("biot_coefficient", 0.79)
    phi = mat_dict.get("porosity", 0.21)
    mu_f = mat_dict.get("fluid_viscosity", 1e-3)

    _write_progress(sim_id, {
        "status": "running", "step": 0, "total_steps": num_steps,
        "progress": 0, "solver_type": "fenicsx_biot",
        "element_type": element_type,
    })

    last_step = {"step": 0, "time": 0.0}

    try:
        from solver.biot_solver import BiotSolver
        from solver.material import PoroelasticMaterial

        fenicsx_material = PoroelasticMaterial(
            E=E, nu=nu, k=k, alpha=alpha, phi=phi, mu_f=mu_f,
        )

        n_per_side = {"tet4": 5, "tet10": 4, "hex8": 5, "hex27": 4}.get(element_type, 5)

        biot_params = {
            "material": fenicsx_material,
            "geometry": {"lx": Lx, "ly": Ly, "lz": Lz},
            "mesh": {"element_type": element_type, "n_elements": [n_per_side, n_per_side, n_per_side]},
            "time": {"T": total_time, "num_steps": num_steps, "dt": dt},
            "loading": {"P0": P0},
        }

        logger.info("Starting FEniCSx BiotSolver for %s (element=%s)", sim_id, element_type)

        biot = BiotSolver(biot_params)
        biot.create_mesh()
        biot.setup_function_spaces()
        biot.apply_boundary_conditions()
        biot.assemble_system()

        def on_step(step, t, u_array, p_array, info):
            elapsed = _time.time() - t_start
            last_step["step"] = step
            last_step["time"] = t
            _write_progress(sim_id, {
                "status": "running",
                "step": step,
                "total_steps": num_steps,
                "time": t,
                "progress": round((step / num_steps) * 100, 1),
                "elapsed": round(elapsed, 2),
                "solver_type": "fenicsx_biot",
                "element_type": element_type,
            })
            if _stop_requested(sim_id):
                raise _StopRequested()

        results = biot.solve(callback=on_step)

        # ---- Post-process results into the frontend mesh payload ------ #
        from dolfinx import fem

        from solver.results_exporter import (
            build_von_mises_expression,
            extract_surface_cells,
            geometry_node_to_dof_map,
        )

        domain = biot.domain
        if domain is None or biot.W is None:
            raise RuntimeError(
                "BiotSolver mesh/function space not initialised after run"
            )
        W_mixed = biot.W
        coords = domain.geometry.x
        n_pts = coords.shape[0]
        vertices = coords.flatten().tolist()

        # Real mesh connectivity: exterior surface facets in the flat
        # VTK-style format [n, i0, i1, ..., n, j0, ...] the viewer expects.
        cells = extract_surface_cells(domain)

        time_steps_arr = [round(i * dt, 8) for i in range(num_steps + 1)]

        # -- Reusable FEM objects (built once, updated per step) -------- #
        # P2 displacement holder matching the per-step arrays in `results`
        V_sub, _ = W_mixed.sub(0).collapse()
        u_p2 = fem.Function(V_sub)

        # P1 vector space to bring displacement down to mesh vertices
        V1 = fem.functionspace(domain, ("Lagrange", 1, (3,)))
        u_p1 = fem.Function(V1)
        u_bs = V1.dofmap.index_map_bs
        node_to_udof = geometry_node_to_dof_map(domain, V1)

        # Map for the collapsed P1 pressure space (aligns dofs to vertices)
        Q_sub, _ = W_mixed.sub(1).collapse()
        node_to_pdof = geometry_node_to_dof_map(domain, Q_sub)

        # Real Von Mises stress: DG0 projection (as in results_exporter),
        # compiled once and re-interpolated per step.
        W_dg = fem.functionspace(domain, ("DG", 0))
        vm_expr = build_von_mises_expression(u_p2, biot.mat, W_dg)
        vm_func = fem.Function(W_dg)

        tdim = domain.topology.dim
        num_cells = domain.topology.index_map(tdim).size_local
        cell_nodes = np.asarray(domain.geometry.dofmap)[:num_cells]
        vm_cell_dofs = np.array(
            [W_dg.dofmap.cell_dofs(c)[0] for c in range(num_cells)],
            dtype=np.int64,
        )
        nodes_per_cell = cell_nodes.shape[1]
        node_cell_count = np.zeros(n_pts)
        np.add.at(node_cell_count, cell_nodes.ravel(), 1.0)
        node_cell_count = np.maximum(node_cell_count, 1.0)

        # Process results per step (round to reduce JSON size — all steps kept)
        def _compact(arr, decimals=6):
            """Round array values to N decimals for compact JSON."""
            a = np.asarray(arr, dtype=np.float64)
            return np.round(a, decimals).tolist()

        # Step 0 = initial (unloaded) state, so field arrays line up with
        # time_steps_arr (num_steps + 1 entries), like the analytical
        # fallback payload in src/api/routers/solver.py.
        zeros = np.zeros(n_pts)
        displacement_steps = [_compact(zeros)]
        pressure_steps = [_compact(zeros)]
        von_mises_steps = [_compact(zeros)]

        for res in results:
            # (c) Displacement: interpolate P2 -> P1 vertices so the array
            # is aligned with the mesh vertices (len == n_pts).
            u_p2.x.array[:] = np.asarray(res["u"], dtype=np.float64)
            u_p1.interpolate(u_p2)
            u_verts = u_p1.x.array.reshape(-1, u_bs)[node_to_udof]
            u_mag = np.linalg.norm(u_verts, axis=1)

            # Pressure: reorder collapsed P1 dofs to vertex order
            p_raw = np.asarray(res["p"], dtype=np.float64)
            p_verts = p_raw[node_to_pdof] if len(p_raw) == n_pts else p_raw

            # (b) Real Von Mises via DG0 projection, averaged to vertices
            vm_func.interpolate(vm_expr)
            vm_cells = vm_func.x.array[vm_cell_dofs]
            vm_verts = np.zeros(n_pts)
            np.add.at(
                vm_verts,
                cell_nodes.ravel(),
                np.repeat(vm_cells, nodes_per_cell),
            )
            vm_verts /= node_cell_count

            displacement_steps.append(_compact(u_mag))
            pressure_steps.append(_compact(p_verts))
            von_mises_steps.append(_compact(vm_verts))

        elapsed = round(_time.time() - t_start, 2)

        result_data = {
            "simulation_id": sim_id,
            "solver_type": "fenicsx_biot",
            "element_type": element_type,
            "status": "completed",
            "elapsed_seconds": elapsed,
            "mesh": {
                "vertices": vertices,
                "cells": cells,
                "time_steps": time_steps_arr,
                "fields": {
                    "displacement": displacement_steps,
                    "pressure": pressure_steps,
                    "von_mises": von_mises_steps,
                },
            },
            "parameters": {
                "E": E, "nu": nu, "k": k, "alpha": alpha,
                "phi": phi, "mu_f": mu_f, "P0": P0,
                "H": Lz, "Lx": Lx, "Ly": Ly,
                "total_time": total_time, "num_steps": num_steps,
            },
        }

        _write_progress(sim_id, {
            "status": "completed", "progress": 100,
            "step": num_steps, "total_steps": num_steps,
            "elapsed": elapsed,
            "solver_type": "fenicsx_biot", "element_type": element_type,
        })
        _write_results(sim_id, result_data)

        logger.info("FEniCSx solver completed for %s in %.1fs", sim_id, elapsed)
        return {"simulation_id": sim_id, "status": "completed", "solver_type": "fenicsx_biot"}

    except _StopRequested:
        _clear_stop(sim_id)
        elapsed = round(_time.time() - t_start, 2)
        logger.info(
            "FEniCSx solver stopped for %s at step %d/%d",
            sim_id, last_step["step"], num_steps,
        )
        _write_progress(sim_id, {
            "status": "stopped",
            "step": last_step["step"], "total_steps": num_steps,
            "time": last_step["time"],
            "progress": round((last_step["step"] / num_steps) * 100, 1),
            "elapsed": elapsed,
            "solver_type": "fenicsx_biot", "element_type": element_type,
        })
        _write_results(sim_id, {
            "simulation_id": sim_id,
            "solver_type": "fenicsx_biot",
            "element_type": element_type,
            "status": "stopped",
            "elapsed_seconds": elapsed,
            "steps_completed": last_step["step"],
        })
        return {"simulation_id": sim_id, "status": "stopped", "solver_type": "fenicsx_biot"}

    except Exception as exc:
        logger.exception("FEniCSx solver failed for %s: %s", sim_id, exc)
        _write_progress(sim_id, {
            "status": "error", "message": str(exc),
            "solver_type": "fenicsx_biot", "element_type": element_type,
        })
        raise
