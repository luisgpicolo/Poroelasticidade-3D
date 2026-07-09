"""Shared pytest fixtures for the Poroelasticidade-3D test suite.

Provides:
- Async test client (FastAPI TestClient backed by httpx)
- Test database session with automatic rollback
- Mock Redis connection
- Factory classes for domain entities
- FEniCSx solver fixture (skip if not available)
- Testcontainer fixtures for PostgreSQL, Redis, MinIO
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncGenerator
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from src.analytics.domain.entities import (
    SurrogateModel,
    SurrogateModelType,
    TrainingRun,
)
from src.simulation.domain.entities import (
    BCField,
    BCType,
    BoundaryCondition,
    Material,
    ReservoirGeometry,
    Simulation,
    SimulationConfig,
    Well,
)

# ---------------------------------------------------------------------------
# Dependency availability flags
# ---------------------------------------------------------------------------

try:
    from dolfinx import mesh as dmesh  # noqa: F401
    from mpi4py import MPI  # noqa: F401
    HAS_FENICSX = True
except ImportError:
    HAS_FENICSX = False

try:
    from testcontainers.postgres import PostgresContainer  # noqa: F401
    HAS_TESTCONTAINERS_PG = True
except ImportError:
    HAS_TESTCONTAINERS_PG = False

try:
    from testcontainers.redis import RedisContainer  # noqa: F401
    HAS_TESTCONTAINERS_REDIS = True
except ImportError:
    HAS_TESTCONTAINERS_REDIS = False

try:
    from testcontainers.minio import MinioContainer  # noqa: F401
    HAS_TESTCONTAINERS_MINIO = True
except ImportError:
    HAS_TESTCONTAINERS_MINIO = False

try:
    import hypothesis  # noqa: F401
    HAS_HYPOTHESIS = True
except ImportError:
    HAS_HYPOTHESIS = False


def _docker_available() -> bool:
    """Return True when a Docker daemon is reachable.

    Testcontainers needs a live daemon, not just the installed package;
    without this check the container-backed tests would error out
    (instead of skipping) on machines where Docker is not running.
    """
    try:
        import docker

        client = docker.from_env()
        try:
            client.ping()
        finally:
            client.close()
        return True
    except Exception:
        return False


HAS_DOCKER = _docker_available()


# ---------------------------------------------------------------------------
# Skip markers
# ---------------------------------------------------------------------------

requires_fenicsx = pytest.mark.skipif(
    not HAS_FENICSX,
    reason="FEniCSx/DOLFINx not installed",
)

requires_testcontainers_pg = pytest.mark.skipif(
    not (HAS_TESTCONTAINERS_PG and HAS_DOCKER),
    reason="testcontainers[postgres] not installed or Docker daemon unavailable",
)

requires_testcontainers_redis = pytest.mark.skipif(
    not (HAS_TESTCONTAINERS_REDIS and HAS_DOCKER),
    reason="testcontainers[redis] not installed or Docker daemon unavailable",
)

requires_testcontainers_minio = pytest.mark.skipif(
    not (HAS_TESTCONTAINERS_MINIO and HAS_DOCKER),
    reason="testcontainers[minio] not installed or Docker daemon unavailable",
)

requires_hypothesis = pytest.mark.skipif(
    not HAS_HYPOTHESIS,
    reason="hypothesis not installed",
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
# Fixtures — basic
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
def fastapi_app():
    """Build a fresh FastAPI application instance for a single test.

    A per-test instance keeps ``dependency_overrides`` isolated between
    tests. ``ASGITransport`` never runs the lifespan, so no external
    infrastructure (PostgreSQL, Redis, MinIO) is touched; endpoints that
    require those services must override their dependencies.
    """
    from src.api.main import create_app

    return create_app()


@pytest.fixture()
async def async_client(fastapi_app) -> AsyncGenerator[AsyncClient, None]:
    """Async HTTP client bound to the real FastAPI app via ASGITransport."""
    transport = ASGITransport(app=fastapi_app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


# ---------------------------------------------------------------------------
# Fixtures — FEniCSx solver
# ---------------------------------------------------------------------------

@pytest.fixture()
def fenicsx_solver():
    """Provide a BiotSolver configured for a small Terzaghi test.

    Skipped automatically if FEniCSx is not installed.
    """
    if not HAS_FENICSX:
        pytest.skip("FEniCSx/DOLFINx not installed")

    from solver.biot_solver import BiotSolver
    from solver.material import PoroelasticMaterial

    mat = PoroelasticMaterial(
        E=1e9,
        nu=0.25,
        k=1e-14,
        alpha=1.0,
        phi=0.2,
        mu_f=1e-3,
    )

    params = {
        "material": mat,
        "geometry": {"lx": 1.0, "ly": 1.0, "lz": 1.0},
        "mesh": {"element_type": "tet4", "n_elements": [4, 4, 4]},
        "time": {"T": 1.0, "num_steps": 5, "dt": 0.2},
        "loading": {"P0": 1e6},
    }

    solver = BiotSolver(params)
    return solver


# ---------------------------------------------------------------------------
# Fixtures — Testcontainers (database, redis, minio)
# ---------------------------------------------------------------------------

@pytest.fixture(scope="session")
def postgres_url():
    """Start a PostgreSQL testcontainer and return the connection URL.

    Skipped if testcontainers[postgres] is not installed.
    """
    if not (HAS_TESTCONTAINERS_PG and HAS_DOCKER):
        pytest.skip("testcontainers[postgres] not installed or Docker daemon unavailable")

    from testcontainers.postgres import PostgresContainer

    with PostgresContainer("postgres:16-alpine") as pg:
        url = pg.get_connection_url()
        yield url


@pytest.fixture(scope="session")
def redis_url():
    """Start a Redis testcontainer and return the connection URL.

    Skipped if testcontainers[redis] is not installed.
    """
    if not (HAS_TESTCONTAINERS_REDIS and HAS_DOCKER):
        pytest.skip("testcontainers[redis] not installed or Docker daemon unavailable")

    from testcontainers.redis import RedisContainer

    with RedisContainer("redis:7-alpine") as r:
        url = f"redis://{r.get_container_host_ip()}:{r.get_exposed_port(6379)}"
        yield url


@pytest.fixture(scope="session")
def minio_url():
    """Start a MinIO testcontainer and return the endpoint URL.

    Skipped if testcontainers[minio] is not installed.
    """
    if not (HAS_TESTCONTAINERS_MINIO and HAS_DOCKER):
        pytest.skip("testcontainers[minio] not installed or Docker daemon unavailable")

    from testcontainers.minio import MinioContainer

    with MinioContainer() as m:
        config = m.get_config()
        yield config
