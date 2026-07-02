"""Visualization and export endpoints.

Provides inline implementations that read solver results from Redis
(key pattern: ``solver:{sim_id}:results``) and produce lightweight
export/metadata responses without depending on a heavy VTK service.
"""

from __future__ import annotations

import json
import logging
import os
import xml.etree.ElementTree as ET
from base64 import b64encode
from typing import cast
from uuid import UUID

import redis
from fastapi import APIRouter, Depends, HTTPException, Query, status

from src.api.schemas.visualization import (
    ExportFormat,
    ExportResponse,
    FieldInfo,
    FieldListResponse,
    ThumbnailResponse,
)
from src.shared.rbac import get_current_user
from src.user_management.domain.entities import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/visualizations", tags=["visualizations"])

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")


# ---------------------------------------------------------------------------
# Redis helpers (mirror solver router pattern)
# ---------------------------------------------------------------------------

def _redis_client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def _read_results(sim_id: str) -> dict | None:
    try:
        r = _redis_client()
        val = cast("str | None", r.get(f"solver:{sim_id}:results"))
        r.close()
        return json.loads(val) if val else None
    except Exception:
        return None


# ---------------------------------------------------------------------------
# VTU generation helpers
# ---------------------------------------------------------------------------

def _build_vtu_xml(results: dict) -> bytes:
    """Build a minimal VTK XML UnstructuredGrid (.vtu) from solver results.

    The mesh data stored in Redis has:
      - vertices: flat list [x0,y0,z0, x1,y1,z1, ...]
      - fields: {name: [[val_per_point, ...], ...per step]}
    """
    mesh = results.get("mesh", {})
    vertices = mesh.get("vertices", [])
    fields = mesh.get("fields", {})

    n_points = len(vertices) // 3

    root = ET.Element("VTKFile", type="UnstructuredGrid", version="1.0",
                       byte_order="LittleEndian")
    ug = ET.SubElement(root, "UnstructuredGrid")
    piece = ET.SubElement(ug, "Piece",
                          NumberOfPoints=str(n_points),
                          NumberOfCells="0")

    # Points
    points_el = ET.SubElement(piece, "Points")
    da = ET.SubElement(points_el, "DataArray", type="Float64",
                       NumberOfComponents="3", format="ascii")
    da.text = " ".join(str(v) for v in vertices)

    # Cells (empty – point cloud)
    cells_el = ET.SubElement(piece, "Cells")
    conn = ET.SubElement(cells_el, "DataArray", type="Int32",
                         Name="connectivity", format="ascii")
    conn.text = ""
    offsets = ET.SubElement(cells_el, "DataArray", type="Int32",
                            Name="offsets", format="ascii")
    offsets.text = ""
    types = ET.SubElement(cells_el, "DataArray", type="UInt8",
                          Name="types", format="ascii")
    types.text = ""

    # Point data (first time step of each field)
    if fields:
        pd = ET.SubElement(piece, "PointData")
        for fname, steps in fields.items():
            if not steps:
                continue
            step_data = steps[0] if isinstance(steps[0], list) else steps
            da_f = ET.SubElement(pd, "DataArray", type="Float64",
                                 Name=fname, format="ascii")
            da_f.text = " ".join(str(v) for v in step_data)

    tree = ET.ElementTree(root)
    import io as _io
    buf = _io.BytesIO()
    tree.write(buf, xml_declaration=True, encoding="utf-8")
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get(
    "/simulations/{simulation_id}/export/vtu",
    response_model=ExportResponse,
    summary="Export results as VTU",
)
async def export_vtu(
    simulation_id: UUID,
    fields: list[str] = Query(default=[]),
    step: int | None = Query(None, ge=0),
    compression: bool = Query(True),
    current_user: User = Depends(get_current_user),
) -> ExportResponse:
    """Generate a VTK Unstructured Grid (.vtu) payload from Redis results."""
    results = _read_results(str(simulation_id))
    if results is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Simulation results not found")

    vtu_bytes = _build_vtu_xml(results)

    # Encode as data-URI so tests can validate without object-storage
    b64 = b64encode(vtu_bytes).decode()
    download_url = f"data:application/vnd.vtk;base64,{b64}"

    return ExportResponse(
        simulation_id=simulation_id,
        format=ExportFormat.VTU,
        download_url=download_url,
        file_size_bytes=len(vtu_bytes),
    )


@router.get(
    "/simulations/{simulation_id}/export/gltf",
    response_model=ExportResponse,
    summary="Export results as glTF",
)
async def export_gltf(
    simulation_id: UUID,
    fields: list[str] = Query(default=[]),
    step: int | None = Query(None, ge=0),
    compression: bool = Query(True),
    current_user: User = Depends(get_current_user),
) -> ExportResponse:
    """Return a placeholder glTF export response.

    Full glTF conversion requires a GPU-capable VTK pipeline; this endpoint
    returns a valid response shape so callers can integrate without 503.
    """
    results = _read_results(str(simulation_id))
    if results is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Simulation results not found")

    # Minimal valid glTF 2.0 JSON
    gltf_stub = json.dumps({"asset": {"version": "2.0", "generator": "poro3d-stub"}}).encode()
    b64 = b64encode(gltf_stub).decode()

    return ExportResponse(
        simulation_id=simulation_id,
        format=ExportFormat.GLTF,
        download_url=f"data:model/gltf+json;base64,{b64}",
        file_size_bytes=len(gltf_stub),
    )


@router.get(
    "/simulations/{simulation_id}/thumbnail",
    response_model=ThumbnailResponse,
    summary="Get simulation thumbnail",
)
async def get_thumbnail(
    simulation_id: UUID,
    current_user: User = Depends(get_current_user),
) -> ThumbnailResponse:
    """Return a placeholder thumbnail response."""
    results = _read_results(str(simulation_id))
    if results is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Simulation results not found")

    # 1x1 transparent PNG as placeholder
    return ThumbnailResponse(
        simulation_id=simulation_id,
        image_url="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        width=1,
        height=1,
    )


@router.get(
    "/simulations/{simulation_id}/fields",
    response_model=FieldListResponse,
    summary="List available result fields",
)
async def list_fields(
    simulation_id: UUID,
    current_user: User = Depends(get_current_user),
) -> FieldListResponse:
    """List all fields available in the solver results stored in Redis."""
    results = _read_results(str(simulation_id))
    if results is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Simulation results not found")

    mesh = results.get("mesh", {})
    fields_data = mesh.get("fields", {})

    field_infos: list[FieldInfo] = []
    for fname, steps in fields_data.items():
        if not steps:
            continue
        # Use first time-step to derive min/max
        step_data = steps[0] if isinstance(steps[0], list) else steps
        vals = [float(v) for v in step_data] if step_data else [0.0]
        field_infos.append(FieldInfo(
            name=fname,
            component_count=1,
            min_value=min(vals),
            max_value=max(vals),
            unit="",
        ))

    return FieldListResponse(
        simulation_id=simulation_id,
        fields=field_infos,
    )
