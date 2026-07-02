"""Alembic environment configuration with sync psycopg2 support."""

from __future__ import annotations

import os
from logging.config import fileConfig

from sqlalchemy import create_engine, pool
from sqlalchemy.engine import Connection

from alembic import context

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
# Strip async driver prefix if present (alembic uses sync psycopg2 connections)
url = url.replace("+asyncpg", "")
config.set_main_option("sqlalchemy.url", url)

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


def run_migrations_online() -> None:
    """Run migrations in 'online' mode with a sync engine (psycopg2)."""
    connectable = create_engine(
        config.get_main_option("sqlalchemy.url"),
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        do_run_migrations(connection)

    connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
