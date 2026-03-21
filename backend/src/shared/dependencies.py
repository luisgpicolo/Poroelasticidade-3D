"""FastAPI dependency injection wiring for all bounded contexts."""

from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession

from shared.config import get_settings
from shared.database import get_session
from user_management.adapters.jwt_auth import JWTAuthAdapter
from user_management.adapters.postgres_users import PostgresUserRepository
from user_management.application.services import AuthService, UserService


async def get_user_repository(
    session: AsyncSession,
) -> PostgresUserRepository:
    """Provide a UserRepositoryPort wired to PostgreSQL."""
    return PostgresUserRepository(session)


async def get_auth_service(
    session: AsyncSession,
) -> AsyncGenerator[AuthService, None]:
    """Provide an AuthService with JWT adapter and Postgres user repo."""
    settings = get_settings()
    repo = PostgresUserRepository(session)
    jwt_adapter = JWTAuthAdapter(
        repo,
        secret_key=settings.auth.secret_key,
        algorithm=settings.auth.algorithm,
        access_token_expire_minutes=settings.auth.access_token_expire_minutes,
    )
    yield AuthService(auth_adapter=jwt_adapter, user_repo=repo)


async def get_user_service(
    session: AsyncSession,
) -> AsyncGenerator[UserService, None]:
    """Provide a UserService wired to Postgres."""
    repo = PostgresUserRepository(session)
    yield UserService(user_repo=repo)


async def get_simulation_service():
    """Provide the SimulationService.

    Placeholder -- will be wired when the simulation bounded context is
    implemented.
    """
    raise NotImplementedError("Simulation service not yet wired.")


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
