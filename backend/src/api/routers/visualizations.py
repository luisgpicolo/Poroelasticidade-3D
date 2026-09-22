"""Visualization and export endpoints.

Reads whatever the workers wrote, under one key scheme, so any finished run
can be inspected and exported regardless of which entry point produced it:

1. Redis ``solver:{sim_id}:results`` -- the hot copy the FEM solver task
   writes (expires two hours after the run).
2. MinIO ``results/{sim_id}/payload.json`` -- the durable copy written by both
   workers (``solver.run_fenicsx`` and ``simulation.run``).

Identifiers are therefore plain strings: runs started through
``POST /solver/run`` are named ``fem-<epoch-ms>``, runs created through
``POST /simulations/`` are UUIDs. Typing the path parameter as a UUID used to
reject the former with 422 while the latter never had a Redis key, so no
identifier could ever succeed.
"""

from __future__ import annotations

import json
import logging
import os
import xml.etree.ElementTree as ET
from base64 import b64encode
from typing import cast

import redis
from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from src.api.schemas.visualization import (
    ExportFormat,
    ExportResponse,
    FieldInfo,
    FieldListResponse,
    MeshResponse,
    ThumbnailResponse,
)
from src.shared.rbac import get_current_user
from src.user_management.domain.entities import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/visualizations", tags=["visualizations"])

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")

SimulationId = Path(
    ...,
    min_length=1,
    max_length=128,
    description="Run identifier: a simulation UUID or a 'fem-<epoch-ms>' id.",
)


# ---------------------------------------------------------------------------
# Result lookup (Redis cache first, object storage as the durable fallback)
# ---------------------------------------------------------------------------

def _redis_client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def _results_storage():
    """Build a read-only MinIO results storage client."""
    from minio import Minio

    from src.simulation.adapters.results_storage import MinIOResultsStorage

    client = Minio(
        endpoint=os.getenv("MINIO_ENDPOINT", "localhost:9000"),
        access_key=os.getenv("MINIO_ACCESS_KEY", "minioadmin"),
        secret_key=os.getenv("MINIO_SECRET_KEY", "minioadmin"),
        secure=False,
    )
    # Never create the bucket from a read path: a missing bucket means there
    # is nothing stored yet, which is a 404, not a write.
    return MinIOResultsStorage(client=client, ensure_bucket=False)


def _read_redis_results(sim_id: str) -> dict | None:
    try:
        r = _redis_client()
        try:
            val = cast("str | None", r.get(f"solver:{sim_id}:results"))
        finally:
            r.close()
    except Exception:
        logger.warning("Redis unavailable while reading results for %s", sim_id)
        return None
    if not val:
        return None
    try:
        return json.loads(val)
    except json.JSONDecodeError:
        logger.warning("Cached results for %s are not valid JSON", sim_id)
        return None


async def _read_stored_results(sim_id: str) -> dict | None:
    try:
        return await _results_storage().get_run_payload(sim_id)
    except Exception:
        logger.warning(
            "Object storage unavailable while reading results for %s",
            sim_id,
            exc_info=True,
        )
        return None


async def _read_results(sim_id: str) -> dict | None:
    """Return the run's result payload from Redis, else from object storage."""
    return _read_redis_results(sim_id) or await _read_stored_results(sim_id)


def _results_not_found(sim_id: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=(
            f"No stored results for '{sim_id}'. Run the simulation first "
            f"(POST /api/v1/solver/run or POST /api/v1/simulations/{{id}}/run) "
            "and wait for it to report 'completed'."
        ),
    )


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
    simulation_id: str = SimulationId,
    fields: list[str] = Query(default=[]),
    step: int | None = Query(None, ge=0),
    compression: bool = Query(True),
    current_user: User = Depends(get_current_user),
) -> ExportResponse:
    """Generate a VTK Unstructured Grid (.vtu) payload from the stored run."""
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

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
    simulation_id: str = SimulationId,
    fields: list[str] = Query(default=[]),
    step: int | None = Query(None, ge=0),
    compression: bool = Query(True),
    current_user: User = Depends(get_current_user),
) -> ExportResponse:
    """Return a placeholder glTF export response.

    Full glTF conversion requires a GPU-capable VTK pipeline; this endpoint
    returns a valid response shape so callers can integrate without 503.
    """
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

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
    simulation_id: str = SimulationId,
    current_user: User = Depends(get_current_user),
) -> ThumbnailResponse:
    """Return a placeholder thumbnail response."""
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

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
    simulation_id: str = SimulationId,
    current_user: User = Depends(get_current_user),
) -> FieldListResponse:
    """List all fields present in the stored results of a run."""
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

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


@router.get(
    "/simulations/{simulation_id}/mesh",
    response_model=MeshResponse,
    summary="Get the mesh and per-step fields of a finished run",
)
async def get_mesh(
    simulation_id: str = SimulationId,
    current_user: User = Depends(get_current_user),
) -> MeshResponse:
    """Return the run's mesh block (vertices, cells, time steps, fields).

    Serves the 3D viewer directly from the server, so a completed run can be
    rendered on any browser instead of only the one that happens to hold the
    result in its local cache.
    """
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

    mesh = results.get("mesh") or {}
    if not mesh.get("vertices"):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=(
                f"Run '{simulation_id}' has results but no mesh: it was produced "
                "by a backend that exports no geometry. Re-run it with the "
                "FEniCSx solver to obtain a renderable mesh."
            ),
        )

    return MeshResponse(
        simulation_id=simulation_id,
        vertices=mesh.get("vertices", []),
        cells=mesh.get("cells", []),
        edges=mesh.get("edges", []),
        element_type=mesh.get("element_type", ""),
        time_steps=mesh.get("time_steps", []),
        fields=mesh.get("fields", {}),
    )
