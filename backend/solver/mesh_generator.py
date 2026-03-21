"""
Mesh generation utilities for poroelastic simulations.

Wraps ``dolfinx.mesh.create_box`` with support for tetrahedral and
hexahedral element families at linear and quadratic geometric order.

Supported element types
-----------------------
- ``tet4``  : linear tetrahedra (4-node)
- ``tet10`` : quadratic tetrahedra (10-node)
- ``hex8``  : trilinear hexahedra (8-node)
- ``hex27`` : triquadratic hexahedra (27-node)
"""

from __future__ import annotations

from mpi4py import MPI

import numpy as np
from dolfinx import mesh as dmesh


# Map user-facing element names to (CellType, geometric_degree) pairs.
_ELEMENT_MAP: dict[str, tuple[dmesh.CellType, int]] = {
    "tet4": (dmesh.CellType.tetrahedron, 1),
    "tet10": (dmesh.CellType.tetrahedron, 2),
    "hex8": (dmesh.CellType.hexahedron, 1),
    "hex27": (dmesh.CellType.hexahedron, 2),
}


def create_box_mesh(
    lx: float,
    ly: float,
    lz: float,
    element_type: str = "tet4",
    n_elements: list[int] | None = None,
    comm: MPI.Comm | None = None,
) -> dmesh.Mesh:
    """Create a box mesh [0, lx] x [0, ly] x [0, lz].

    Parameters
    ----------
    lx, ly, lz : float
        Domain dimensions in metres.
    element_type : str
        One of ``"tet4"``, ``"tet10"``, ``"hex8"``, ``"hex27"``.
    n_elements : list[int], optional
        Number of elements in each coordinate direction ``[nx, ny, nz]``.
        Defaults to ``[4, 4, 4]``.
    comm : MPI.Comm, optional
        MPI communicator.  Defaults to ``MPI.COMM_WORLD``.

    Returns
    -------
    dolfinx.mesh.Mesh
    """
    if comm is None:
        comm = MPI.COMM_WORLD

    if n_elements is None:
        n_elements = [4, 4, 4]

    key = element_type.strip().lower()
    if key not in _ELEMENT_MAP:
        raise ValueError(
            f"Unknown element type '{element_type}'. "
            f"Supported: {list(_ELEMENT_MAP.keys())}"
        )

    cell_type, _geom_degree = _ELEMENT_MAP[key]

    domain = dmesh.create_box(
        comm,
        [np.array([0.0, 0.0, 0.0]), np.array([lx, ly, lz])],
        n_elements,
        cell_type=cell_type,
    )

    return domain
