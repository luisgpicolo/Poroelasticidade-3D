"""Visualization application service.

Orchestrates visualization use-cases and listens for cross-context events
(e.g. ``SimulationCompleted``) to auto-generate visualization data.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any, Dict, List

from src.visualization.domain.entities import ExportFormat, SceneConfig
from src.visualization.domain.ports import SnapshotStoragePort, VTKExportPort

logger = logging.getLogger(__name__)


class VisualizationService:
    """Orchestrates visualization use-cases (hexagonal application layer)."""

    def __init__(
        self,
        vtk_exporter: VTKExportPort,
        snapshot_storage: SnapshotStoragePort,
    ) -> None:
        self._vtk_exporter = vtk_exporter
        self._snapshot_storage = snapshot_storage

    def export_result(
        self,
        sim_id: str,
        step: int,
        fmt: ExportFormat,
        scene_config: SceneConfig | None = None,
    ) -> bytes:
        """Export simulation results in the requested format.

        Parameters
        ----------
        sim_id:
            Unique simulation identifier.
        step:
            Time-step index to export.
        fmt:
            Desired export format.
        scene_config:
            Scene configuration (required for GLTF and PNG_SNAPSHOT).

        Returns
        -------
        bytes
            The exported payload.
        """
        if fmt is ExportFormat.VTU:
            return self._vtk_exporter.export_vtu(sim_id, step)

        if scene_config is None:
            raise ValueError(
                f"scene_config is required for export format {fmt.value}"
            )

        if fmt is ExportFormat.GLTF:
            return self._vtk_exporter.export_gltf(sim_id, step, scene_config)

        # PNG_SNAPSHOT
        data = self._vtk_exporter.export_gltf(sim_id, step, scene_config)
        self._snapshot_storage.save(sim_id, data, fmt)
        return data

    def generate_snapshot(self, sim_id: str) -> bytes:
        """Generate and persist a PNG thumbnail for the simulation.

        Returns the raw PNG bytes.
        """
        thumbnail = self._vtk_exporter.generate_thumbnail(sim_id)
        self._snapshot_storage.save(sim_id, thumbnail, ExportFormat.PNG_SNAPSHOT)
        return thumbnail

    def get_available_fields(self, sim_id: str, step: int = 0) -> List[str]:
        """Return the list of scalar / vector field names available at *step*.

        This is a convenience method that loads the VTU data and inspects it.
        """
        import io
        import pyvista as pv

        vtu_bytes = self._vtk_exporter.export_vtu(sim_id, step)
        reader = pv.get_reader(io.BytesIO(vtu_bytes))
        mesh = reader.read()
        fields: List[str] = list(mesh.point_data.keys()) + list(
            mesh.cell_data.keys()
        )
        return fields

    def prepare_streaming_data(
        self,
        sim_id: str,
        step: int,
        field_name: str,
    ) -> Dict[str, Any]:
        """Prepare lightweight JSON-serialisable data for web-socket streaming.

        Returns a dict with vertices, connectivity and field values so the
        front-end can render without transferring full VTK files.
        """
        import io
        import numpy as np
        import pyvista as pv

        vtu_bytes = self._vtk_exporter.export_vtu(sim_id, step)
        reader = pv.get_reader(io.BytesIO(vtu_bytes))
        mesh = reader.read()

        points: np.ndarray = np.asarray(mesh.points)

        # Triangulate for straightforward front-end rendering
        surface = mesh.extract_surface().triangulate()
        faces: np.ndarray = surface.faces.reshape(-1, 4)[:, 1:]

        field_data: np.ndarray | None = None
        if field_name in mesh.point_data:
            field_data = np.asarray(mesh.point_data[field_name])
        elif field_name in mesh.cell_data:
            field_data = np.asarray(mesh.cell_data[field_name])

        return {
            "vertices": points.tolist(),
            "faces": faces.tolist(),
            "field_name": field_name,
            "field_values": field_data.tolist() if field_data is not None else [],
        }

    # -- Cross-context event handling ----------------------------------------

    def handle_simulation_completed(self, simulation_id: str) -> None:
        """React to a SimulationCompleted event from the Simulation context.

        Generates a thumbnail snapshot and prepares streaming data so that
        the front-end can display results immediately.

        Args:
            simulation_id: String UUID of the completed simulation.
        """
        logger.info(
            "Handling SimulationCompleted for simulation %s: "
            "generating thumbnail and streaming data",
            simulation_id,
        )

        try:
            self.generate_snapshot(simulation_id)
            logger.info("Thumbnail generated for simulation %s", simulation_id)
        except Exception:
            logger.warning(
                "Thumbnail generation failed for simulation %s",
                simulation_id,
                exc_info=True,
            )

        try:
            self.prepare_streaming_data(simulation_id, step=0, field_name="displacement")
            logger.info("Streaming data prepared for simulation %s", simulation_id)
        except Exception:
            logger.warning(
                "Streaming data preparation failed for simulation %s",
                simulation_id,
                exc_info=True,
            )
