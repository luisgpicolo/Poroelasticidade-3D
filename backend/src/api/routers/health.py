"""Health-check and readiness endpoints."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, status
from pydantic import BaseModel

logger = logging.getLogger(__name__)

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    """Liveness probe response."""

    status: str = "ok"


class ReadinessResponse(BaseModel):
    """Readiness probe response with dependency checks."""

    status: str
    checks: dict[str, bool]


@router.get(
    "/health",
    response_model=HealthResponse,
    status_code=status.HTTP_200_OK,
    summary="Liveness probe",
)
async def health() -> HealthResponse:
    """Return an immediate 200 to confirm the process is alive."""
    return HealthResponse()


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    summary="Readiness probe",
)
async def readiness() -> ReadinessResponse:
    """Check that all critical dependencies are reachable.

    Verifies connectivity to:
    - PostgreSQL database
    - Redis cache / message broker
    - MinIO object storage
    """
    checks: dict[str, bool] = {}

    # --- Database -----------------------------------------------------------
    try:
        from backend.src.shared.database import get_pool  # type: ignore[import-untyped]

        pool = get_pool()
        async with pool.acquire() as conn:
            await conn.fetchval("SELECT 1")
        checks["database"] = True
    except Exception:
        logger.warning("Readiness: database check failed", exc_info=True)
        checks["database"] = False

    # --- Redis --------------------------------------------------------------
    try:
        from backend.src.shared.cache import get_redis  # type: ignore[import-untyped]

        redis = get_redis()
        await redis.ping()
        checks["redis"] = True
    except Exception:
        logger.warning("Readiness: redis check failed", exc_info=True)
        checks["redis"] = False

    # --- MinIO --------------------------------------------------------------
    try:
        from backend.src.shared.storage import get_minio_client  # type: ignore[import-untyped]

        client = get_minio_client()
        client.list_buckets()
        checks["minio"] = True
    except Exception:
        logger.warning("Readiness: minio check failed", exc_info=True)
        checks["minio"] = False

    all_healthy = all(checks.values())
    response = ReadinessResponse(
        status="ok" if all_healthy else "degraded",
        checks=checks,
    )

    if not all_healthy:
        # Return 503 so load-balancers stop routing traffic here.
        from fastapi.responses import JSONResponse

        return JSONResponse(  # type: ignore[return-value]
            content=response.model_dump(),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    return response
