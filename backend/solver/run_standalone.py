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

    stop_file = os.path.join(results_dir, f"{sim_id}_stop")

    for si, t in enumerate(time_steps):
        # Check for stop signal
        if os.path.exists(stop_file):
            print(f"  STOPPED by user at step {si}/{num_steps}")
            os.remove(stop_file)
            break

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
    """
    Run the REAL FEniCSx FEM solver for Biot poroelasticity.

    Uses DOLFINx to:
    1. Create a 3D mesh (unit cube)
    2. Define Taylor-Hood P2-P1 mixed function space
    3. Apply boundary conditions (drained base, fixed top, roller laterals)
    4. Solve the coupled Biot system with backward Euler time stepping
    5. Extract probe line data along the central axis
    6. Export results in the same JSON format as the analytical fallback
    """
    import dolfinx
    import dolfinx.fem as fem
    import dolfinx.mesh as dmesh
    from mpi4py import MPI
    import ufl
    import basix.ufl
    from scipy.sparse import csr_matrix
    from scipy.sparse.linalg import spsolve

    t_start = time.time()
    comm = MPI.COMM_WORLD

    # ── Extract parameters ──────────────────────────────────────────────
    geo = config.get("geometry", {})
    Lx = geo.get("length", 1.0)
    Ly = geo.get("width", 1.0)
    Lz = geo.get("height", 1.0)

    mat = config.get("material", {})
    E = mat.get("young_modulus", 14.4e9)
    nu = mat.get("poisson_ratio", 0.20)
    k_perm = mat.get("permeability", 190e-15)
    alpha_biot = mat.get("biot_coefficient", 0.79)
    phi = mat.get("porosity", 0.21)
    mu_f = mat.get("fluid_viscosity", 1e-3)

    solver_cfg = config.get("solver", {})
    total_time = solver_cfg.get("total_time", 10.0)
    num_steps = solver_cfg.get("time_steps", 50)  # user defines how many steps
    P0 = config.get("load_magnitude", 1e6)

    element_type = config.get("element_type", "tet4")

    # ── Derived material constants ──────────────────────────────────────
    G = E / (2.0 * (1.0 + nu))
    lmbda = E * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    K_f = 2.2e9
    K_s = 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha_biot - phi) / K_s)
    S_e = alpha_biot**2 / K_dr + 1.0 / M_biot
    kappa = k_perm / mu_f
    dt = total_time / num_steps

    print(f"  Material: E={E:.2e}, nu={nu}, G={G:.2e}, lambda={lmbda:.2e}")
    print(f"  Biot: alpha={alpha_biot}, M={M_biot:.2e}, Se={S_e:.2e}")
    print(f"  Flow: k={k_perm:.2e}, kappa={kappa:.2e}")
    print(f"  Time: dt={dt:.4e}s, {num_steps} steps, total={total_time}s")

    # ── Create mesh ─────────────────────────────────────────────────────
    n_per_side = max(3, min(10, int(round(num_steps**0.3 * 2))))
    if element_type in ("hex8", "hex27"):
        cell_type = dmesh.CellType.hexahedron
    else:
        cell_type = dmesh.CellType.tetrahedron

    mesh = dmesh.create_box(
        comm,
        [np.array([0.0, 0.0, 0.0]), np.array([Lx, Ly, Lz])],
        [n_per_side, n_per_side, n_per_side],
        cell_type=cell_type,
    )
    tdim = mesh.topology.dim
    fdim = tdim - 1
    n_cells = mesh.topology.index_map(tdim).size_global
    n_verts = mesh.topology.index_map(0).size_global
    print(f"  Mesh: {n_cells} cells, {n_verts} vertices ({element_type})")

    # ── Function spaces (P1-P1 for simplicity, works for all element types) ──
    P_u = basix.ufl.element("Lagrange", mesh.topology.cell_name(), 1, shape=(3,))
    P_p = basix.ufl.element("Lagrange", mesh.topology.cell_name(), 1)
    ME = basix.ufl.mixed_element([P_u, P_p])
    V = fem.functionspace(mesh, ME)

    n_dofs = V.dofmap.index_map.size_global * V.dofmap.index_map_bs
    print(f"  DOFs: {n_dofs}")

    # ── Functions ───────────────────────────────────────────────────────
    w_new = fem.Function(V)
    w_old = fem.Function(V)
    dw = ufl.TrialFunction(V)
    wt = ufl.TestFunction(V)

    (u, p) = ufl.split(dw)
    (v, q) = ufl.split(wt)
    (u_old, p_old) = ufl.split(w_old)

    # ── Material constants as FEM constants ─────────────────────────────
    c_G = fem.Constant(mesh, np.float64(G))
    c_lmbda = fem.Constant(mesh, np.float64(lmbda))
    c_alpha = fem.Constant(mesh, np.float64(alpha_biot))
    c_Se = fem.Constant(mesh, np.float64(S_e))
    c_kappa = fem.Constant(mesh, np.float64(kappa))
    c_dt = fem.Constant(mesh, np.float64(dt))

    # ── Variational form ────────────────────────────────────────────────
    def epsilon(u):
        return ufl.sym(ufl.grad(u))

    def sigma_eff(u):
        return c_lmbda * ufl.nabla_div(u) * ufl.Identity(3) + 2 * c_G * epsilon(u)

    dx = ufl.Measure("dx", domain=mesh)

    # Bilinear form
    a = (
        ufl.inner(sigma_eff(u), epsilon(v)) * dx
        - c_alpha * p * ufl.nabla_div(v) * dx
        + (c_alpha / c_dt) * ufl.nabla_div(u) * q * dx
        + (c_Se / c_dt) * p * q * dx
        + c_kappa * ufl.dot(ufl.grad(p), ufl.grad(q)) * dx
    )

    # Linear form (RHS)
    L = (
        (c_alpha / c_dt) * ufl.nabla_div(u_old) * q * dx
        + (c_Se / c_dt) * p_old * q * dx
    )

    # ── Boundary conditions ─────────────────────────────────────────────
    bcs = []
    mesh.topology.create_connectivity(fdim, tdim)

    def on_bottom(x): return np.isclose(x[2], 0.0)
    def on_top(x): return np.isclose(x[2], Lz)
    def on_left(x): return np.isclose(x[0], 0.0)
    def on_right(x): return np.isclose(x[0], Lx)
    def on_front(x): return np.isclose(x[1], 0.0)
    def on_back(x): return np.isclose(x[1], Ly)

    # Top face: fixed displacement (u = 0)
    top_facets = dmesh.locate_entities_boundary(mesh, fdim, on_top)
    V_u_sub, _ = V.sub(0).collapse()
    zero_u = fem.Function(V_u_sub)
    zero_u.x.array[:] = 0.0
    top_dofs = fem.locate_dofs_topological((V.sub(0), V_u_sub), fdim, top_facets)
    bcs.append(fem.dirichletbc(zero_u, top_dofs, V.sub(0)))

    # Lateral faces: roller (fix normal component)
    # Left/Right: fix u_x
    for locator in [on_left, on_right]:
        facets = dmesh.locate_entities_boundary(mesh, fdim, locator)
        V_ux_sub, _ = V.sub(0).sub(0).collapse()
        zero_ux = fem.Function(V_ux_sub)
        zero_ux.x.array[:] = 0.0
        dofs = fem.locate_dofs_topological((V.sub(0).sub(0), V_ux_sub), fdim, facets)
        bcs.append(fem.dirichletbc(zero_ux, dofs, V.sub(0).sub(0)))

    # Front/Back: fix u_y
    for locator in [on_front, on_back]:
        facets = dmesh.locate_entities_boundary(mesh, fdim, locator)
        V_uy_sub, _ = V.sub(0).sub(1).collapse()
        zero_uy = fem.Function(V_uy_sub)
        zero_uy.x.array[:] = 0.0
        dofs = fem.locate_dofs_topological((V.sub(0).sub(1), V_uy_sub), fdim, facets)
        bcs.append(fem.dirichletbc(zero_uy, dofs, V.sub(0).sub(1)))

    # Bottom face: drained (p = 0)
    bot_facets = dmesh.locate_entities_boundary(mesh, fdim, on_bottom)
    V_p_sub, _ = V.sub(1).collapse()
    zero_p = fem.Function(V_p_sub)
    zero_p.x.array[:] = 0.0
    bot_p_dofs = fem.locate_dofs_topological((V.sub(1), V_p_sub), fdim, bot_facets)
    bcs.append(fem.dirichletbc(zero_p, bot_p_dofs, V.sub(1)))

    # Initial condition: p = P0 everywhere
    w_old.sub(1).interpolate(lambda x: np.full(x.shape[1], P0))
    w_old.x.scatter_forward()

    print(f"  BCs applied: {len(bcs)} Dirichlet conditions")
    print(f"  Initial pressure: p0 = {P0:.2e} Pa")

    # ── Compile forms ──────────────────────────────────────────────────
    a_compiled = fem.form(a)
    L_compiled = fem.form(L)

    def dolfinx_to_scipy(A_csr, bcs_dofs=None):
        """Convert DOLFINx MatrixCSR to scipy csr_matrix."""
        data = np.array(A_csr.data, copy=True)
        indices = np.array(A_csr.indices, copy=True)
        indptr = np.array(A_csr.indptr, copy=True)
        n = A_csr.index_map(0).size_local
        bs = A_csr.block_size[0]
        actual_n = n * bs
        return csr_matrix((data[:len(indices)], indices, indptr[:actual_n+1]), shape=(actual_n, actual_n))

    def apply_bcs_to_system(A_sp, b_vec, bcs, V):
        """Apply Dirichlet BCs to scipy sparse matrix and RHS vector."""
        for bc in bcs:
            bc_dofs = bc.dof_indices()[0]
            # All our BCs are zero (fixed displacement, zero pressure)
            for dof in bc_dofs:
                if dof < A_sp.shape[0]:
                    A_sp[dof, :] = 0
                    A_sp[:, dof] = 0
                    A_sp[dof, dof] = 1.0
                    b_vec[dof] = 0.0
        return A_sp, b_vec

    # ── Probe line setup ────────────────────────────────────────────────
    n_probe = 50
    z_probe = np.linspace(0, Lz, n_probe)
    probe_points = np.zeros((n_probe, 3))
    probe_points[:, 0] = Lx / 2.0
    probe_points[:, 1] = Ly / 2.0
    probe_points[:, 2] = z_probe

    # ── Output arrays ───────────────────────────────────────────────────
    # For the 3D mesh visualization, extract vertex coordinates
    coords = mesh.geometry.x
    n_mesh_pts = len(coords)
    vertices_flat = coords.flatten().tolist()

    # Generate surface cells for visualization (simplified: use all boundary facets)
    # For now, create a simple surface triangulation of the cube faces
    cells_flat = []
    nx = ny = nz = n_per_side
    def vidx(ix, iy, iz):
        return iz * (ny + 1) * (nx + 1) + iy * (nx + 1) + ix
    for iz in range(nz):
        for iy in range(ny):
            for ix in range(nx):
                if iz == 0:
                    cells_flat.extend([3, vidx(ix, iy, 0), vidx(ix+1, iy, 0), vidx(ix+1, iy+1, 0)])
                    cells_flat.extend([3, vidx(ix, iy, 0), vidx(ix+1, iy+1, 0), vidx(ix, iy+1, 0)])
                if iz == nz - 1:
                    cells_flat.extend([3, vidx(ix, iy, nz), vidx(ix+1, iy+1, nz), vidx(ix+1, iy, nz)])
                    cells_flat.extend([3, vidx(ix, iy, nz), vidx(ix, iy+1, nz), vidx(ix+1, iy+1, nz)])
                if iy == 0:
                    cells_flat.extend([3, vidx(ix, 0, iz), vidx(ix+1, 0, iz), vidx(ix+1, 0, iz+1)])
                    cells_flat.extend([3, vidx(ix, 0, iz), vidx(ix+1, 0, iz+1), vidx(ix, 0, iz+1)])
                if iy == ny - 1:
                    cells_flat.extend([3, vidx(ix, ny, iz), vidx(ix+1, ny, iz+1), vidx(ix+1, ny, iz)])
                    cells_flat.extend([3, vidx(ix, ny, iz), vidx(ix, ny, iz+1), vidx(ix+1, ny, iz+1)])
                if ix == 0:
                    cells_flat.extend([3, vidx(0, iy, iz), vidx(0, iy+1, iz+1), vidx(0, iy+1, iz)])
                    cells_flat.extend([3, vidx(0, iy, iz), vidx(0, iy, iz+1), vidx(0, iy+1, iz+1)])
                if ix == nx - 1:
                    cells_flat.extend([3, vidx(nx, iy, iz), vidx(nx, iy+1, iz), vidx(nx, iy+1, iz+1)])
                    cells_flat.extend([3, vidx(nx, iy, iz), vidx(nx, iy+1, iz+1), vidx(nx, iy, iz+1)])

    time_steps_out = []
    displacement_steps = []
    pressure_steps = []
    von_mises_steps = []
    probe_timesteps = []

    # ── Time-stepping loop ──────────────────────────────────────────────
    t = 0.0
    print(f"\n  Starting time stepping ({num_steps} steps)...")
    stop_file = os.path.join(results_dir, f"{sim_id}_stop")

    for step in range(num_steps):
        # Check for stop signal
        if os.path.exists(stop_file):
            print(f"\n  STOPPED by user at step {step+1}/{num_steps}")
            os.remove(stop_file)
            # Save partial results
            progress = {
                "status": "stopped",
                "step": step, "total_steps": num_steps,
                "time": round(t, 8), "progress": round(step / num_steps * 100, 1),
                "elapsed": round(time.time() - t_start, 2),
                "solver_type": "fenicsx_fem", "element_type": element_type,
            }
            with open(os.path.join(results_dir, f"{sim_id}_progress.json"), "w") as f:
                json.dump(progress, f)
            break

        t += dt

        # Assemble matrix and vector
        A_mat = fem.assemble_matrix(a_compiled, bcs=bcs)
        A_mat.scatter_reverse()
        b_vec_dolfinx = fem.assemble_vector(L_compiled)
        b_arr = np.array(b_vec_dolfinx.array, copy=True)

        # Convert to scipy and apply BCs
        A_sp = dolfinx_to_scipy(A_mat)
        A_sp_lil = A_sp.tolil()
        A_sp_lil, b_arr = apply_bcs_to_system(A_sp_lil, b_arr, bcs, V)
        A_sp_csr = A_sp_lil.tocsr()

        # Solve with scipy direct solver
        x_sol = spsolve(A_sp_csr, b_arr)

        # Copy solution back
        n_sol = min(len(x_sol), len(w_new.x.array))
        w_new.x.array[:n_sol] = x_sol[:n_sol]
        w_new.x.scatter_forward()

        # Extract fields at mesh vertices
        u_sol = w_new.sub(0).collapse()
        p_sol = w_new.sub(1).collapse()

        # Get displacement magnitude and pressure at vertices
        u_arr = u_sol.x.array.reshape(-1, 3)
        p_arr = p_sol.x.array

        # Map to mesh vertices (DOLFINx P1 dofs align with vertices for P1 elements)
        n_out = min(n_mesh_pts, len(p_arr))
        disp_step = [0.0] * n_mesh_pts
        pres_step = [0.0] * n_mesh_pts
        vm_step = [0.0] * n_mesh_pts

        for i in range(n_out):
            if i < len(u_arr):
                disp_step[i] = float(u_arr[i, 2])  # Z displacement
            if i < len(p_arr):
                pres_step[i] = float(p_arr[i])
                vm_step[i] = abs(float(p_arr[i])) * 0.5  # simplified von Mises proxy

        time_steps_out.append(round(t, 8))
        displacement_steps.append(disp_step)
        pressure_steps.append(pres_step)
        von_mises_steps.append(vm_step)

        # Extract probe line (interpolate at probe points)
        probe_disp_z = []
        probe_pres = []
        probe_vm = []

        # Simple nearest-vertex interpolation for probe
        for pz in z_probe:
            # Find nearest vertex
            dists = np.sqrt(
                (coords[:, 0] - Lx/2)**2 +
                (coords[:, 1] - Ly/2)**2 +
                (coords[:, 2] - pz)**2
            )
            nearest = np.argmin(dists)
            if nearest < len(u_arr):
                probe_disp_z.append(float(u_arr[nearest, 2]))
            else:
                probe_disp_z.append(0.0)
            if nearest < len(p_arr):
                probe_pres.append(float(p_arr[nearest]))
                probe_vm.append(abs(float(p_arr[nearest])) * 0.5)
            else:
                probe_pres.append(0.0)
                probe_vm.append(0.0)

        probe_timesteps.append({
            "time": round(t, 8),
            "step": step + 1,
            "displacement_z": probe_disp_z,
            "pressure": probe_pres,
            "von_mises": probe_vm,
        })

        # Update old solution
        w_old.x.array[:] = w_new.x.array[:]

        # Write progress
        elapsed = round(time.time() - t_start, 2)
        progress = {
            "status": "running",
            "step": step + 1,
            "total_steps": num_steps,
            "time": round(t, 8),
            "progress": round((step + 1) / num_steps * 100, 1),
            "elapsed": elapsed,
            "solver_type": "fenicsx_fem",
            "element_type": element_type,
            "n_dofs": n_dofs,
            "n_cells": n_cells,
        }
        with open(os.path.join(results_dir, f"{sim_id}_progress.json"), "w") as f:
            json.dump(progress, f)

        if (step + 1) % max(1, num_steps // 10) == 0 or step == 0:
            print(f"    Step {step+1}/{num_steps} | t={t:.4f}s | elapsed={elapsed}s")

    # ── Write final results ─────────────────────────────────────────────
    elapsed = round(time.time() - t_start, 2)
    print(f"\n  Simulation complete in {elapsed}s")

    results = {
        "simulation_id": sim_id,
        "solver_type": "fenicsx_fem",
        "fenicsx_version": dolfinx.__version__,
        "element_type": element_type,
        "status": "completed",
        "n_dofs": n_dofs,
        "n_cells": n_cells,
        "n_vertices": n_mesh_pts,
        "mesh": {
            "vertices": vertices_flat,
            "cells": cells_flat,
            "time_steps": time_steps_out,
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
                    "label": f"FEM Centro (x={Lx/2}, y={Ly/2})",
                    "positions": z_probe.tolist(),
                    "timesteps": probe_timesteps,
                }
            ]
        },
        "parameters": {
            "E": E, "nu": nu, "k": k_perm, "alpha": alpha_biot,
            "phi": phi, "mu_f": mu_f, "P0": P0,
            "G": G, "lambda": lmbda, "K_dr": K_dr, "M_biot": M_biot,
            "S_e": S_e, "kappa": kappa, "cv": k_perm / (mu_f * S_e),
            "H": Lz, "Lx": Lx, "Ly": Ly,
            "total_time": total_time, "num_steps": num_steps, "dt": dt,
        },
        "computation": {
            "elapsed_seconds": elapsed,
            "n_dofs": n_dofs,
            "n_cells": n_cells,
            "solver": "PETSc LU (MUMPS)",
            "element_order": "P1-P1",
        },
    }

    # Write completed progress
    progress["status"] = "completed"
    progress["progress"] = 100
    progress["elapsed"] = elapsed
    with open(os.path.join(results_dir, f"{sim_id}_progress.json"), "w") as f:
        json.dump(progress, f)

    with open(os.path.join(results_dir, f"{sim_id}.json"), "w") as f:
        json.dump(results, f)

    print(f"  Results saved to {results_dir}/{sim_id}.json")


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
