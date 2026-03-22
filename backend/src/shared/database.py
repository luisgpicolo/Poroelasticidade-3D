"""SQLAlchemy async engine, session factory, and declarative base."""

from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from src.shared.config import get_settings


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


def create_engine(*, url: str | None = None, echo: bool | None = None):
    """Create an async SQLAlchemy engine.

    Falls back to values from AppSettings when arguments are omitted.
    """
    settings = get_settings()
    return create_async_engine(
        url or settings.db.async_url,
        echo=echo if echo is not None else settings.db.echo,
        pool_pre_ping=True,
    )


def create_session_factory(
    *, url: str | None = None, echo: bool | None = None
) -> async_sessionmaker[AsyncSession]:
    """Return a configured async session maker bound to an engine."""
    engine = create_engine(url=url, echo=echo)
    return async_sessionmaker(engine, expire_on_commit=False)


# Default session factory (lazy — only instantiated at import time with env config).
_session_factory: async_sessionmaker[AsyncSession] | None = None


def _get_session_factory() -> async_sessionmaker[AsyncSession]:
    global _session_factory  # noqa: PLW0603
    if _session_factory is None:
        _session_factory = create_session_factory()
    return _session_factory


_engine = None


async def get_pool():
    """Return the async engine, creating it if needed."""
    global _engine
    if _engine is None:
        _engine = create_engine()
    return _engine


async def init_pool():
    """Alias for get_pool — used during startup."""
    return await get_pool()


async def close_pool():
    """Dispose the async engine and release all connections."""
    global _engine
    if _engine is not None:
        await _engine.dispose()
        _engine = None


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency that yields an async database session.

    Usage::

        @router.get("/users")
        async def list_users(session: AsyncSession = Depends(get_session)):
            ...
    """
    factory = _get_session_factory()
    async with factory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
