"""Pydantic v2 schemas for visualization endpoints."""

from __future__ import annotations

from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ExportFormat(str, Enum):
    """Supported export file formats."""

    VTU = "vtu"
    GLTF = "gltf"


class FieldInfo(BaseModel):
    """Metadata for a single result field."""

    model_config = ConfigDict(from_attributes=True)

    name: str = Field(..., description="Field name (e.g. 'displacement', 'pressure')")
    component_count: int = Field(..., ge=1, description="Number of components (1=scalar, 3=vector, 6=tensor)")
    min_value: float
    max_value: float
    unit: str = Field("", description="Physical unit label")


class FieldListResponse(BaseModel):
    """List of available fields for a simulation."""

    # Plain string: runs are identified either by UUID (``simulation.run``)
    # or by the ``fem-<epoch-ms>`` id the FEM solver endpoint issues.
    simulation_id: str
    fields: list[FieldInfo]


class ExportRequest(BaseModel):
    """Query parameters for export endpoints."""

    model_config = ConfigDict(str_strip_whitespace=True)

    fields: list[str] = Field(default_factory=list, description="Fields to include; empty means all")
    step: int | None = Field(None, ge=0, description="Specific time step; None exports all")
    compression: bool = Field(True, description="Apply compression to output file")


class ExportResponse(BaseModel):
    """Response with a download URL for the exported file."""

    simulation_id: str
    format: ExportFormat
    download_url: str = Field(..., description="Pre-signed URL for file download")
    file_size_bytes: int = Field(..., ge=0)


class ThumbnailResponse(BaseModel):
    """Response containing the thumbnail image URL."""

    simulation_id: str
    image_url: str
    width: int
    height: int


class MeshResponse(BaseModel):
    """Mesh and per-step field arrays of a finished run.

    Mirrors the ``mesh`` block the solver writes, so a 3D viewer can render a
    completed run without downloading the whole result payload.
    """

    simulation_id: str
    vertices: list[float] = Field(default_factory=list, description="Flat [x,y,z,...] node coordinates")
    cells: list[int] = Field(default_factory=list, description="VTK-style surface connectivity")
    edges: list[int] = Field(default_factory=list, description="Element edge node pairs")
    element_type: str = ""
    time_steps: list[float] = Field(default_factory=list)
    fields: dict[str, Any] = Field(default_factory=dict, description="Field name -> value array per time step")
