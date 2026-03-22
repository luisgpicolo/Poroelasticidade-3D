"""
PyVista Processor for mesh visualisation and export.

Provides post-processing utilities for FEM simulation results:

- Load meshes from HDF5 (via :class:`HDF5Manager`) or native VTK files
- Slice planes (XY, XZ, YZ at arbitrary offsets)
- Isosurface extraction at given field values
- Streamline computation for flux/velocity visualisation
- glTF export for web-based 3D rendering
- Screenshot / thumbnail generation
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import numpy as np
import pyvista as pv

logger = logging.getLogger(__name__)

# VTK cell-type id → PyVista CellType enum value
_VTK_CELL_MAP: dict[int, int] = {
    5: 5,    # VTK_TRIANGLE
    9: 9,    # VTK_QUAD
    10: 10,  # VTK_TETRA
    12: 12,  # VTK_HEXAHEDRON
    13: 13,  # VTK_WEDGE
    14: 14,  # VTK_PYRAMID
}


class PyVistaProcessor:
    """Mesh processing and export via PyVista.

    The processor works off-screen by default (no window required),
    making it suitable for server-side rendering.

    Parameters
    ----------
    mesh : pv.UnstructuredGrid, optional
        An already-created PyVista mesh.  If ``None`` you must call
        :meth:`load_from_hdf5` or :meth:`load_from_vtk` before any
        operations.
    """

    def __init__(self, mesh: pv.UnstructuredGrid | None = None) -> None:
        self.mesh: pv.UnstructuredGrid | None = mesh
        # Off-screen rendering
        pv.OFF_SCREEN = True

    # ------------------------------------------------------------------
    # Loaders
    # ------------------------------------------------------------------

    def load_from_hdf5(
        self,
        hdf5_path: str | Path,
        timestep: int = -1,
        fields: list[str] | None = None,
    ) -> pv.UnstructuredGrid:
        """Build a PyVista mesh from an HDF5 results file.

        Parameters
        ----------
        hdf5_path : str | Path
            Path to HDF5 file written by :class:`HDF5Manager`.
        timestep : int
            Which time step to load (``-1`` for the last).
        fields : list[str], optional
            Field names to attach as point data.  Defaults to all
            available (displacement, pressure, von_mises).

        Returns
        -------
        pv.UnstructuredGrid
        """
        from solver.hdf5_manager import HDF5Manager

        mgr = HDF5Manager(hdf5_path)
        mesh_data = mgr.read_mesh()

        vertices = mesh_data["vertices"]
        cells_array = mesh_data["cells"]
        cell_types_raw = mesh_data["cell_types"]

        n_cells = len(cells_array)
        nodes_per_cell = cells_array.shape[1]

        # Build VTK-style connectivity: [npts, p0, p1, ..., npts, p0, ...]
        vtk_cells = np.empty(n_cells * (1 + nodes_per_cell), dtype=np.int64)
        for i in range(n_cells):
            offset = i * (1 + nodes_per_cell)
            vtk_cells[offset] = nodes_per_cell
            vtk_cells[offset + 1: offset + 1 + nodes_per_cell] = cells_array[i]

        cell_types = np.array(
            [_VTK_CELL_MAP.get(int(ct), int(ct)) for ct in cell_types_raw],
            dtype=np.uint8,
        )

        grid = pv.UnstructuredGrid(vtk_cells, cell_types, vertices)

        # Attach field data
        if fields is None:
            fields = ["displacement", "pressure", "von_mises"]

        field_data = mgr.read_fields(fields=fields)
        n_steps = field_data.get("time", np.array([])).shape[0]
        ti = timestep if timestep >= 0 else max(n_steps - 1, 0)

        if "displacement" in field_data and field_data["displacement"].shape[0] > ti:
            disp = field_data["displacement"][ti]  # (n_nodes, 3)
            grid.point_data["displacement"] = disp
            grid.point_data["displacement_magnitude"] = np.linalg.norm(disp, axis=1)

        if "pressure" in field_data and field_data["pressure"].shape[0] > ti:
            grid.point_data["pressure"] = field_data["pressure"][ti]

        if "von_mises" in field_data and field_data["von_mises"].shape[0] > ti:
            grid.point_data["von_mises"] = field_data["von_mises"][ti]

        self.mesh = grid
        logger.info("Loaded mesh from HDF5 (timestep %d): %d points, %d cells", ti, grid.n_points, grid.n_cells)
        return grid

    def load_from_vtk(self, vtk_path: str | Path) -> pv.UnstructuredGrid:
        """Load a mesh from a VTK/VTU file."""
        grid = pv.read(str(vtk_path))
        if not isinstance(grid, pv.UnstructuredGrid):
            grid = grid.cast_to_unstructured_grid()
        self.mesh = grid
        logger.info("Loaded VTK mesh: %d points, %d cells", grid.n_points, grid.n_cells)
        return grid

    # ------------------------------------------------------------------
    # Slice planes
    # ------------------------------------------------------------------

    def slice_plane(
        self,
        normal: str = "z",
        origin: float | None = None,
    ) -> pv.PolyData:
        """Extract a slice plane through the mesh.

        Parameters
        ----------
        normal : str
            ``"x"``, ``"y"``, or ``"z"`` — the axis normal to the cut.
        origin : float, optional
            Offset along the normal axis.  Defaults to the mesh centre.

        Returns
        -------
        pv.PolyData
            The sliced surface with interpolated field data.
        """
        self._require_mesh()

        normal_map = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}
        n = normal_map.get(normal.lower())
        if n is None:
            raise ValueError(f"Normal must be 'x', 'y', or 'z', got '{normal}'")

        if origin is None:
            centre = self.mesh.center
            idx = {"x": 0, "y": 1, "z": 2}[normal.lower()]
            origin_pt = list(centre)
        else:
            centre = self.mesh.center
            origin_pt = list(centre)
            idx = {"x": 0, "y": 1, "z": 2}[normal.lower()]
            origin_pt[idx] = origin

        sliced = self.mesh.slice(normal=n, origin=origin_pt)
        return sliced

    def slice_xy(self, z: float | None = None) -> pv.PolyData:
        """Slice at constant z (XY plane)."""
        return self.slice_plane("z", z)

    def slice_xz(self, y: float | None = None) -> pv.PolyData:
        """Slice at constant y (XZ plane)."""
        return self.slice_plane("y", y)

    def slice_yz(self, x: float | None = None) -> pv.PolyData:
        """Slice at constant x (YZ plane)."""
        return self.slice_plane("x", x)

    # ------------------------------------------------------------------
    # Isosurfaces
    # ------------------------------------------------------------------

    def isosurface(
        self,
        field: str = "pressure",
        values: list[float] | None = None,
        n_contours: int = 5,
    ) -> pv.PolyData:
        """Extract isosurfaces for a scalar field.

        Parameters
        ----------
        field : str
            Point-data array name.
        values : list[float], optional
            Explicit iso-values.  If ``None``, ``n_contours``
            equally-spaced levels are generated.
        n_contours : int
            Number of auto-generated contour levels.

        Returns
        -------
        pv.PolyData
        """
        self._require_mesh()

        if field not in self.mesh.point_data:
            raise KeyError(f"Field '{field}' not found in mesh point data")

        if values is not None:
            iso = self.mesh.contour(isosurfaces=values, scalars=field)
        else:
            iso = self.mesh.contour(isosurfaces=n_contours, scalars=field)

        return iso

    # ------------------------------------------------------------------
    # Streamlines
    # ------------------------------------------------------------------

    def streamlines(
        self,
        vector_field: str = "displacement",
        n_points: int = 50,
        max_time: float = 100.0,
    ) -> pv.PolyData:
        """Compute streamlines for a vector field (e.g. flux).

        Parameters
        ----------
        vector_field : str
            Name of the 3-component point-data array.
        n_points : int
            Number of seed points.
        max_time : float
            Maximum integration time.

        Returns
        -------
        pv.PolyData
        """
        self._require_mesh()

        if vector_field not in self.mesh.point_data:
            raise KeyError(f"Vector field '{vector_field}' not in mesh")

        self.mesh.set_active_vectors(vector_field)

        streams = self.mesh.streamlines(
            vectors=vector_field,
            n_points=n_points,
            max_time=max_time,
            integration_direction="both",
        )
        return streams

    # ------------------------------------------------------------------
    # Export
    # ------------------------------------------------------------------

    def export_gltf(
        self,
        output_path: str | Path,
        field: str = "pressure",
    ) -> Path:
        """Export the mesh to glTF / GLB for web 3D rendering.

        Parameters
        ----------
        output_path : str | Path
            Destination ``.glb`` or ``.gltf`` file.
        field : str
            Scalar field to use for colouring.

        Returns
        -------
        Path
        """
        self._require_mesh()
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        plotter = pv.Plotter(off_screen=True)

        if field in self.mesh.point_data:
            plotter.add_mesh(self.mesh, scalars=field, cmap="coolwarm")
        else:
            plotter.add_mesh(self.mesh)

        plotter.export_gltf(str(output_path))
        plotter.close()

        logger.info("Exported glTF: %s", output_path)
        return output_path

    def export_vtk(self, output_path: str | Path) -> Path:
        """Save mesh to VTK/VTU format."""
        self._require_mesh()
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        self.mesh.save(str(output_path))
        logger.info("Exported VTK: %s", output_path)
        return output_path

    # ------------------------------------------------------------------
    # Screenshot / thumbnail
    # ------------------------------------------------------------------

    def screenshot(
        self,
        output_path: str | Path,
        field: str = "pressure",
        window_size: tuple[int, int] = (1024, 768),
        camera_position: str = "iso",
    ) -> Path:
        """Render a screenshot of the mesh.

        Parameters
        ----------
        output_path : str | Path
            Destination image file (``.png``).
        field : str
            Scalar field for colouring.
        window_size : tuple[int, int]
            Image resolution.
        camera_position : str
            PyVista camera position preset (``"iso"``, ``"xy"``, etc.).

        Returns
        -------
        Path
        """
        self._require_mesh()
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        plotter = pv.Plotter(off_screen=True, window_size=window_size)

        if field in self.mesh.point_data:
            plotter.add_mesh(
                self.mesh,
                scalars=field,
                cmap="coolwarm",
                show_scalar_bar=True,
            )
        else:
            plotter.add_mesh(self.mesh)

        plotter.camera_position = camera_position
        plotter.screenshot(str(output_path))
        plotter.close()

        logger.info("Screenshot saved: %s", output_path)
        return output_path

    def thumbnail(
        self,
        output_path: str | Path,
        field: str = "pressure",
        size: tuple[int, int] = (256, 256),
    ) -> Path:
        """Generate a small thumbnail image."""
        return self.screenshot(output_path, field=field, window_size=size)

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _require_mesh(self) -> None:
        if self.mesh is None:
            raise RuntimeError(
                "No mesh loaded. Call load_from_hdf5() or load_from_vtk() first."
            )
