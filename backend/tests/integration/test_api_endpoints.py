"""Integration tests for API endpoints using TestClient.

Tests all API routes: CRUD simulations, health, start/stop simulation.
Uses httpx AsyncClient with ASGI transport.

NOTE: These tests are marked xfail until the full FastAPI app is wired
with proper dependency injection and service layer.
"""

from __future__ import annotations

import uuid

import pytest
from httpx import ASGITransport, AsyncClient


@pytest.mark.xfail(reason="FastAPI app services not yet fully wired")
class TestHealthEndpoint:
    """Test the /health endpoint."""

    @pytest.fixture()
    async def client(self) -> AsyncClient:
        from src.api.main import app
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as c:
            yield c

    async def test_health_returns_200(self, client: AsyncClient):
        response = await client.get("/api/v1/health")
        assert response.status_code == 200

    async def test_health_body_has_status(self, client: AsyncClient):
        response = await client.get("/api/v1/health")
        body = response.json()
        assert body["status"] == "ok"


@pytest.mark.xfail(reason="FastAPI app services not yet fully wired")
class TestSimulationsEndpoints:
    """Test CRUD simulation endpoints."""

    @pytest.fixture()
    async def client(self) -> AsyncClient:
        from src.api.main import app
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as c:
            yield c

    def _simulation_payload(self):
        return {
            "name": "Test API Simulation",
            "description": "Created by integration test",
            "material": {
                "youngs_modulus": 14.4e9,
                "poisson_ratio": 0.2,
                "permeability": 1.9e-13,
                "biot_coefficient": 0.79,
                "porosity": 0.19,
                "fluid_viscosity": 1e-3,
            },
            "mesh": {
                "mesh_type": "hexahedral",
                "dimensions": [1.0, 1.0, 1.0],
                "divisions": [4, 4, 4],
            },
            "time": {
                "total_time": 86400.0,
                "time_step": 3600.0,
            },
            "boundary_conditions": [
                {
                    "face": "z_min",
                    "field": "pressure",
                    "bc_type": "dirichlet",
                    "value": 0.0,
                }
            ],
        }

    async def test_create_simulation(self, client: AsyncClient):
        payload = self._simulation_payload()
        response = await client.post("/api/v1/simulations/", json=payload)
        assert response.status_code == 201
        body = response.json()
        assert "id" in body
        assert body["name"] == "Test API Simulation"
        assert body["status"] == "draft"

    async def test_list_simulations(self, client: AsyncClient):
        response = await client.get("/api/v1/simulations/")
        assert response.status_code == 200
        body = response.json()
        assert "items" in body
        assert "total" in body

    async def test_get_simulation_not_found(self, client: AsyncClient):
        fake_id = str(uuid.uuid4())
        response = await client.get(f"/api/v1/simulations/{fake_id}")
        assert response.status_code == 404

    async def test_run_simulation_not_found(self, client: AsyncClient):
        fake_id = str(uuid.uuid4())
        response = await client.post(f"/api/v1/simulations/{fake_id}/run")
        assert response.status_code == 404

    async def test_cancel_simulation_not_found(self, client: AsyncClient):
        fake_id = str(uuid.uuid4())
        response = await client.post(f"/api/v1/simulations/{fake_id}/cancel")
        assert response.status_code == 404

    async def test_get_results_not_found(self, client: AsyncClient):
        fake_id = str(uuid.uuid4())
        response = await client.get(f"/api/v1/simulations/{fake_id}/results")
        assert response.status_code == 404


class TestAPISchemaValidation:
    """Test that API schemas validate correctly (no server needed)."""

    def test_simulation_create_schema_valid(self):
        from src.api.schemas.simulation import (
            MaterialProperties,
            MeshConfig,
            SimulationCreate,
            TimeConfig,
        )

        payload = SimulationCreate(
            name="Test Sim",
            material=MaterialProperties(
                youngs_modulus=14.4e9,
                poisson_ratio=0.2,
                permeability=1.9e-13,
                biot_coefficient=0.79,
                porosity=0.19,
            ),
            mesh=MeshConfig(
                dimensions=[1.0, 1.0, 1.0],
                divisions=[4, 4, 4],
            ),
            time=TimeConfig(
                total_time=86400.0,
                time_step=3600.0,
            ),
        )
        assert payload.name == "Test Sim"
        assert payload.material.youngs_modulus == 14.4e9

    def test_simulation_create_rejects_empty_name(self):
        from pydantic import ValidationError

        from src.api.schemas.simulation import (
            MaterialProperties,
            MeshConfig,
            SimulationCreate,
            TimeConfig,
        )

        with pytest.raises(ValidationError):
            SimulationCreate(
                name="",
                material=MaterialProperties(
                    youngs_modulus=14.4e9,
                    poisson_ratio=0.2,
                    permeability=1.9e-13,
                    biot_coefficient=0.79,
                    porosity=0.19,
                ),
                mesh=MeshConfig(
                    dimensions=[1.0, 1.0, 1.0],
                    divisions=[4, 4, 4],
                ),
                time=TimeConfig(
                    total_time=86400.0,
                    time_step=3600.0,
                ),
            )

    def test_material_rejects_negative_youngs_modulus(self):
        from pydantic import ValidationError

        from src.api.schemas.simulation import MaterialProperties

        with pytest.raises(ValidationError):
            MaterialProperties(
                youngs_modulus=-1.0,
                poisson_ratio=0.2,
                permeability=1.9e-13,
                biot_coefficient=0.79,
                porosity=0.19,
            )

    def test_material_rejects_invalid_poisson(self):
        from pydantic import ValidationError

        from src.api.schemas.simulation import MaterialProperties

        with pytest.raises(ValidationError):
            MaterialProperties(
                youngs_modulus=14.4e9,
                poisson_ratio=0.5,
                permeability=1.9e-13,
                biot_coefficient=0.79,
                porosity=0.19,
            )

    def test_simulation_status_enum_values(self):
        from src.api.schemas.simulation import SimulationStatus

        assert SimulationStatus.DRAFT == "draft"
        assert SimulationStatus.RUNNING == "running"
        assert SimulationStatus.COMPLETED == "completed"
        assert SimulationStatus.FAILED == "failed"
        assert SimulationStatus.CANCELLED == "cancelled"
