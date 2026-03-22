"""
HDF5 Manager for Biot poroelasticity simulation results.

Handles serialisation of FEM results (mesh, displacement, pressure, von Mises)
into a well-structured HDF5 file with chunked, compressed datasets.

HDF5 Layout
------------
/mesh/vertices       float64  (n_vertices, 3)
/mesh/cells          int64    (n_cells, nodes_per_cell)
/mesh/cell_types     int8     (n_cells,)
/fields/displacement float64  (n_timesteps, n_nodes, 3)
/fields/pressure     float64  (n_timesteps, n_nodes)
/fields/von_mises    float64  (n_timesteps, n_nodes)
/time                float64  (n_timesteps,)
/metadata            (attrs)  simulation_id, solver_type, material_params, ...
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import h5py
import numpy as np

logger = logging.getLogger(__name__)

# Default compression settings
_COMPRESSION = "gzip"
_COMPRESSION_LEVEL = 4


class HDF5Manager:
    """Read/write FEM simulation results in HDF5 format.

    Parameters
    ----------
    filepath : str | Path
        Path to the HDF5 file.
    """

    def __init__(self, filepath: str | Path) -> None:
        self.filepath = Path(filepath)

    # ------------------------------------------------------------------
    # Writing
    # ------------------------------------------------------------------

    def create(
        self,
        *,
        n_vertices: int,
        n_cells: int,
        nodes_per_cell: int,
        n_timesteps: int,
        n_nodes: int,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        """Create a new HDF5 file with pre-allocated datasets.

        All field datasets are created with chunked storage so that
        individual time steps can be appended without rewriting the
        whole file.
        """
        self.filepath.parent.mkdir(parents=True, exist_ok=True)

        with h5py.File(self.filepath, "w") as f:
            # -- Mesh groups ------------------------------------------------
            mesh_grp = f.create_group("mesh")
            mesh_grp.create_dataset(
                "vertices",
                shape=(n_vertices, 3),
                dtype=np.float64,
                compression=_COMPRESSION,
                compression_opts=_COMPRESSION_LEVEL,
            )
            mesh_grp.create_dataset(
                "cells",
                shape=(n_cells, nodes_per_cell),
                dtype=np.int64,
                compression=_COMPRESSION,
                compression_opts=_COMPRESSION_LEVEL,
            )
            mesh_grp.create_dataset(
                "cell_types",
                shape=(n_cells,),
                dtype=np.int8,
                compression=_COMPRESSION,
                compression_opts=_COMPRESSION_LEVEL,
            )

            # -- Field groups -----------------------------------------------
            fields_grp = f.create_group("fields")

            # Chunk along timestep axis so each step is one chunk slice
            disp_chunks = (1, min(n_nodes, 4096), 3)
            fields_grp.create_dataset(
                "displacement",
                shape=(n_timesteps, n_nodes, 3),
                dtype=np.float64,
                chunks=disp_chunks,
                compression=_COMPRESSION,
                compression_opts=_COMPRESSION_LEVEL,
            )

            scalar_chunks = (1, min(n_nodes, 8192))
            fields_grp.create_dataset(
                "pressure",
                shape=(n_timesteps, n_nodes),
                dtype=np.float64,
                chunks=scalar_chunks,
                compression=_COMPRESSION,
                compression_opts=_COMPRESSION_LEVEL,
            )
            fields_grp.create_dataset(
                "von_mises",
                shape=(n_timesteps, n_nodes),
                dtype=np.float64,
                chunks=scalar_chunks,
                compression=_COMPRESSION,
                compression_opts=_COMPRESSION_LEVEL,
            )

            # -- Time vector ------------------------------------------------
            f.create_dataset(
                "time",
                shape=(n_timesteps,),
                dtype=np.float64,
            )

            # -- Metadata ---------------------------------------------------
            meta_grp = f.create_group("metadata")
            if metadata:
                for key, value in metadata.items():
                    if isinstance(value, dict):
                        meta_grp.attrs[key] = str(value)
                    elif isinstance(value, (str, int, float, bool)):
                        meta_grp.attrs[key] = value
                    else:
                        meta_grp.attrs[key] = str(value)

        logger.info("Created HDF5 file: %s", self.filepath)

    # ------------------------------------------------------------------

    def write_mesh(
        self,
        vertices: np.ndarray,
        cells: np.ndarray,
        cell_types: np.ndarray | int,
    ) -> None:
        """Write mesh geometry and topology."""
        with h5py.File(self.filepath, "r+") as f:
            f["mesh/vertices"][:] = vertices
            f["mesh/cells"][:] = cells
            if isinstance(cell_types, (int, np.integer)):
                f["mesh/cell_types"][:] = cell_types
            else:
                f["mesh/cell_types"][:] = cell_types

    def write_timestep(
        self,
        step_index: int,
        time: float,
        displacement: np.ndarray,
        pressure: np.ndarray,
        von_mises: np.ndarray | None = None,
    ) -> None:
        """Write field data for a single time step.

        Parameters
        ----------
        step_index : int
            Zero-based index into the timestep dimension.
        time : float
            Physical time value for this step.
        displacement : ndarray, shape (n_nodes, 3)
            Displacement vector field.
        pressure : ndarray, shape (n_nodes,)
            Pore-pressure scalar field.
        von_mises : ndarray, shape (n_nodes,), optional
            Von Mises stress scalar field.
        """
        with h5py.File(self.filepath, "r+") as f:
            f["time"][step_index] = time
            f["fields/displacement"][step_index] = displacement
            f["fields/pressure"][step_index] = pressure
            if von_mises is not None:
                f["fields/von_mises"][step_index] = von_mises

    def write_all_timesteps(
        self,
        times: np.ndarray,
        displacements: np.ndarray,
        pressures: np.ndarray,
        von_mises: np.ndarray | None = None,
    ) -> None:
        """Bulk-write all time steps at once."""
        with h5py.File(self.filepath, "r+") as f:
            f["time"][:] = times
            f["fields/displacement"][:] = displacements
            f["fields/pressure"][:] = pressures
            if von_mises is not None:
                f["fields/von_mises"][:] = von_mises

    def update_metadata(self, attrs: dict[str, Any]) -> None:
        """Add or update metadata attributes."""
        with h5py.File(self.filepath, "r+") as f:
            meta = f.require_group("metadata")
            for key, value in attrs.items():
                if isinstance(value, dict):
                    meta.attrs[key] = str(value)
                elif isinstance(value, (str, int, float, bool)):
                    meta.attrs[key] = value
                else:
                    meta.attrs[key] = str(value)

    # ------------------------------------------------------------------
    # Reading
    # ------------------------------------------------------------------

    def read_mesh(self) -> dict[str, np.ndarray]:
        """Read mesh data from HDF5.

        Returns
        -------
        dict
            ``vertices`` (n_vertices, 3), ``cells`` (n_cells, npc),
            ``cell_types`` (n_cells,).
        """
        with h5py.File(self.filepath, "r") as f:
            return {
                "vertices": f["mesh/vertices"][:],
                "cells": f["mesh/cells"][:],
                "cell_types": f["mesh/cell_types"][:],
            }

    def read_fields(
        self,
        fields: list[str] | None = None,
        time_range: tuple[int, int] | None = None,
    ) -> dict[str, np.ndarray]:
        """Read field datasets with optional slicing.

        Parameters
        ----------
        fields : list[str], optional
            Which fields to read (``displacement``, ``pressure``,
            ``von_mises``).  Defaults to all.
        time_range : tuple[int, int], optional
            ``(start, stop)`` indices along the timestep axis.

        Returns
        -------
        dict
            Mapping of field name to ndarray.
        """
        if fields is None:
            fields = ["displacement", "pressure", "von_mises"]

        t_slice = slice(None) if time_range is None else slice(*time_range)

        result: dict[str, np.ndarray] = {}
        with h5py.File(self.filepath, "r") as f:
            result["time"] = f["time"][t_slice]
            for name in fields:
                key = f"fields/{name}"
                if key in f:
                    result[name] = f[key][t_slice]
        return result

    def read_metadata(self) -> dict[str, Any]:
        """Return all metadata attributes as a plain dict."""
        with h5py.File(self.filepath, "r") as f:
            if "metadata" in f:
                return dict(f["metadata"].attrs)
            return {}

    def get_shape_info(self) -> dict[str, Any]:
        """Return dataset shapes and dtype summary (for introspection)."""
        info: dict[str, Any] = {}
        with h5py.File(self.filepath, "r") as f:

            def _visitor(name: str, obj: Any) -> None:
                if isinstance(obj, h5py.Dataset):
                    info[name] = {
                        "shape": obj.shape,
                        "dtype": str(obj.dtype),
                        "chunks": obj.chunks,
                        "compression": obj.compression,
                    }

            f.visititems(_visitor)
        return info


# ------------------------------------------------------------------
# Convenience function for writing BiotSolver results
# ------------------------------------------------------------------

def write_solver_results(
    filepath: str | Path,
    solver: Any,
    simulation_id: str = "unknown",
) -> Path:
    """Serialise a completed :class:`BiotSolver` to HDF5.

    Parameters
    ----------
    filepath : str | Path
        Output HDF5 file path.
    solver : BiotSolver
        Solver instance whose ``results`` list is populated.
    simulation_id : str
        Unique run identifier stored in metadata.

    Returns
    -------
    Path
        The written file path.
    """
    from solver.results_exporter import _compute_von_mises

    domain = solver.domain
    coords = domain.geometry.x  # (n_vertices, 3)
    n_vertices = len(coords)

    # Connectivity
    topo = domain.topology
    tdim = topo.dim
    topo.create_connectivity(tdim, 0)
    n_cells = topo.index_map(tdim).size_local
    cell_conn = domain.geometry.dofmap
    nodes_per_cell = cell_conn.shape[1] if hasattr(cell_conn, "shape") else len(cell_conn[0])

    cells = np.array([cell_conn[i] for i in range(n_cells)], dtype=np.int64)

    # Cell type as VTK id
    cell_type_name = topo.cell_type.name
    vtk_type_map = {
        "tetrahedron": 10,
        "hexahedron": 12,
        "triangle": 5,
        "quadrilateral": 9,
    }
    vtk_id = vtk_type_map.get(cell_type_name, 0)
    cell_types = np.full(n_cells, vtk_id, dtype=np.int8)

    n_timesteps = len(solver.results)

    # Build per-step field arrays evaluated at mesh vertices
    from dolfinx import fem
    from dolfinx.geometry import bb_tree, compute_collisions_points, compute_colliding_cells

    bb = bb_tree(domain, tdim)
    pts = coords.copy()
    cand = compute_collisions_points(bb, pts)
    coll = compute_colliding_cells(domain, cand, pts)

    displacements = np.zeros((n_timesteps, n_vertices, 3), dtype=np.float64)
    pressures = np.zeros((n_timesteps, n_vertices), dtype=np.float64)
    von_mises_all = np.zeros((n_timesteps, n_vertices), dtype=np.float64)
    times = np.zeros(n_timesteps, dtype=np.float64)

    # Reconstruct functions from stored arrays for each step
    V_sub, _ = solver.W.sub(0).collapse()
    Q_sub, _ = solver.W.sub(1).collapse()

    for ti, rec in enumerate(solver.results):
        times[ti] = rec["time"]

        u_func = fem.Function(V_sub)
        u_func.x.array[:] = rec["u"]
        p_func = fem.Function(Q_sub)
        p_func.x.array[:] = rec["p"]

        for i in range(n_vertices):
            cs = coll.links(i)
            if len(cs) > 0:
                pt = pts[i].reshape(1, 3)
                u_val = u_func.eval(pt, [cs[0]])
                p_val = p_func.eval(pt, [cs[0]])
                displacements[ti, i] = u_val[0]
                pressures[ti, i] = p_val[0, 0]

        # Von Mises (cell-wise → broadcast to vertices as approximation)
        try:
            vm_cells = _compute_von_mises(u_func, domain, solver.mat)
            # Map cell values to vertices (average of surrounding cells)
            vertex_vm = np.zeros(n_vertices)
            vertex_count = np.zeros(n_vertices)
            for ci in range(n_cells):
                for vi in cells[ci]:
                    vertex_vm[vi] += vm_cells[ci]
                    vertex_count[vi] += 1
            vertex_count[vertex_count == 0] = 1
            von_mises_all[ti] = vertex_vm / vertex_count
        except Exception:
            pass

    # Metadata
    mat = solver.mat
    metadata = {
        "simulation_id": simulation_id,
        "solver_type": "biot_monolithic",
        "element_type": solver.mesh_cfg.get("element_type", "tet4"),
        "E": mat.E,
        "nu": mat.nu,
        "k": mat.k,
        "alpha": mat.alpha,
        "phi": mat.phi,
        "mu_f": mat.mu_f,
        "lx": solver.geom["lx"],
        "ly": solver.geom["ly"],
        "lz": solver.geom["lz"],
        "T": solver.time_cfg["T"],
        "num_steps": solver.time_cfg["num_steps"],
        "dt": solver.time_cfg["dt"],
        "P0": solver.loading["P0"],
    }

    mgr = HDF5Manager(filepath)
    mgr.create(
        n_vertices=n_vertices,
        n_cells=n_cells,
        nodes_per_cell=nodes_per_cell,
        n_timesteps=n_timesteps,
        n_nodes=n_vertices,
        metadata=metadata,
    )
    mgr.write_mesh(coords, cells, cell_types)
    mgr.write_all_timesteps(times, displacements, pressures, von_mises_all)

    logger.info("Solver results written to %s", filepath)
    return Path(filepath)
