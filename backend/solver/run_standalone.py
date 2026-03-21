#!/usr/bin/env python3
"""
Standalone solver runner — works with or without FEniCSx.

With FEniCSx: runs real FEM solver (BiotSolver)
Without FEniCSx: runs analytical Terzaghi solution (pure Python + numpy)

Both produce the same JSON output format so the frontend is agnostic.
"""
import argparse
import json
import os
import sys
import time
import math
from pathlib import Path

try:
    import numpy as np
except ImportError:
    print("ERROR: numpy is required. Install with: pip install numpy")
    sys.exit(1)


def run_analytical_fallback(config, sim_id, results_dir):
    """Pure Python Terzaghi analytical solution — only needs numpy."""

    t_start = time.time()

    # ── Extract parameters ──────────────────────────────────────────────
    geo = config.get("geometry", {})
    Lx = geo.get("length", 1.0)
    Ly = geo.get("width", 1.0)
    Lz = geo.get("height", 1.0)

    mat = config.get("material", {})
    E = mat.get("young_modulus", 14.4e9)
    nu = mat.get("poisson_ratio", 0.20)
    k = mat.get("permeability", 190e-15)
    alpha = mat.get("biot_coefficient", 0.79)
    phi = mat.get("porosity", 0.21)
    mu_f = mat.get("fluid_viscosity", 1e-3)

    solver_cfg = config.get("solver", {})
    total_time = solver_cfg.get("total_time", 10.0)
    num_steps = solver_cfg.get("time_steps", 100)
    P0 = config.get("load_magnitude", 1e6)

    element_type = config.get("element_type", "tet4")

    # ── Derived parameters ──────────────────────────────────────────────
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    K_f = 2.2e9
    K_s = 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
    S_e = alpha**2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)
    H = Lz

    # ── Grid resolution per element type ────────────────────────────────
    n_per_side = {"tet4": 5, "tet10": 4, "hex8": 5, "hex27": 4}.get(
        element_type, 5
    )
    nx, ny, nz = n_per_side, n_per_side, n_per_side

    # ── Generate vertices ───────────────────────────────────────────────
    vertices = []
    for iz in range(nz + 1):
        for iy in range(ny + 1):
            for ix in range(nx + 1):
                vertices.extend([ix / nx * Lx, iy / ny * Ly, iz / nz * Lz])

    num_points = (nx + 1) * (ny + 1) * (nz + 1)

    # ── Generate surface cells (triangles for visualisation) ────────────
    cells = []

    def idx(ix, iy, iz):
        return iz * (ny + 1) * (nx + 1) + iy * (nx + 1) + ix

    for iz in range(nz):
        for iy in range(ny):
            for ix in range(nx):
                # Bottom face (z = 0)
                if iz == 0:
                    cells.extend(
                        [3, idx(ix, iy, 0), idx(ix + 1, iy, 0), idx(ix + 1, iy + 1, 0)]
                    )
                    cells.extend(
                        [3, idx(ix, iy, 0), idx(ix + 1, iy + 1, 0), idx(ix, iy + 1, 0)]
                    )
                # Top face (z = Lz)
                if iz == nz - 1:
                    cells.extend(
                        [
                            3,
                            idx(ix, iy, nz),
                            idx(ix + 1, iy + 1, nz),
                            idx(ix + 1, iy, nz),
                        ]
                    )
                    cells.extend(
                        [
                            3,
                            idx(ix, iy, nz),
                            idx(ix, iy + 1, nz),
                            idx(ix + 1, iy + 1, nz),
                        ]
                    )
                # Front face (y = 0)
                if iy == 0:
                    cells.extend(
                        [3, idx(ix, 0, iz), idx(ix + 1, 0, iz), idx(ix + 1, 0, iz + 1)]
                    )
                    cells.extend(
                        [3, idx(ix, 0, iz), idx(ix + 1, 0, iz + 1), idx(ix, 0, iz + 1)]
                    )
                # Back face (y = Ly)
                if iy == ny - 1:
                    cells.extend(
                        [
                            3,
                            idx(ix, ny, iz),
                            idx(ix + 1, ny, iz + 1),
                            idx(ix + 1, ny, iz),
                        ]
                    )
                    cells.extend(
                        [
                            3,
                            idx(ix, ny, iz),
                            idx(ix, ny, iz + 1),
                            idx(ix + 1, ny, iz + 1),
                        ]
                    )
                # Left face (x = 0)
                if ix == 0:
                    cells.extend(
                        [
                            3,
                            idx(0, iy, iz),
                            idx(0, iy + 1, iz + 1),
                            idx(0, iy + 1, iz),
                        ]
                    )
                    cells.extend(
                        [
                            3,
                            idx(0, iy, iz),
                            idx(0, iy, iz + 1),
                            idx(0, iy + 1, iz + 1),
                        ]
                    )
                # Right face (x = Lx)
                if ix == nx - 1:
                    cells.extend(
                        [
                            3,
                            idx(nx, iy, iz),
                            idx(nx, iy + 1, iz),
                            idx(nx, iy + 1, iz + 1),
                        ]
                    )
                    cells.extend(
                        [
                            3,
                            idx(nx, iy, iz),
                            idx(nx, iy + 1, iz + 1),
                            idx(nx, iy, iz + 1),
                        ]
                    )

    # ── Time stepping ───────────────────────────────────────────────────
    dt = total_time / num_steps
    time_steps = [round(i * dt, 8) for i in range(num_steps + 1)]

    # ── Fourier series terms ────────────────────────────────────────────
    n_fourier = 20
    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]

    displacement_steps = []
    pressure_steps = []
    von_mises_steps = []

    # Probe data
    n_probe = 50
    z_probe = np.linspace(0, Lz, n_probe)
    probe_timesteps = []

    for si, t in enumerate(time_steps):
        T = cv * t / (H * H) if H > 0 else 0.0

        # Consolidation ratio
        U = 1.0 - sum(2.0 / (M**2) * math.exp(-M**2 * T) for M in Ms)

        # Per-vertex fields
        disp = []
        pres = []
        vm = []

        for pi in range(num_points):
            z = vertices[pi * 3 + 2]
            zNorm = z / H if H > 0 else 0.0

            # Pressure: p(z,t) = P0 * sum[(2/M) sin(M*z/H) exp(-M^2 T)]
            p_val = 0.0
            dpdz = 0.0
            for M in Ms:
                exp_term = math.exp(-M**2 * T)
                p_val += (2.0 / M) * math.sin(M * zNorm) * exp_term
                dpdz += (2.0 / H) * math.cos(M * zNorm) * exp_term
            p_val *= P0
            dpdz *= P0

            # Displacement: u_z max at z=0 (bottom), zero at z=H (top)
            max_settlement = mv * P0 * H
            u_z = max_settlement * (1.0 - zNorm) * U

            # Von Mises proxy
            vm_val = abs(dpdz) * 0.5 + 2e5 * U * (1.0 - zNorm) * (
                1.0 - 0.5 * (1.0 - zNorm)
            )

            disp.append(round(float(u_z), 10))
            pres.append(round(float(p_val), 4))
            vm.append(round(float(vm_val), 4))

        displacement_steps.append(disp)
        pressure_steps.append(pres)
        von_mises_steps.append(vm)

        # Probe line at centre of column
        probe_disp = []
        probe_pres = []
        probe_vm = []
        for z in z_probe:
            zN = z / H if H > 0 else 0.0
            p_val = (
                sum(
                    (2.0 / M) * math.sin(M * zN) * math.exp(-M**2 * T) for M in Ms
                )
                * P0
            )
            dpdz_p = (
                sum(
                    (2.0 / H) * math.cos(M * zN) * math.exp(-M**2 * T) for M in Ms
                )
                * P0
            )
            u_z = mv * P0 * H * (1.0 - zN) * U
            vm_val = abs(dpdz_p) * 0.5 + 2e5 * U * (1.0 - zN) * (
                1.0 - 0.5 * (1.0 - zN)
            )
            probe_disp.append(round(float(u_z), 10))
            probe_pres.append(round(float(p_val), 4))
            probe_vm.append(round(float(vm_val), 4))

        probe_timesteps.append(
            {
                "time": t,
                "step": si,
                "displacement_z": probe_disp,
                "pressure": probe_pres,
                "von_mises": probe_vm,
            }
        )

        # Write progress
        elapsed = round(time.time() - t_start, 2)
        progress = {
            "status": "running",
            "step": si,
            "total_steps": num_steps,
            "time": t,
            "progress": round(si / num_steps * 100, 1),
            "elapsed": elapsed,
            "solver_type": "analytical_terzaghi",
            "element_type": element_type,
        }
        with open(os.path.join(results_dir, f"{sim_id}_progress.json"), "w") as f:
            json.dump(progress, f)

    # ── Final results ───────────────────────────────────────────────────
    elapsed = round(time.time() - t_start, 2)

    results = {
        "simulation_id": sim_id,
        "solver_type": "analytical_terzaghi",
        "element_type": element_type,
        "status": "completed",
        "elapsed_seconds": elapsed,
        "mesh": {
            "vertices": vertices,
            "cells": cells,
            "time_steps": time_steps,
            "fields": {
                "displacement": displacement_steps,
                "pressure": pressure_steps,
                "von_mises": von_mises_steps,
            },
        },
        "probes": {
            "probe_lines": [
                {
                    "id": "center",
                    "label": f"Centro (x={Lx/2}, y={Ly/2})",
                    "positions": z_probe.tolist(),
                    "timesteps": probe_timesteps,
                }
            ]
        },
        "parameters": {
            "E": E,
            "nu": nu,
            "k": k,
            "alpha": alpha,
            "phi": phi,
            "mu_f": mu_f,
            "P0": P0,
            "cv": cv,
            "H": H,
            "total_time": total_time,
            "num_steps": num_steps,
        },
    }

    # Write completed progress
    progress["status"] = "completed"
    progress["step"] = num_steps
    progress["progress"] = 100
    progress["elapsed"] = elapsed
    with open(os.path.join(results_dir, f"{sim_id}_progress.json"), "w") as f:
        json.dump(progress, f)

    # Write results
    with open(os.path.join(results_dir, f"{sim_id}.json"), "w") as f:
        json.dump(results, f)

    print(f"Completed in {elapsed}s — results saved to {results_dir}/{sim_id}.json")


def run_fenicsx_solver(config, sim_id, results_dir):
    """Run the real FEniCSx BiotSolver (requires dolfinx)."""
    # This is a placeholder for the full FEniCSx integration.
    # When dolfinx is available, this function will:
    #   1. Create a PoroelasticMaterial from config
    #   2. Generate the mesh via mesh_generator
    #   3. Instantiate BiotSolver and run the time loop
    #   4. Export results in the same JSON format as the analytical fallback
    #
    # For now we raise so the caller falls through to the analytical solver.
    raise NotImplementedError("FEniCSx solver integration is in progress")


def main():
    parser = argparse.ArgumentParser(description="Run poroelastic simulation")
    parser.add_argument("--config", required=True, help="Config JSON file path")
    parser.add_argument("--id", required=True, help="Simulation ID")
    parser.add_argument("--output-dir", default="results", help="Output directory")
    args = parser.parse_args()

    # Read config
    config_path = args.config
    if not os.path.isabs(config_path):
        config_path = os.path.join(os.getcwd(), config_path)

    with open(config_path) as f:
        config = json.load(f)

    results_dir = args.output_dir
    if not os.path.isabs(results_dir):
        results_dir = os.path.join(os.getcwd(), results_dir)
    os.makedirs(results_dir, exist_ok=True)

    # Write initial progress so the frontend knows we have started
    initial_progress = {
        "status": "starting",
        "step": 0,
        "total_steps": config.get("solver", {}).get("time_steps", 100),
        "time": 0,
        "progress": 0,
        "elapsed": 0,
        "solver_type": "unknown",
        "element_type": config.get("element_type", "tet4"),
    }
    with open(os.path.join(results_dir, f"{args.id}_progress.json"), "w") as f:
        json.dump(initial_progress, f)

    # Try FEniCSx first, fall back to analytical
    try:
        import dolfinx  # noqa: F401

        print(f"FEniCSx {dolfinx.__version__} found — running real FEM solver")
        run_fenicsx_solver(config, args.id, results_dir)
    except (ImportError, NotImplementedError) as e:
        print(f"FEniCSx not available ({e}) — running analytical Terzaghi solution")
        run_analytical_fallback(config, args.id, results_dir)


if __name__ == "__main__":
    main()
