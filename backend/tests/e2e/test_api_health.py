"""End-to-end tests for the API health endpoint.

Verifies that the /health (or /healthz) endpoint returns a 200 OK
response with the expected payload structure.

NOTE: Requires the FastAPI app to be fully wired. Until then the tests
      are marked with ``xfail`` so the suite stays green.
"""

from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient


@pytest.mark.xfail(reason="FastAPI app not yet wired — enable once src.api.main exists")
class TestHealthEndpoint:
    """Smoke tests for the health-check route."""

    @pytest.fixture()
    async def client(self) -> AsyncClient:
        from src.api.main import app  # type: ignore[import-not-found]

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as c:
            yield c  # type: ignore[misc]

    async def test_health_returns_200(self, client: AsyncClient) -> None:
        response = await client.get("/health")
        assert response.status_code == 200

    async def test_health_response_body(self, client: AsyncClient) -> None:
        response = await client.get("/health")
        body = response.json()
        assert "status" in body
        assert body["status"] == "ok"

    async def test_health_includes_version(self, client: AsyncClient) -> None:
        response = await client.get("/health")
        body = response.json()
        # Version field is optional but recommended
        if "version" in body:
            assert isinstance(body["version"], str)
