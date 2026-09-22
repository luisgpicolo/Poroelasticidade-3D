"""Integration tests for API endpoints using TestClient.

Tests all API routes: CRUD simulations, health, start/stop simulation.
Uses httpx AsyncClient with ASGI transport.

NOTE: The health endpoint runs for real. The simulation endpoints run
against the real ASGI app with the CRUD service replaced by an in-memory
stub, so they assert the HTTP contract (status codes, payload shape) without
depending on a reachable, migrated database -- which is what the blanket
``xfail`` on this module used to paper over.
"""

from __future__ import annotations

import uuid

import pytest
from httpx import ASGITransport, AsyncClient

pytestmark = pytest.mark.integration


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


class _StubRepository:
    """Repository double: creation only needs ``save``."""

    async def save(self, simulation) -> None:
        self.simulation = simulation


class _StubSimulationService:
    """In-memory stand-in for ``_SimulationCRUD`` (no database involved).

    ``create`` reuses the real payload-to-domain mapping so the create contract
    is still exercised; every lookup reports "not found".
    """

    def __init__(self) -> None:
        from src.api.routers.simulations import _SimulationCRUD

        self._crud = object.__new__(_SimulationCRUD)
        self._crud._repo = _StubRepository()

    async def create(self, payload):
        return await self._crud.create(payload)

    async def list(self, **_kwargs):
        return [], 0

    async def get(self, _simulation_id):
        return None

    async def delete(self, _simulation_id):
        return False

    async def run(self, _simulation_id):
        return None

    async def cancel(self, _simulation_id):
        return None

    async def get_results(self, _simulation_id):
        return None

    async def get_step_result(self, _simulation_id, _step):
        return None


class TestSimulationsEndpoints:
    """Test CRUD simulation endpoints."""

    @pytest.fixture()
    async def client(self) -> AsyncClient:
        from src.api.main import app
        from src.api.routers.simulations import _get_simulation_service

        app.dependency_overrides[_get_simulation_service] = _StubSimulationService
        transport = ASGITransport(app=app)
        try:
            async with AsyncClient(transport=transport, base_url="http://test") as c:
                yield c
        finally:
            app.dependency_overrides.pop(_get_simulation_service, None)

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
                    "face": "bottom",
                    "field": "displacement",
                    "bc_type": "neumann",
                    "value": -1e6,
                },
                {
                    "face": "z_min",
                    "field": "pressure",
                    "bc_type": "dirichlet",
                    "value": 0.0,
                },
            ],
        }

    async def test_create_simulation(self, client: AsyncClient):
        payload = self._simulation_payload()
        response = await client.post("/api/v1/simulations/", json=payload)
        assert response.status_code == 201
        body = response.json()
        assert "id" in body
        assert body["name"] == "Test API Simulation"
        # The API contract is the lowercase ``SimulationStatus`` enum; the
        # uppercase domain value is an internal detail that used to leak here.
        assert body["status"] == "queued"

    async def test_create_simulation_rejects_an_unrunnable_time_grid(
        self, client: AsyncClient
    ):
        """Regression: time_step > total_time answered 500 after ~15 s."""
        payload = self._simulation_payload()
        payload["time"] = {"total_time": 1.0, "time_step": 5.0}
        response = await client.post("/api/v1/simulations/", json=payload)
        assert response.status_code == 422
        assert "time_step" in response.text

    async def test_create_simulation_rejects_a_mesh_above_the_budget(
        self, client: AsyncClient
    ):
        payload = self._simulation_payload()
        payload["mesh"]["divisions"] = [1000, 1000, 1000]
        response = await client.post("/api/v1/simulations/", json=payload)
        assert response.status_code == 422
        assert "cells" in response.text

    async def test_create_simulation_rejects_an_unsupported_loaded_face(
        self, client: AsyncClient
    ):
        """Regression: a traction on 'z_max' was accepted and failed later."""
        payload = self._simulation_payload()
        payload["boundary_conditions"][0]["face"] = "z_max"
        response = await client.post("/api/v1/simulations/", json=payload)
        assert response.status_code == 422
        assert "bottom" in response.text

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
            BoundaryCondition,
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
            boundary_conditions=[
                BoundaryCondition(
                    face="bottom",
                    field="displacement",
                    bc_type="neumann",
                    value=-1e6,
                )
            ],
        )
        assert payload.name == "Test Sim"
        assert payload.material.youngs_modulus == 14.4e9

    def test_simulation_create_rejects_empty_name(self):
        from pydantic import ValidationError

        from src.api.schemas.simulation import (
            BoundaryCondition,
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
                boundary_conditions=[
                    BoundaryCondition(
                        face="bottom",
                        field="displacement",
                        bc_type="neumann",
                        value=-1e6,
                    )
                ],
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
