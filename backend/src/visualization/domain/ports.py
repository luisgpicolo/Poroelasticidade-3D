"""Visualization domain ports (driven / driving)."""

from __future__ import annotations

from typing import Protocol

from src.visualization.domain.entities import ExportFormat, SceneConfig


class VTKExportPort(Protocol):
    """Driven port for exporting simulation results to VTK-based formats."""

    def export_vtu(self, sim_id: str, step: int) -> bytes:
        """Export a single time-step to VTU (VTK Unstructured Grid XML)."""
        ...

    def export_gltf(self, sim_id: str, step: int, scene_config: SceneConfig) -> bytes:
        """Export a single time-step to glTF with the given scene config."""
        ...

    def generate_thumbnail(self, sim_id: str) -> bytes:
        """Generate a PNG thumbnail for the simulation overview."""
        ...


class SnapshotStoragePort(Protocol):
    """Driven port for persisting / retrieving rendered snapshots."""

    def save(self, sim_id: str, data: bytes, fmt: ExportFormat) -> None:
        """Persist snapshot data for a simulation."""
        ...

    def load(self, sim_id: str, fmt: ExportFormat) -> bytes:
        """Retrieve previously stored snapshot data."""
        ...
