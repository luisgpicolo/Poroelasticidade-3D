"""FastAPI dependency injection wiring for all bounded contexts."""

from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession

from src.shared.bootstrap import get_event_bus
from src.shared.config import get_settings
from src.user_management.adapters.jwt_auth import JWTAuthAdapter
from src.user_management.adapters.keycloak_auth import KeycloakAuthAdapter
from src.user_management.adapters.postgres_users import PostgresUserRepository
from src.user_management.application.services import AuthService, UserService
from src.user_management.domain.ports import AuthPort


async def get_user_repository(
    session: AsyncSession,
) -> PostgresUserRepository:
    """Provide a UserRepositoryPort wired to PostgreSQL."""
    return PostgresUserRepository(session)


async def get_keycloak_auth_adapter(
    session: AsyncSession,
) -> AsyncGenerator[KeycloakAuthAdapter, None]:
    """Provide a KeycloakAuthAdapter wired to Keycloak and Postgres user repo.

    The application-wide EventBus (when bootstrapped) is injected so that
    JIT-provisioned accounts emit ``UserRegistered`` domain events.
    """
    settings = get_settings()
    repo = PostgresUserRepository(session)
    adapter = KeycloakAuthAdapter(
        user_repo=repo,
        settings=settings.keycloak,
        event_bus=get_event_bus(),
    )
    yield adapter


async def get_auth_service(
    session: AsyncSession,
) -> AsyncGenerator[AuthService, None]:
    """Provide an AuthService with Keycloak adapter and Postgres user repo.

    Falls back to JWT adapter if Keycloak is not configured.
    """
    settings = get_settings()
    repo = PostgresUserRepository(session)

    # Use Keycloak adapter by default; fall back to local JWT.
    auth_adapter: AuthPort
    if settings.keycloak.server_url:
        auth_adapter = KeycloakAuthAdapter(
            repo,
            settings=settings.keycloak,
            event_bus=get_event_bus(),
        )
    else:
        auth_adapter = JWTAuthAdapter(
            repo,
            secret_key=settings.auth.secret_key,
            algorithm=settings.auth.algorithm,
            access_token_expire_minutes=settings.auth.access_token_expire_minutes,
        )

    yield AuthService(auth_adapter=auth_adapter, user_repo=repo)


async def get_user_service(
    session: AsyncSession,
) -> AsyncGenerator[UserService, None]:
    """Provide a UserService wired to Postgres and the application EventBus.

    User Management domain events (``UserRegistered``, ``UserRoleAssigned``,
    ``UserDeactivated``) are published on the bus set during API bootstrap.
    """
    repo = PostgresUserRepository(session)
    yield UserService(user_repo=repo, event_bus=get_event_bus())


async def get_simulation_service():
    """Provide the SimulationService wired with the production adapters.

    The solver strategy is resolved by the SolverFactory (FEniCSx when
    installed, analytical Terzaghi otherwise, per ``solver_backend``).
    Imports are deferred so environments without the simulation stack
    (e.g. minio) fail here rather than at module import time.
    """
    from minio import Minio

    from src.shared.database import create_session_factory
    from src.simulation.adapters.mesh_repository import MinIOMeshRepository
    from src.simulation.adapters.postgres_repository import (
        PostgresSimulationRepository,
    )
    from src.simulation.adapters.results_storage import MinIOResultsStorage
    from src.simulation.adapters.solver_factory import SolverFactory
    from src.simulation.application.services import SimulationService

    settings = get_settings()
    minio_client = Minio(
        endpoint=settings.minio.endpoint,
        access_key=settings.minio.access_key,
        secret_key=settings.minio.secret_key,
        secure=settings.minio.secure,
    )
    session_factory = create_session_factory()

    yield SimulationService(
        solver=SolverFactory.create(),
        mesh_repository=MinIOMeshRepository(client=minio_client),
        results_storage=MinIOResultsStorage(client=minio_client),
        simulation_repository=PostgresSimulationRepository(session_factory),
    )


async def get_visualization_service():
    """Provide the VisualizationService.

    Placeholder -- will be wired when the visualization bounded context is
    implemented.
    """
    raise NotImplementedError("Visualization service not yet wired.")


async def get_analytics_service():
    """Provide the AnalyticsService.

    Placeholder -- will be wired when the analytics bounded context is
    implemented.
    """
    raise NotImplementedError("Analytics service not yet wired.")
