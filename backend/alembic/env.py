"""Alembic environment configuration with async SQLAlchemy support."""

from __future__ import annotations

import asyncio
import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

# Import Base and all ORM models so Alembic can auto-detect schema changes.
from src.shared.database import Base
from src.shared.event_store import DomainEventModel  # noqa: F401
from src.simulation.adapters.postgres_repository import SimulationModel  # noqa: F401

target_metadata = Base.metadata

config = context.config

# Build DATABASE_URL from DB_* env vars (matching config.py DatabaseSettings)
# or fall back to DATABASE_URL env var if set explicitly.
_db_host = os.getenv("DB_HOST", "localhost")
_db_port = os.getenv("DB_PORT", "5432")
_db_user = os.getenv("DB_USER", "poroelastic")
_db_password = os.getenv("DB_PASSWORD", "changeme")
_db_name = os.getenv("DB_NAME", "poroelastic3d")
_default_url = f"postgresql://{_db_user}:{_db_password}@{_db_host}:{_db_port}/{_db_name}"
url = os.getenv("DATABASE_URL", _default_url)
# Strip async driver prefix if present (alembic uses sync connections)
config.set_main_option("sqlalchemy.url", url.replace("+asyncpg", ""))

if config.config_file_name is not None:
    fileConfig(config.config_file_name)


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode.

    Generates SQL scripts without connecting to the database.
    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    """Execute migrations using the provided connection."""
    context.configure(connection=connection, target_metadata=target_metadata)

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    """Run migrations in 'online' mode with an async engine."""
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
