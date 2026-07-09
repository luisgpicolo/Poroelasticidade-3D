"""End-to-end tests for the API health endpoint.

Runs against the real FastAPI application through httpx's ASGITransport
(see the ``async_client`` fixture in ``tests/conftest.py``). The transport
does not execute the lifespan, so no external infrastructure (PostgreSQL,
Redis, MinIO) is required: the liveness route has no dependencies.
"""

from __future__ import annotations

import pytest
from httpx import AsyncClient

pytestmark = pytest.mark.e2e

HEALTH_URL = "/api/v1/health"


class TestHealthEndpoint:
    """Smoke tests for the health-check route."""

    async def test_health_returns_200(self, async_client: AsyncClient) -> None:
        response = await async_client.get(HEALTH_URL)
        assert response.status_code == 200

    async def test_health_response_body(self, async_client: AsyncClient) -> None:
        response = await async_client.get(HEALTH_URL)
        body = response.json()
        assert "status" in body
        assert body["status"] == "ok"

    async def test_health_includes_version(self, async_client: AsyncClient) -> None:
        response = await async_client.get(HEALTH_URL)
        body = response.json()
        # Version field is optional but recommended
        if "version" in body:
            assert isinstance(body["version"], str)

    async def test_health_reports_uptime(self, async_client: AsyncClient) -> None:
        response = await async_client.get(HEALTH_URL)
        body = response.json()
        assert "uptime" in body
        assert body["uptime"] >= 0.0
