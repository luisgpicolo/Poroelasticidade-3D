"""Integration tests for SQLAlchemy models with PostgreSQL.

Uses testcontainers to spin up a real PostgreSQL instance for testing
the data access layer.

NOTE: Requires testcontainers[postgres] and Docker.
"""

from __future__ import annotations

import uuid

import pytest

from tests.conftest import requires_testcontainers_pg

pytestmark = pytest.mark.integration


@pytest.mark.containers
@requires_testcontainers_pg
class TestDatabaseIntegration:
    """Test SQLAlchemy models against a real PostgreSQL instance."""

    def test_postgres_container_starts(self, postgres_url):
        """Verify the testcontainer provides a valid connection URL."""
        assert postgres_url is not None
        assert "postgresql" in postgres_url

    def test_can_connect_to_database(self, postgres_url):
        """Verify we can establish a connection to the test database."""
        try:
            from sqlalchemy import create_engine, text

            engine = create_engine(postgres_url)
            with engine.connect() as conn:
                result = conn.execute(text("SELECT 1"))
                row = result.fetchone()
                assert row[0] == 1
            engine.dispose()
        except ImportError:
            pytest.skip("sqlalchemy not installed")

    def test_can_create_tables(self, postgres_url):
        """Verify table creation works (schema migration)."""
        try:
            from sqlalchemy import Column, Float, MetaData, String, Table, create_engine
            from sqlalchemy.dialects.postgresql import UUID as PG_UUID

            engine = create_engine(postgres_url)
            metadata = MetaData()

            # Define a simple simulation table for testing
            Table(
                "simulations_test",
                metadata,
                Column("id", PG_UUID, primary_key=True),
                Column("name", String(256), nullable=False),
                Column("status", String(20), default="pending"),
                Column("progress", Float, default=0.0),
            )

            metadata.create_all(engine)

            # Verify table exists
            metadata2 = MetaData()
            metadata2.reflect(bind=engine)
            assert "simulations_test" in metadata2.tables

            # Clean up
            metadata.drop_all(engine)
            engine.dispose()
        except ImportError:
            pytest.skip("sqlalchemy not installed")

    def test_insert_and_retrieve_simulation(self, postgres_url):
        """Round-trip: insert a simulation row and read it back."""
        try:
            from sqlalchemy import Column, Float, MetaData, String, Table, create_engine
            from sqlalchemy.dialects.postgresql import UUID as PG_UUID

            engine = create_engine(postgres_url)
            metadata = MetaData()

            sims = Table(
                "simulations_roundtrip",
                metadata,
                Column("id", PG_UUID, primary_key=True),
                Column("name", String(256), nullable=False),
                Column("status", String(20), default="pending"),
                Column("progress", Float, default=0.0),
            )
            metadata.create_all(engine)

            sim_id = uuid.uuid4()
            with engine.begin() as conn:
                conn.execute(
                    sims.insert().values(
                        id=sim_id, name="Test Sim", status="pending", progress=0.0
                    )
                )

            with engine.connect() as conn:
                result = conn.execute(sims.select().where(sims.c.id == sim_id))
                row = result.fetchone()
                assert row is not None
                assert row.name == "Test Sim"
                assert row.status == "pending"

            metadata.drop_all(engine)
            engine.dispose()
        except ImportError:
            pytest.skip("sqlalchemy not installed")
