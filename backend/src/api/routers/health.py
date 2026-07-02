"""Health-check and readiness endpoints."""

from __future__ import annotations

import logging
import time
from typing import Any

from fastapi import APIRouter, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel

logger = logging.getLogger(__name__)

router = APIRouter(tags=["health"])

# Track when the module was first imported (≈ process start time)
_start_time = time.monotonic()


class HealthResponse(BaseModel):
    """Liveness probe response."""

    status: str = "ok"
    version: str = "0.1.0"
    uptime: float | None = None


class ServiceStatus(BaseModel):
    """Status of a single service dependency."""

    status: str = "ok"
    detail: str = ""


class ReadinessResponse(BaseModel):
    """Readiness probe response with dependency checks."""

    status: str
    services: dict[str, str]


@router.get(
    "/health",
    response_model=HealthResponse,
    status_code=status.HTTP_200_OK,
    summary="Liveness probe",
)
async def health() -> HealthResponse:
    """Return an immediate 200 to confirm the process is alive."""
    uptime_seconds = round(time.monotonic() - _start_time, 1)
    return HealthResponse(uptime=uptime_seconds)


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    summary="Readiness probe",
)
async def readiness() -> Any:
    """Check that all critical dependencies are reachable.

    Verifies connectivity to:
    - PostgreSQL database
    - Redis cache / message broker
    - MinIO object storage

    Returns { status: "ok", services: { db: "ok"/"error", redis: "ok"/"error", minio: "ok"/"error" } }
    """
    services: dict[str, str] = {}

    # --- Database -----------------------------------------------------------
    try:
        from sqlalchemy import text

        from src.shared.database import get_pool  # type: ignore[import-untyped]

        engine = await get_pool()
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        services["db"] = "ok"
    except Exception:
        logger.warning("Readiness: database check failed", exc_info=True)
        services["db"] = "error"

    # --- Redis --------------------------------------------------------------
    try:
        from src.shared.cache import get_redis  # type: ignore[import-untyped]

        redis = get_redis()
        if redis is None:
            raise RuntimeError("Redis client not initialised")
        await redis.ping()
        services["redis"] = "ok"
    except Exception:
        logger.warning("Readiness: redis check failed", exc_info=True)
        services["redis"] = "error"

    # --- MinIO --------------------------------------------------------------
    try:
        from minio import Minio

        from src.shared.config import get_settings

        settings = get_settings()
        client = Minio(
            endpoint=settings.minio.endpoint,
            access_key=settings.minio.access_key,
            secret_key=settings.minio.secret_key,
            secure=settings.minio.secure,
        )
        client.list_buckets()
        services["minio"] = "ok"
    except Exception:
        logger.warning("Readiness: minio check failed", exc_info=True)
        services["minio"] = "error"

    all_healthy = all(v == "ok" for v in services.values())
    overall_status = "ok" if all_healthy else "degraded"

    response_data = ReadinessResponse(
        status=overall_status,
        services=services,
    )

    if not all_healthy:
        return JSONResponse(
            content=response_data.model_dump(),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    return response_data
