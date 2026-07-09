"""Unit tests for the in-process EventBus (no Redis, no external infra).

Covers handler registration, async dispatch, error isolation between
handlers, unsubscribe, global handlers, ordered multi-publish, the Redis
publishing path (against a mock client), and event replay from a fake
event store.
"""

from __future__ import annotations

import json
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from src.shared.event_bus import EventBus
from src.simulation.domain.events import (
    SIMULATION_EVENT_REGISTRY,
    SimulationCompleted,
    SimulationCreated,
    SimulationStarted,
)


@pytest.fixture()
def bus() -> EventBus:
    return EventBus()


def _collector(received: list):
    async def handler(event):
        received.append(event)

    return handler


class TestSubscribePublish:
    async def test_publish_dispatches_to_subscribed_handler(self, bus):
        received: list = []
        bus.subscribe(SimulationCompleted, _collector(received))

        event = SimulationCompleted(simulation_id=uuid.uuid4(), elapsed_seconds=1.5)
        await bus.publish(event)

        assert received == [event]

    async def test_subscribe_by_string_event_name(self, bus):
        received: list = []
        bus.subscribe("SimulationStarted", _collector(received))

        event = SimulationStarted(simulation_id=uuid.uuid4())
        await bus.publish(event)

        assert received == [event]

    async def test_multiple_handlers_all_invoked(self, bus):
        received_a: list = []
        received_b: list = []
        bus.subscribe(SimulationCompleted, _collector(received_a))
        bus.subscribe(SimulationCompleted, _collector(received_b))

        event = SimulationCompleted(simulation_id=uuid.uuid4())
        await bus.publish(event)

        assert received_a == [event]
        assert received_b == [event]

    async def test_handler_only_receives_matching_event_type(self, bus):
        received: list = []
        bus.subscribe(SimulationCompleted, _collector(received))

        await bus.publish(SimulationStarted(simulation_id=uuid.uuid4()))

        assert received == []

    async def test_publish_without_handlers_does_not_raise(self, bus):
        await bus.publish(SimulationCreated(simulation_id=uuid.uuid4()))

    async def test_subscribe_all_receives_every_event(self, bus):
        received: list = []
        bus.subscribe_all(_collector(received))

        started = SimulationStarted(simulation_id=uuid.uuid4())
        completed = SimulationCompleted(simulation_id=uuid.uuid4())
        await bus.publish(started)
        await bus.publish(completed)

        assert received == [started, completed]


class TestErrorIsolation:
    async def test_failing_handler_does_not_break_dispatch(self, bus):
        received: list = []

        async def broken_handler(event):
            raise RuntimeError("handler exploded")

        bus.subscribe(SimulationCompleted, broken_handler)
        bus.subscribe(SimulationCompleted, _collector(received))

        event = SimulationCompleted(simulation_id=uuid.uuid4())
        # Must not propagate the handler error to the publisher.
        await bus.publish(event)

        assert received == [event]

    async def test_failing_handler_error_is_swallowed_when_alone(self, bus):
        async def broken_handler(event):
            raise ValueError("boom")

        bus.subscribe(SimulationCompleted, broken_handler)
        await bus.publish(SimulationCompleted(simulation_id=uuid.uuid4()))


class TestUnsubscribe:
    async def test_unsubscribe_removes_handler(self, bus):
        received: list = []
        handler = _collector(received)
        bus.subscribe(SimulationCompleted, handler)
        bus.unsubscribe(SimulationCompleted, handler)

        await bus.publish(SimulationCompleted(simulation_id=uuid.uuid4()))

        assert received == []

    async def test_unsubscribe_unknown_handler_is_noop(self, bus):
        async def never_registered(event):  # pragma: no cover - never invoked
            pass

        bus.unsubscribe(SimulationCompleted, never_registered)


class TestPublishMany:
    async def test_publish_many_dispatches_in_order(self, bus):
        received: list = []
        bus.subscribe_all(_collector(received))

        events = [
            SimulationCreated(simulation_id=uuid.uuid4()),
            SimulationStarted(simulation_id=uuid.uuid4()),
            SimulationCompleted(simulation_id=uuid.uuid4()),
        ]
        await bus.publish_many(events)

        assert received == events


class TestRedisPublishing:
    async def test_publish_forwards_event_to_redis_channel(self):
        redis = MagicMock()
        redis.publish = AsyncMock(return_value=1)
        bus = EventBus(redis_client=redis)

        sim_id = uuid.uuid4()
        event = SimulationCompleted(simulation_id=sim_id, elapsed_seconds=2.0)
        await bus.publish(event)

        redis.publish.assert_awaited_once()
        channel, payload = redis.publish.await_args.args
        assert channel == "domain_events:SimulationCompleted"
        data = json.loads(payload)
        assert data["simulation_id"] == str(sim_id)
        assert data["elapsed_seconds"] == 2.0

    async def test_redis_failure_does_not_break_local_dispatch(self):
        redis = MagicMock()
        redis.publish = AsyncMock(side_effect=ConnectionError("redis down"))
        bus = EventBus(redis_client=redis)

        received: list = []
        bus.subscribe(SimulationCompleted, _collector(received))

        event = SimulationCompleted(simulation_id=uuid.uuid4())
        await bus.publish(event)

        assert received == [event]

    async def test_without_redis_client_no_redis_publish_attempted(self, bus):
        # The default bus has no Redis client; publishing must be local only.
        await bus.publish(SimulationCompleted(simulation_id=uuid.uuid4()))
        assert bus._redis is None


class _FakeEventStore:
    """Minimal in-memory stand-in exposing the EventStore read API."""

    def __init__(self, stored_events):
        self._events = stored_events

    async def load_stream(self, aggregate_id):
        return [e for e in self._events if e.aggregate_id == str(aggregate_id)]

    async def load_global_stream(self, *, after_id: int = 0, limit: int = 1000):
        return self._events[:limit]


def _stored(event, aggregate_id, version):
    return SimpleNamespace(
        id=version,
        aggregate_id=str(aggregate_id),
        aggregate_type="Simulation",
        event_type=type(event).__name__,
        event_data=event.to_dict(),
        metadata={},
        created_at=event.timestamp,
        version=version,
    )


class TestReplay:
    async def test_replay_dispatches_typed_events_from_registry(self, bus):
        sim_id = uuid.uuid4()
        created = SimulationCreated(simulation_id=sim_id)
        completed = SimulationCompleted(simulation_id=sim_id, elapsed_seconds=9.0)
        store = _FakeEventStore(
            [_stored(created, sim_id, 1), _stored(completed, sim_id, 2)]
        )

        received: list = []
        bus.subscribe_all(_collector(received))

        count = await bus.replay(
            store, sim_id, event_registry=SIMULATION_EVENT_REGISTRY
        )

        assert count == 2
        assert [type(e).__name__ for e in received] == [
            "SimulationCreated",
            "SimulationCompleted",
        ]
        assert received[0].simulation_id == sim_id
        assert received[1].elapsed_seconds == 9.0

    async def test_replay_unknown_event_type_dispatches_raw(self, bus):
        sim_id = uuid.uuid4()
        stored = SimpleNamespace(
            id=1,
            aggregate_id=str(sim_id),
            aggregate_type="Simulation",
            event_type="LegacyEvent",
            event_data={"foo": "bar"},
            metadata={},
            created_at=None,
            version=1,
        )
        store = _FakeEventStore([stored])

        received: list = []
        bus.subscribe("LegacyEvent", _collector(received))

        count = await bus.replay(store, sim_id)

        assert count == 1
        assert received == [stored]

    async def test_replay_global_stream_when_no_aggregate_given(self, bus):
        sim_id = uuid.uuid4()
        event = SimulationStarted(simulation_id=sim_id)
        store = _FakeEventStore([_stored(event, sim_id, 1)])

        received: list = []
        bus.subscribe_all(_collector(received))

        count = await bus.replay(store, event_registry=SIMULATION_EVENT_REGISTRY)

        assert count == 1
        assert isinstance(received[0], SimulationStarted)
