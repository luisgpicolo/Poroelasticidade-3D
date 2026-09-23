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
from typing import Any, cast

import redis
from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from src.api.rendering import (
    THUMBNAIL_HEIGHT,
    THUMBNAIL_WIDTH,
    GltfTooLargeError,
    build_gltf,
    field_extent,
    render_field_thumbnail,
    step_values,
)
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


def _no_geometry(sim_id: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=(
            f"Run '{sim_id}' has results but no mesh: it was produced "
            "by a backend that exports no geometry. Re-run it with the "
            "FEniCSx solver to obtain a renderable mesh."
        ),
    )


# ---------------------------------------------------------------------------
# Rendered-image cache
#
# Rendering reads the whole run payload, which for a stored run means pulling
# several MB out of object storage; a browser asking for the same thumbnail on
# every page view must not pay that twice.
# ---------------------------------------------------------------------------

THUMBNAIL_CACHE_SECONDS = 86_400


def _cache_get(key: str) -> str | None:
    try:
        r = _redis_client()
        try:
            return cast("str | None", r.get(key))
        finally:
            r.close()
    except Exception:
        logger.debug("Thumbnail cache unavailable for %s", key, exc_info=True)
        return None


def _cache_set(key: str, value: str, ttl: int = THUMBNAIL_CACHE_SECONDS) -> None:
    try:
        r = _redis_client()
        try:
            r.set(key, value, ex=ttl)
        finally:
            r.close()
    except Exception:
        logger.debug("Could not cache %s", key, exc_info=True)


# ---------------------------------------------------------------------------
# Field helpers
# ---------------------------------------------------------------------------

#: Physical unit of every field the solver exports. Reported by ``/fields`` so
#: a legend can be labelled without the client guessing from the name.
FIELD_UNITS: dict[str, str] = {
    "displacement": "m",
    "displacement_z": "m",
    "pressure": "Pa",
    "von_mises": "Pa",
}


def _mesh_of(results: dict) -> dict:
    mesh = results.get("mesh")
    return mesh if isinstance(mesh, dict) else {}


def _fields_of(results: dict) -> dict[str, Any]:
    fields = _mesh_of(results).get("fields")
    return fields if isinstance(fields, dict) else {}


def _select_field(results: dict, requested: list[str]) -> str | None:
    """Pick the field to colour an export with.

    Args:
        results: The stored run payload.
        requested: The ``fields`` query values, in client order.

    Returns:
        The chosen field name, or ``None`` when the run stores no field.

    Raises:
        HTTPException: 422 when the client asked for a field the run has not.
    """
    available = _fields_of(results)
    for name in requested:
        if name in available:
            return name
    if requested:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"This run stores no field named {requested[0]!r}. "
                f"Available fields: {', '.join(sorted(available)) or 'none'}."
            ),
        )
    for preferred in ("pressure", "displacement", "von_mises"):
        if preferred in available:
            return preferred
    return next(iter(available), None)


def _step_count(results: dict) -> int:
    steps = _mesh_of(results).get("time_steps")
    return len(steps) if isinstance(steps, list) else 0


def _validated_step(results: dict, step: int | None) -> int | None:
    """Return ``step`` when the run has it, ``None`` for 'the last step'.

    Raises:
        HTTPException: 422 when the index is past the end of the run.
    """
    if step is None:
        return None
    total = _step_count(results)
    if total and step >= total:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Step {step} is out of range: this run has {total} time steps "
                f"(0-{total - 1}). Omit 'step' to export the final state."
            ),
        )
    return step


# ---------------------------------------------------------------------------
# VTU generation helpers
# ---------------------------------------------------------------------------

def _build_vtu_xml(
    results: dict,
    *,
    step: int | None = None,
    field_names: list[str] | None = None,
) -> bytes:
    """Build a minimal VTK XML UnstructuredGrid (.vtu) from solver results.

    The mesh data stored in Redis has:
      - vertices: flat list [x0,y0,z0, x1,y1,z1, ...]
      - fields: {name: [[val_per_point, ...], ...per step]}

    Args:
        results: The stored run payload.
        step: Time step to export; ``None`` exports the **last** one (the
              converged state), never the unloaded ``t = 0`` frame.
        field_names: Restrict the exported point data to these fields.
    """
    mesh = _mesh_of(results)
    vertices = mesh.get("vertices", [])
    fields = {
        name: steps
        for name, steps in _fields_of(results).items()
        if not field_names or name in field_names
    }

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

    # Point data of the requested time step (default: the last one)
    if fields:
        pd = ET.SubElement(piece, "PointData")
        for fname, steps in fields.items():
            step_data = step_values(steps, step)
            if not step_data:
                continue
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
    """Generate a VTK Unstructured Grid (.vtu) payload from the stored run.

    Without ``step`` the **last** time step is exported: the ``t = 0`` frame is
    the unloaded initial state and carries no result.
    """
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

    vtu_bytes = _build_vtu_xml(
        results, step=_validated_step(results, step), field_names=fields
    )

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
    """Export the run's real geometry as a self-contained glTF 2.0 asset.

    Node positions and the surface triangles the solver exported go into an
    embedded binary buffer, with one Turbo colour per node taken from the
    selected field and time step (the last step unless ``step`` says
    otherwise). A run whose payload has no surface connectivity is exported as
    a point cloud rather than as an empty scene.
    """
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

    mesh = _mesh_of(results)
    if not mesh.get("vertices"):
        raise _no_geometry(simulation_id)

    selected = _validated_step(results, step)
    field_name = _select_field(results, fields)
    values = step_values(_fields_of(results).get(field_name), selected) if field_name else None
    extent = field_extent(_fields_of(results).get(field_name)) if field_name else None

    try:
        gltf_bytes = build_gltf(
            mesh.get("vertices", []),
            mesh.get("cells", []),
            values,
            value_range=extent,
            field_name=field_name or "",
        )
    except GltfTooLargeError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(exc)
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc

    b64 = b64encode(gltf_bytes).decode()

    return ExportResponse(
        simulation_id=simulation_id,
        format=ExportFormat.GLTF,
        download_url=f"data:model/gltf+json;base64,{b64}",
        file_size_bytes=len(gltf_bytes),
    )


@router.get(
    "/simulations/{simulation_id}/thumbnail",
    response_model=ThumbnailResponse,
    summary="Get simulation thumbnail",
)
async def get_thumbnail(
    simulation_id: str = SimulationId,
    field: str | None = Query(
        None, description="Field to colour the preview with; defaults to pressure."
    ),
    step: int | None = Query(
        None, ge=0, description="Time step to render; defaults to the last one."
    ),
    width: int = Query(THUMBNAIL_WIDTH, ge=32, le=1024),
    height: int = Query(THUMBNAIL_HEIGHT, ge=32, le=1024),
    current_user: User = Depends(get_current_user),
) -> ThumbnailResponse:
    """Render a preview of the run: its nodes, coloured by one field.

    The image is produced from the stored payload (isometric projection, Turbo
    colours over the field's full-run extent) and cached, so the second caller
    does not pay the object-storage read again.
    """
    cache_key = (
        f"viz:{simulation_id}:thumbnail:{field or '-'}:"
        f"{'last' if step is None else step}:{width}x{height}"
    )
    cached = _cache_get(cache_key)
    if cached:
        return ThumbnailResponse(
            simulation_id=simulation_id, image_url=cached, width=width, height=height
        )

    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

    mesh = _mesh_of(results)
    if not mesh.get("vertices"):
        raise _no_geometry(simulation_id)

    selected = _validated_step(results, step)
    field_name = _select_field(results, [field] if field else [])
    values = step_values(_fields_of(results).get(field_name), selected) if field_name else None
    extent = field_extent(_fields_of(results).get(field_name)) if field_name else None

    try:
        png = render_field_thumbnail(
            mesh.get("vertices", []),
            values,
            width=width,
            height=height,
            value_range=extent,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc

    image_url = f"data:image/png;base64,{b64encode(png).decode()}"
    _cache_set(cache_key, image_url)

    return ThumbnailResponse(
        simulation_id=simulation_id,
        image_url=image_url,
        width=width,
        height=height,
    )


@router.get(
    "/simulations/{simulation_id}/fields",
    response_model=FieldListResponse,
    summary="List available result fields",
)
async def list_fields(
    simulation_id: str = SimulationId,
    step: int | None = Query(
        None,
        ge=0,
        description=(
            "Restrict the reported extent to this time step; omitted, the "
            "extent spans every step of the run."
        ),
    ),
    current_user: User = Depends(get_current_user),
) -> FieldListResponse:
    """List the fields stored for a run, with their value extent.

    The extent spans **every** time step unless ``step`` narrows it. Deriving
    it from ``t = 0`` alone reported ``min = max = 0`` for every field, because
    that frame is the unloaded initial state.
    """
    results = await _read_results(simulation_id)
    if results is None:
        raise _results_not_found(simulation_id)

    selected = _validated_step(results, step)
    node_count = len(_mesh_of(results).get("vertices", [])) // 3

    field_infos: list[FieldInfo] = []
    for fname, steps in _fields_of(results).items():
        sample = step_values(steps, selected)
        if not sample:
            continue
        minimum, maximum = field_extent(steps, selected)
        components = max(1, len(sample) // node_count) if node_count else 1
        field_infos.append(FieldInfo(
            name=fname,
            component_count=components,
            min_value=minimum,
            max_value=maximum,
            unit=FIELD_UNITS.get(fname, ""),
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

    mesh = _mesh_of(results)
    if not mesh.get("vertices"):
        raise _no_geometry(simulation_id)

    return MeshResponse(
        simulation_id=simulation_id,
        vertices=mesh.get("vertices", []),
        cells=mesh.get("cells", []),
        edges=mesh.get("edges", []),
        element_type=mesh.get("element_type", ""),
        time_steps=mesh.get("time_steps", []),
        fields=mesh.get("fields", {}),
    )
