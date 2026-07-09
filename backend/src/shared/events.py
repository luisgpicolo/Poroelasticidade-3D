"""Shared kernel: base domain event and serialisation helpers.

This module hosts the ``DomainEvent`` base class shared by all bounded
contexts (simulation, analytics, visualization, user_management). Keeping
the base class in ``src.shared`` removes the accidental dependency the
other contexts previously had on ``src.simulation.domain.events``, so the
four contexts communicate exclusively through domain events and the
published language in ``src.shared.contracts`` (TCC architectural
validation criterion).

Only genuinely context-agnostic building blocks belong here:

- ``DomainEvent``: frozen dataclass base with ``event_id`` / ``timestamp``
  and the ``to_dict`` / ``from_dict`` round-trip used by the Event Store.
- ``EventRegistry``: type alias for the per-context deserialisation
  registries (name -> event class).
- ``merge_registries``: helper to combine per-context registries when a
  consumer (e.g. the Redis subscriber) needs to deserialise events from
  several contexts.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any

# ---------------------------------------------------------------------------
# Base event
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class DomainEvent:
    """Base class for all domain events.

    Provides a common structure with ``event_id``, ``timestamp``, and
    serialisation helpers used by the Event Store.
    """

    event_id: uuid.UUID = field(default_factory=uuid.uuid4)
    timestamp: datetime = field(default_factory=lambda: datetime.now(UTC))

    def to_dict(self) -> dict[str, Any]:
        """Serialise the event to a JSON-compatible dictionary."""
        data = asdict(self)
        # Convert non-serialisable types
        for key, value in data.items():
            if isinstance(value, uuid.UUID):
                data[key] = str(value)
            elif isinstance(value, datetime):
                data[key] = value.isoformat()
        return data

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DomainEvent:
        """Reconstruct an event from a dictionary.

        Sub-classes should override this if they contain complex nested types.
        """
        converted = dict(data)
        # Attempt UUID conversion for fields ending with ``_id``
        for key in list(converted.keys()):
            if key.endswith("_id") and isinstance(converted[key], str):
                try:
                    converted[key] = uuid.UUID(converted[key])
                except ValueError:
                    pass
            if key == "timestamp" and isinstance(converted[key], str):
                converted[key] = datetime.fromisoformat(converted[key])
        return cls(**converted)

    @property
    def event_type(self) -> str:
        """Return the fully-qualified event type name."""
        return self.__class__.__name__


# ---------------------------------------------------------------------------
# Registry helpers
# ---------------------------------------------------------------------------

# Mapping of event type name -> event class, used for deserialisation
# (Event Store replay and Redis pub/sub consumption).
EventRegistry = dict[str, type[DomainEvent]]


def merge_registries(*registries: EventRegistry) -> EventRegistry:
    """Combine several per-context event registries into one.

    Later registries win on (unexpected) name collisions.

    Args:
        *registries: Any number of per-context event registries.

    Returns:
        A single merged registry.
    """
    merged: EventRegistry = {}
    for registry in registries:
        merged.update(registry)
    return merged
