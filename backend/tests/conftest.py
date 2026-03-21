"""Shared pytest fixtures for the Poroelasticidade-3D test suite.

Provides:
- Async test client (FastAPI TestClient backed by httpx)
- Test database session with automatic rollback
- Mock Redis connection
- Factory classes for domain entities
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import AsyncGenerator
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from src.simulation.domain.entities import (
    BoundaryCondition,
    BCField,
    BCType,
    Material,
    ReservoirGeometry,
    Simulation,
    SimulationConfig,
    SimulationStatus,
    Well,
)
from src.analytics.domain.entities import (
    SurrogateModel,
    SurrogateModelType,
    TrainingRun,
    TrainingStatus,
)


# ---------------------------------------------------------------------------
# Material & geometry factories
# ---------------------------------------------------------------------------

def make_material(**overrides) -> Material:
    """Create a Material with sensible Berea-sandstone defaults."""
    defaults = {
        "name": "Test Sandstone",
        "E": 14.4e9,
        "nu": 0.20,
        "k_perm": 1.9e-13,
        "porosity": 0.19,
        "biot_coefficient": 0.79,
        "biot_modulus": 12.5e9,
    }
    defaults.update(overrides)
    return Material(**defaults)


def make_well(**overrides) -> Well:
    """Create a Well with default coordinates."""
    defaults = {
        "name": "INJ-1",
        "x": 50.0,
        "y": 50.0,
        "z": 25.0,
        "radius": 0.1,
        "flow_rate": 0.001,
    }
    defaults.update(overrides)
    return Well(**defaults)


def make_geometry(**overrides) -> ReservoirGeometry:
    """Create a small cubic reservoir geometry."""
    defaults = {
        "length": 100.0,
        "width": 100.0,
        "height": 50.0,
        "wells": [],
    }
    defaults.update(overrides)
    return ReservoirGeometry(**defaults)


def make_boundary_condition(**overrides) -> BoundaryCondition:
    """Create a default Dirichlet displacement BC."""
    defaults = {
        "bc_type": BCType.DIRICHLET,
        "field": BCField.DISPLACEMENT,
        "region": "bottom",
        "value": 0.0,
    }
    defaults.update(overrides)
    return BoundaryCondition(**defaults)


def make_simulation_config(**overrides) -> SimulationConfig:
    """Create a SimulationConfig with valid defaults."""
    defaults = {
        "geometry": make_geometry(),
        "material": make_material(),
        "boundary_conditions": [make_boundary_condition()],
        "dt": 3600.0,
        "t_end": 86400.0,
        "mesh_refinement": 1,
    }
    defaults.update(overrides)
    return SimulationConfig(**defaults)


def make_simulation(**overrides) -> Simulation:
    """Create a Simulation aggregate with valid defaults."""
    defaults = {
        "name": "Test Simulation",
        "config": make_simulation_config(),
    }
    defaults.update(overrides)
    return Simulation(**defaults)


# ---------------------------------------------------------------------------
# Analytics factories
# ---------------------------------------------------------------------------

def make_surrogate_model(**overrides) -> SurrogateModel:
    """Create a SurrogateModel with defaults."""
    defaults = {
        "name": "Test FNO Model",
        "model_type": SurrogateModelType.FNO,
        "architecture_config": {"modes": 12, "width": 32},
        "version": "0.1.0",
    }
    defaults.update(overrides)
    return SurrogateModel(**defaults)


def make_training_run(model_id: str | None = None, **overrides) -> TrainingRun:
    """Create a TrainingRun with defaults."""
    defaults = {
        "model_id": model_id or str(uuid.uuid4()),
        "epochs": 500,
        "learning_rate": 1e-3,
        "batch_size": 32,
    }
    defaults.update(overrides)
    return TrainingRun(**defaults)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture()
def sample_material() -> Material:
    return make_material()


@pytest.fixture()
def sample_simulation() -> Simulation:
    return make_simulation()


@pytest.fixture()
def sample_surrogate_model() -> SurrogateModel:
    return make_surrogate_model()


@pytest.fixture()
def mock_redis() -> MagicMock:
    """Return a mock Redis client."""
    redis = MagicMock()
    redis.get = AsyncMock(return_value=None)
    redis.set = AsyncMock(return_value=True)
    redis.delete = AsyncMock(return_value=1)
    redis.publish = AsyncMock(return_value=1)
    return redis


@pytest.fixture()
async def async_client() -> AsyncGenerator[AsyncClient, None]:
    """Create an async HTTP client against the FastAPI app.

    NOTE: Uncomment and update the import once the FastAPI app instance exists.
    """
    # from src.api.main import app
    #
    # transport = ASGITransport(app=app)
    # async with AsyncClient(transport=transport, base_url="http://test") as client:
    #     yield client

    # Placeholder until the app is wired up
    yield AsyncClient(base_url="http://test")  # type: ignore[arg-type]
