"""Visualization and export endpoints."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from src.api.schemas.visualization import (
    ExportFormat,
    ExportResponse,
    FieldListResponse,
    ThumbnailResponse,
)
from src.shared.rbac import get_current_user
from src.user_management.domain.entities import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/visualizations", tags=["visualizations"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_viz_service():  # noqa: ANN202
    """Return the visualization service instance."""
    try:
        from src.visualization.service import VisualizationService  # type: ignore[import-untyped]
        return VisualizationService()
    except Exception:
        from fastapi import HTTPException, status as http_status
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Visualization service is not available",
        )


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
    service=Depends(_get_viz_service),
    current_user: User = Depends(get_current_user),
) -> ExportResponse:
    """Generate a VTK Unstructured Grid (.vtu) file for visualization in ParaView.

    Returns a pre-signed download URL valid for a limited time.
    """
    result = await service.export(
        simulation_id=simulation_id,
        fmt=ExportFormat.VTU,
        fields=fields,
        step=step,
        compression=compression,
    )
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return result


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
    service=Depends(_get_viz_service),
    current_user: User = Depends(get_current_user),
) -> ExportResponse:
    """Generate a glTF 2.0 file for web-based 3D visualization.

    Returns a pre-signed download URL valid for a limited time.
    """
    result = await service.export(
        simulation_id=simulation_id,
        fmt=ExportFormat.GLTF,
        fields=fields,
        step=step,
        compression=compression,
    )
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return result


@router.get(
    "/simulations/{simulation_id}/thumbnail",
    response_model=ThumbnailResponse,
    summary="Get simulation thumbnail",
)
async def get_thumbnail(
    simulation_id: UUID,
    service=Depends(_get_viz_service),
    current_user: User = Depends(get_current_user),
) -> ThumbnailResponse:
    """Return a pre-rendered thumbnail image of the simulation mesh/results."""
    result = await service.get_thumbnail(simulation_id)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail not found")
    return result


@router.get(
    "/simulations/{simulation_id}/fields",
    response_model=FieldListResponse,
    summary="List available result fields",
)
async def list_fields(
    simulation_id: UUID,
    service=Depends(_get_viz_service),
    current_user: User = Depends(get_current_user),
) -> FieldListResponse:
    """List all scalar, vector, and tensor fields available in the results."""
    result = await service.list_fields(simulation_id)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return result
