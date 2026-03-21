"""PyVista-based VTK exporter adapter."""

from __future__ import annotations

import io
import tempfile
from pathlib import Path
from typing import Optional

import pyvista as pv

from visualization.domain.entities import SceneConfig
from visualization.domain.ports import VTKExportPort


class PyVistaVTKExporter:
    """Adapter implementing :class:`VTKExportPort` via PyVista.

    Reads simulation results stored as XDMF/HDF5 and converts them to
    VTU or glTF for downstream visualisation.
    """

    def __init__(self, results_dir: str | Path) -> None:
        self._results_dir = Path(results_dir)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _xdmf_path(self, sim_id: str) -> Path:
        """Return the XDMF file path for a given simulation."""
        return self._results_dir / sim_id / "results.xdmf"

    def _read_mesh(self, sim_id: str, step: int) -> pv.UnstructuredGrid:
        """Read a single time-step from the XDMF dataset."""
        xdmf = self._xdmf_path(sim_id)
        if not xdmf.exists():
            raise FileNotFoundError(f"XDMF file not found: {xdmf}")

        reader = pv.get_reader(str(xdmf))
        reader.set_active_time_point(step)
        mesh: pv.UnstructuredGrid = reader.read()
        return mesh

    # ------------------------------------------------------------------
    # VTKExportPort implementation
    # ------------------------------------------------------------------

    def export_vtu(self, sim_id: str, step: int) -> bytes:
        """Export a time-step to VTU bytes."""
        mesh = self._read_mesh(sim_id, step)

        with tempfile.NamedTemporaryFile(suffix=".vtu", delete=False) as tmp:
            tmp_path = tmp.name

        mesh.save(tmp_path)
        data = Path(tmp_path).read_bytes()
        Path(tmp_path).unlink(missing_ok=True)
        return data

    def export_gltf(
        self,
        sim_id: str,
        step: int,
        scene_config: SceneConfig,
    ) -> bytes:
        """Export a time-step to glTF bytes, applying the scene config."""
        mesh = self._read_mesh(sim_id, step)

        plotter = pv.Plotter(off_screen=True)

        # Apply clip planes
        current_mesh: pv.UnstructuredGrid | pv.DataSet = mesh
        for clip in scene_config.clip_planes:
            current_mesh = current_mesh.clip(
                normal=clip.normal,
                origin=clip.origin,
            )

        scalars: Optional[str] = (
            scene_config.field_name
            if scene_config.field_name in mesh.point_data
            or scene_config.field_name in mesh.cell_data
            else None
        )

        plotter.add_mesh(
            current_mesh,
            scalars=scalars,
            cmap=scene_config.color_map.name,
            clim=[scene_config.color_map.min_val, scene_config.color_map.max_val],
            opacity=scene_config.opacity,
            show_edges=scene_config.show_edges,
            style="wireframe" if scene_config.show_wireframe else "surface",
            log_scale=scene_config.color_map.log_scale,
        )

        with tempfile.NamedTemporaryFile(suffix=".gltf", delete=False) as tmp:
            tmp_path = tmp.name

        plotter.export_gltf(tmp_path)
        plotter.close()

        data = Path(tmp_path).read_bytes()
        Path(tmp_path).unlink(missing_ok=True)
        return data

    def generate_thumbnail(self, sim_id: str) -> bytes:
        """Render a PNG thumbnail of the first time-step."""
        mesh = self._read_mesh(sim_id, step=0)

        plotter = pv.Plotter(off_screen=True, window_size=[400, 300])
        plotter.add_mesh(mesh, cmap="viridis")
        plotter.reset_camera()

        buf = io.BytesIO()
        plotter.screenshot(buf)
        plotter.close()
        return buf.getvalue()
