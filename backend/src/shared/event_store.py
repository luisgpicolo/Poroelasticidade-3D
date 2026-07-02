"""PostgreSQL-backed Event Store with async SQLAlchemy.

Provides append-only storage of domain events, optimistic concurrency
control via a per-aggregate version field, and stream reading by
aggregate ID or global ordering.

Usage::

    store = EventStore(session_factory)
    await store.append(
        aggregate_id=sim_id,
        aggregate_type="Simulation",
        events=[SimulationCreated(...)],
        expected_version=0,
    )
    events = await store.load_stream(sim_id)
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    DateTime,
    Index,
    Integer,
    String,
    Text,
    select,
)
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Mapped, mapped_column

from src.shared.database import Base

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# ORM model
# ---------------------------------------------------------------------------

class DomainEventModel(Base):
    """SQLAlchemy ORM model for the ``domain_events`` table.

    The table is append-only. Events are never updated or deleted.
    """

    __tablename__ = "domain_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    aggregate_id: Mapped[str] = mapped_column(
        String(36), nullable=False, index=True,
    )
    aggregate_type: Mapped[str] = mapped_column(String(128), nullable=False)
    event_type: Mapped[str] = mapped_column(String(256), nullable=False)
    event_data: Mapped[str] = mapped_column(Text, nullable=False)  # JSON
    metadata_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")  # JSON
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)

    __table_args__ = (
        # Unique constraint to enforce optimistic concurrency:
        # only one event per (aggregate_id, version) pair.
        Index(
            "uq_aggregate_version",
            "aggregate_id",
            "version",
            unique=True,
        ),
        # Index for global stream ordering
        Index("ix_domain_events_created_at", "created_at"),
    )

    def __repr__(self) -> str:
        return (
            f"<DomainEventModel(id={self.id}, aggregate_id={self.aggregate_id}, "
            f"event_type={self.event_type}, version={self.version})>"
        )


# ---------------------------------------------------------------------------
# Exceptions
# ---------------------------------------------------------------------------

class ConcurrencyError(Exception):
    """Raised when an optimistic concurrency conflict is detected.

    This happens when two writers try to append events to the same
    aggregate stream at the same version.
    """

    def __init__(self, aggregate_id: str, expected_version: int) -> None:
        self.aggregate_id = aggregate_id
        self.expected_version = expected_version
        super().__init__(
            f"Concurrency conflict for aggregate {aggregate_id}: "
            f"expected version {expected_version}"
        )


# ---------------------------------------------------------------------------
# Stored event DTO
# ---------------------------------------------------------------------------

class StoredEvent:
    """Read-only representation of an event retrieved from the store.

    Attributes:
        id: Auto-incremented global event ID.
        aggregate_id: UUID of the owning aggregate.
        aggregate_type: Type name of the aggregate (e.g. "Simulation").
        event_type: Fully-qualified event class name.
        event_data: Deserialised event payload dictionary.
        metadata: Deserialised metadata dictionary.
        created_at: UTC timestamp when the event was stored.
        version: Per-aggregate version number.
    """

    __slots__ = (
        "id",
        "aggregate_id",
        "aggregate_type",
        "event_type",
        "event_data",
        "metadata",
        "created_at",
        "version",
    )

    def __init__(
        self,
        *,
        id: int,
        aggregate_id: str,
        aggregate_type: str,
        event_type: str,
        event_data: dict[str, Any],
        metadata: dict[str, Any],
        created_at: datetime,
        version: int,
    ) -> None:
        self.id = id
        self.aggregate_id = aggregate_id
        self.aggregate_type = aggregate_type
        self.event_type = event_type
        self.event_data = event_data
        self.metadata = metadata
        self.created_at = created_at
        self.version = version

    def __repr__(self) -> str:
        return (
            f"<StoredEvent(id={self.id}, event_type={self.event_type}, "
            f"aggregate_id={self.aggregate_id}, version={self.version})>"
        )


# ---------------------------------------------------------------------------
# Event Store
# ---------------------------------------------------------------------------

class EventStore:
    """PostgreSQL-backed, append-only event store with optimistic concurrency.

    Args:
        session_factory: An async SQLAlchemy session factory.
    """

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory

    # -- Write path ----------------------------------------------------------

    async def append(
        self,
        aggregate_id: uuid.UUID | str,
        aggregate_type: str,
        events: list[Any],
        expected_version: int,
        metadata: dict[str, Any] | None = None,
    ) -> int:
        """Append one or more events to an aggregate stream.

        Uses optimistic concurrency control: the caller must provide the
        ``expected_version`` — the current highest version for this aggregate.
        If another writer has already written at that version, a
        ``ConcurrencyError`` is raised.

        Args:
            aggregate_id: UUID of the aggregate root.
            aggregate_type: Type name (e.g. "Simulation", "SurrogateModel").
            events: List of domain event objects with ``to_dict()`` and
                    ``event_type`` attributes.
            expected_version: The version the caller believes is current.
            metadata: Optional metadata attached to all events in this batch.

        Returns:
            The new version number after all events have been appended.

        Raises:
            ConcurrencyError: If the expected version does not match.
            ValueError: If the events list is empty.
        """
        if not events:
            raise ValueError("Cannot append an empty list of events")

        agg_id_str = str(aggregate_id)
        meta_json = json.dumps(metadata or {}, default=str)

        async with self._session_factory() as session:
            async with session.begin():
                # Verify expected version matches current stream head
                current_version = await self._get_current_version(session, agg_id_str)
                if current_version != expected_version:
                    raise ConcurrencyError(agg_id_str, expected_version)

                version = expected_version
                for event in events:
                    version += 1
                    event_data = (
                        event.to_dict()
                        if hasattr(event, "to_dict")
                        else _default_serialise(event)
                    )
                    event_type = (
                        event.event_type
                        if hasattr(event, "event_type")
                        else type(event).__name__
                    )

                    row = DomainEventModel(
                        aggregate_id=agg_id_str,
                        aggregate_type=aggregate_type,
                        event_type=event_type,
                        event_data=json.dumps(event_data, default=str),
                        metadata_json=meta_json,
                        created_at=datetime.now(UTC),
                        version=version,
                    )
                    session.add(row)

                logger.info(
                    "Appended %d event(s) to aggregate %s (version %d -> %d)",
                    len(events),
                    agg_id_str,
                    expected_version,
                    version,
                )
                return version

    # -- Read path -----------------------------------------------------------

    async def load_stream(
        self,
        aggregate_id: uuid.UUID | str,
        *,
        after_version: int = 0,
    ) -> list[StoredEvent]:
        """Read all events for an aggregate stream, optionally after a version.

        Args:
            aggregate_id: UUID of the aggregate.
            after_version: Only return events with version > this value.
                           Defaults to 0 (return all events).

        Returns:
            List of ``StoredEvent`` objects ordered by version ascending.
        """
        agg_id_str = str(aggregate_id)

        async with self._session_factory() as session:
            stmt = (
                select(DomainEventModel)
                .where(
                    DomainEventModel.aggregate_id == agg_id_str,
                    DomainEventModel.version > after_version,
                )
                .order_by(DomainEventModel.version.asc())
            )
            result = await session.execute(stmt)
            rows = result.scalars().all()

            return [self._to_stored_event(row) for row in rows]

    async def load_global_stream(
        self,
        *,
        after_id: int = 0,
        limit: int = 1000,
    ) -> list[StoredEvent]:
        """Read events from the global ordered stream.

        Events are ordered by their auto-incremented ``id`` which
        corresponds to insertion order (and thus ``created_at`` order).

        Args:
            after_id: Only return events with id > this value.
            limit: Maximum number of events to return.

        Returns:
            List of ``StoredEvent`` objects ordered by global position.
        """
        async with self._session_factory() as session:
            stmt = (
                select(DomainEventModel)
                .where(DomainEventModel.id > after_id)
                .order_by(DomainEventModel.id.asc())
                .limit(limit)
            )
            result = await session.execute(stmt)
            rows = result.scalars().all()

            return [self._to_stored_event(row) for row in rows]

    async def get_current_version(
        self, aggregate_id: uuid.UUID | str
    ) -> int:
        """Return the current (highest) version for an aggregate stream.

        Returns 0 if no events exist for the aggregate.
        """
        agg_id_str = str(aggregate_id)
        async with self._session_factory() as session:
            return await self._get_current_version(session, agg_id_str)

    # -- Internal helpers ----------------------------------------------------

    @staticmethod
    async def _get_current_version(
        session: AsyncSession, aggregate_id: str
    ) -> int:
        """Query the maximum version for the given aggregate within a session."""
        from sqlalchemy import func

        stmt = select(func.coalesce(func.max(DomainEventModel.version), 0)).where(
            DomainEventModel.aggregate_id == aggregate_id
        )
        result = await session.execute(stmt)
        return result.scalar_one()

    @staticmethod
    def _to_stored_event(row: DomainEventModel) -> StoredEvent:
        """Convert an ORM row to a ``StoredEvent`` DTO."""
        return StoredEvent(
            id=row.id,
            aggregate_id=row.aggregate_id,
            aggregate_type=row.aggregate_type,
            event_type=row.event_type,
            event_data=json.loads(row.event_data),
            metadata=json.loads(row.metadata_json),
            created_at=row.created_at,
            version=row.version,
        )


# ---------------------------------------------------------------------------
# Fallback serialisation
# ---------------------------------------------------------------------------

def _default_serialise(event: Any) -> dict[str, Any]:
    """Best-effort serialisation for events without ``to_dict``."""
    from dataclasses import asdict, fields

    try:
        data = asdict(event)
    except TypeError:
        data = {}
        for f in fields(event):
            val = getattr(event, f.name)
            if isinstance(val, uuid.UUID):
                val = str(val)
            elif isinstance(val, datetime):
                val = val.isoformat()
            data[f.name] = val
    return data
