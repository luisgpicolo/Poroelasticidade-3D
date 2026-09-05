"""
Export FEniCSx solver results to frontend-compatible JSON.

The output JSON mirrors the format expected by the frontend mesh and
probe APIs so that simulation results can be served directly.
"""

from __future__ import annotations

import json
import os
import uuid
from typing import Any

import numpy as np
from dolfinx import fem
from dolfinx import mesh as dmesh


def _numpy_to_list(obj: Any) -> Any:
    """Recursively convert numpy types to native Python for JSON."""
    if isinstance(obj, np.ndarray):
        return obj.tolist()
    if isinstance(obj, (np.floating,)):
        return float(obj)
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, dict):
        return {k: _numpy_to_list(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_numpy_to_list(v) for v in obj]
    return obj


def build_von_mises_expression(
    u_func: fem.Function, mat, W_dg: fem.FunctionSpace
) -> fem.Expression:
    """Build a compiled DG0 Von Mises expression bound to ``u_func``.

    The returned :class:`fem.Expression` references ``u_func``
    symbolically, so it can be compiled once and re-interpolated after
    every update of ``u_func.x.array`` (useful for per-time-step
    post-processing).
    """
    import ufl

    lam = mat.lame_lambda
    mu = mat.lame_mu

    eps = ufl.sym(ufl.grad(u_func))
    sig = lam * ufl.tr(eps) * ufl.Identity(3) + 2.0 * mu * eps
    s = sig - (1.0 / 3.0) * ufl.tr(sig) * ufl.Identity(3)
    von_mises_expr = ufl.sqrt(3.0 / 2.0 * ufl.inner(s, s))

    return fem.Expression(von_mises_expr, W_dg.element.interpolation_points())


def _compute_von_mises(u_func: fem.Function, domain: dmesh.Mesh, mat) -> np.ndarray:
    """Compute Von Mises stress at mesh vertices (approximate, via interpolation).

    For a rough nodal approximation we evaluate the effective stress
    tensor at the displacement DOF coordinates and compute the scalar
    Von Mises value.  This is *not* a proper L2-projection but is
    sufficient for visualisation purposes.
    """
    # Build a DG0 Von-Mises field (cell-wise constant)
    W_dg = fem.functionspace(domain, ("DG", 0))

    vm_expr = build_von_mises_expression(u_func, mat, W_dg)
    vm_func = fem.Function(W_dg)
    vm_func.interpolate(vm_expr)

    return vm_func.x.array.copy()


def extract_surface_cells(domain: dmesh.Mesh) -> list[int]:
    """Extract the exterior boundary facets as a flat VTK-style list.

    Format: ``[n0, i0, i1, ..., n1, j0, j1, ...]`` where each facet is
    preceded by its node count (3 for triangles on tet meshes, 4 for
    quads on hex meshes) and the indices point into
    ``domain.geometry.x``.  This is the connectivity format consumed by
    the frontend 3-D viewer (``MeshPayload.cells``).
    """
    tdim = domain.topology.dim
    fdim = tdim - 1
    domain.topology.create_connectivity(fdim, tdim)
    exterior_facets = dmesh.exterior_facet_indices(domain.topology)

    # Map facets to geometry node indices (rows: facets, cols: nodes)
    facet_nodes = dmesh.entities_to_geometry(domain, fdim, exterior_facets)

    cells: list[int] = []
    for nodes in facet_nodes:
        cells.append(int(len(nodes)))
        cells.extend(int(n) for n in nodes)
    return cells


def geometry_node_to_dof_map(domain: dmesh.Mesh, space: fem.FunctionSpace) -> np.ndarray:
    """Map geometry-node indices to (block) dof indices of a P1 space.

    Works for scalar or blocked (vector) Lagrange P1 spaces, including
    collapsed sub-spaces of a mixed space.  Relies on the fact that for
    degree-1 Lagrange elements the cell-local dof ordering follows the
    reference-cell vertex ordering, which is also the ordering of the
    degree-1 geometry dofmap.

    Returns
    -------
    np.ndarray
        ``node_to_dof[i]`` is the block-dof index of ``space`` located at
        geometry node ``i`` (row ``i`` of ``domain.geometry.x``).  For a
        blocked space with block size ``bs``, the values of node ``i``
        live at ``x.array[node_to_dof[i]*bs : (node_to_dof[i]+1)*bs]``.
    """
    tdim = domain.topology.dim
    num_cells = domain.topology.index_map(tdim).size_local
    geom_dm = np.asarray(domain.geometry.dofmap)
    dofmap = space.dofmap

    n_nodes = domain.geometry.x.shape[0]
    node_to_dof = np.full(n_nodes, -1, dtype=np.int64)
    for c in range(num_cells):
        dofs = dofmap.cell_dofs(c)
        nodes = geom_dm[c]
        for local, node in enumerate(nodes):
            node_to_dof[node] = dofs[local]
    return node_to_dof


def export_to_json(
    solver,
    simulation_id: str | None = None,
    output_dir: str = "results",
    probe_x: float | None = None,
    probe_y: float | None = None,
) -> str:
    """Export solver results to a frontend-compatible JSON file.

    Parameters
    ----------
    solver : BiotSolver
        Solver instance after :meth:`solve` has completed.
    simulation_id : str, optional
        Unique identifier.  Auto-generated if not provided.
    output_dir : str
        Directory for the output file.
    probe_x, probe_y : float, optional
        Horizontal coordinates for probe line extraction.  Defaults to
        the centre of the domain.

    Returns
    -------
    str
        Path to the written JSON file.
    """
    if simulation_id is None:
        simulation_id = str(uuid.uuid4())[:8]

    os.makedirs(output_dir, exist_ok=True)

    domain = solver.domain
    geom = domain.geometry
    coords = geom.x  # (N_vertices, 3)

    # Connectivity (linear sub-cells for visualisation)
    topo = domain.topology
    tdim = topo.dim
    cell_type = topo.cell_type
    topo.create_connectivity(tdim, 0)
    num_cells = topo.index_map(tdim).size_local
    cell_conn = domain.geometry.dofmap

    cells_list = []
    for i in range(num_cells):
        cells_list.append(cell_conn[i].tolist())

    # ---- Per-step fields --------------------------------------------- #
    time_steps: list[dict] = []

    for rec in solver.results:
        step_data: dict[str, Any] = {
            "step": rec["step"],
            "time": rec["time"],
        }
        # Displacement is stored as a flat (n_dofs * 3) array from the
        # P2 space.  We need the values at geometry nodes (P1 vertices).
        # A simple approach: collapse sub-function and evaluate at vertex
        # coords.  But since we only stored the raw arrays, we re-use
        # the *last step* solution for full field export and store only
        # scalar summaries for intermediate steps.
        step_data["u_max"] = float(np.max(np.abs(rec["u"])))
        step_data["p_max"] = float(np.max(np.abs(rec["p"])))
        time_steps.append(step_data)

    # ---- Full field for the *last* step ------------------------------ #
    u_sub = solver.wh.sub(0).collapse()
    p_sub = solver.wh.sub(1).collapse()

    # Evaluate displacement at mesh vertices via point evaluation
    from dolfinx.geometry import bb_tree, compute_colliding_cells, compute_collisions_points

    bb = bb_tree(domain, tdim)
    pts = coords.copy()
    cand = compute_collisions_points(bb, pts)
    coll = compute_colliding_cells(domain, cand, pts)

    n_verts = len(coords)
    ux = np.zeros(n_verts)
    uy = np.zeros(n_verts)
    uz = np.zeros(n_verts)
    p_vals = np.zeros(n_verts)

    for i in range(n_verts):
        cells = coll.links(i)
        if len(cells) == 0:
            raise ValueError(f"Mesh vertex {i} could not be evaluated")
        if len(cells) > 0:
            pt = pts[i].reshape(1, 3)
            u_val = u_sub.eval(pt, [cells[0]])
            p_val = p_sub.eval(pt, [cells[0]])
            ux[i] = u_val[0, 0]
            uy[i] = u_val[0, 1]
            uz[i] = u_val[0, 2]
            p_vals[i] = p_val[0, 0]

    # Von Mises (cell-wise)
    vm = _compute_von_mises(u_sub, domain, solver.mat)

    # ---- Probe line -------------------------------------------------- #
    if probe_x is None:
        probe_x = solver.geom["lx"] / 2.0
    if probe_y is None:
        probe_y = solver.geom["ly"] / 2.0

    probe = solver.extract_probe_line(probe_x, probe_y)

    # ---- Assemble output dict ---------------------------------------- #
    output = {
        "simulation_id": simulation_id,
        "preset": solver.params.get("name", "custom"),
        "element_type": solver.mesh_cfg["element_type"],
        "geometry": solver.geom,
        "mesh": {
            "vertices": coords.tolist(),
            "cells": cells_list,
            "cell_type": cell_type.name,
            "n_vertices": n_verts,
            "n_cells": num_cells,
        },
        "time_steps": time_steps,
        "fields": {
            "displacement": {
                "ux": ux.tolist(),
                "uy": uy.tolist(),
                "uz": uz.tolist(),
            },
            "pressure": p_vals.tolist(),
            "von_mises": vm.tolist(),
        },
        "probe": probe,
    }

    output = _numpy_to_list(output)

    filepath = os.path.join(output_dir, f"{simulation_id}.json")
    with open(filepath, "w") as fh:
        json.dump(output, fh)

    return filepath
