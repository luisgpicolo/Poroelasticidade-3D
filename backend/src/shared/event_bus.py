"""In-process event bus with async dispatch and Redis pub/sub integration.

The ``EventBus`` provides:

- Handler registration by event type
- Async event dispatching to all registered handlers
- Event replay from an ``EventStore``
- Cross-process event publishing via Redis pub/sub

Usage::

    bus = EventBus()
    bus.subscribe(SimulationCompleted, on_simulation_completed)
    await bus.publish(SimulationCompleted(simulation_id=...))
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from collections.abc import Callable, Coroutine
from typing import Any

from src.simulation.domain.events import DomainEvent

logger = logging.getLogger(__name__)

# Type alias for async event handlers
EventHandler = Callable[[DomainEvent], Coroutine[Any, Any, None]]


class EventBus:
    """In-process async event dispatcher with optional Redis integration.

    Handlers are registered per event type. When an event is published,
    all matching handlers are invoked concurrently. Errors in individual
    handlers are logged but do not prevent other handlers from executing.

    Args:
        redis_client: Optional async Redis client for cross-process pub/sub.
        redis_channel_prefix: Prefix for Redis channel names.
    """

    def __init__(
        self,
        *,
        redis_client: Any | None = None,
        redis_channel_prefix: str = "domain_events",
    ) -> None:
        self._handlers: dict[str, list[EventHandler]] = defaultdict(list)
        self._global_handlers: list[EventHandler] = []
        self._redis = redis_client
        self._redis_prefix = redis_channel_prefix

    # -- Registration --------------------------------------------------------

    def subscribe(
        self,
        event_type: type[DomainEvent] | str,
        handler: EventHandler,
    ) -> None:
        """Register a handler for a specific event type.

        Args:
            event_type: The event class or its string name.
            handler: An async callable that accepts a single ``DomainEvent``.
        """
        key = event_type if isinstance(event_type, str) else event_type.__name__
        self._handlers[key].append(handler)
        logger.debug("Subscribed handler %s to event %s", handler.__name__, key)

    def subscribe_all(self, handler: EventHandler) -> None:
        """Register a handler that receives *all* events.

        Useful for logging, metrics, or projecting read models.

        Args:
            handler: An async callable that accepts a single ``DomainEvent``.
        """
        self._global_handlers.append(handler)
        logger.debug("Subscribed global handler %s", handler.__name__)

    def unsubscribe(
        self,
        event_type: type[DomainEvent] | str,
        handler: EventHandler,
    ) -> None:
        """Remove a previously registered handler.

        Silently does nothing if the handler was not registered.

        Args:
            event_type: The event class or its string name.
            handler: The handler to remove.
        """
        key = event_type if isinstance(event_type, str) else event_type.__name__
        try:
            self._handlers[key].remove(handler)
        except ValueError:
            pass

    # -- Publishing ----------------------------------------------------------

    async def publish(self, event: DomainEvent) -> None:
        """Dispatch an event to all registered handlers.

        Handlers are invoked concurrently via ``asyncio.gather``.
        Errors in individual handlers are caught and logged.

        If a Redis client is configured, the event is also published
        to a Redis channel for cross-process consumption.

        Args:
            event: The domain event to dispatch.
        """
        event_name = type(event).__name__
        handlers = list(self._handlers.get(event_name, []))
        handlers.extend(self._global_handlers)

        if not handlers:
            logger.debug("No handlers for event %s", event_name)
        else:
            tasks = [self._safe_invoke(h, event) for h in handlers]
            await asyncio.gather(*tasks)

        # Publish to Redis for cross-process consumers
        if self._redis is not None:
            await self._publish_to_redis(event)

    async def publish_many(self, events: list[DomainEvent]) -> None:
        """Dispatch multiple events in order.

        Args:
            events: List of domain events to dispatch sequentially.
        """
        for event in events:
            await self.publish(event)

    # -- Replay --------------------------------------------------------------

    async def replay(
        self,
        event_store: Any,
        aggregate_id: Any | None = None,
        *,
        event_registry: dict[str, type[DomainEvent]] | None = None,
    ) -> int:
        """Replay events from an EventStore, dispatching each to handlers.

        This is useful for rebuilding read models or projections.

        Args:
            event_store: An ``EventStore`` instance.
            aggregate_id: If provided, replay only events for this aggregate.
                          Otherwise replay the global stream.
            event_registry: Mapping from event type names to event classes.
                            Used to reconstruct typed events from stored data.

        Returns:
            The number of events replayed.
        """
        if aggregate_id is not None:
            stored_events = await event_store.load_stream(aggregate_id)
        else:
            stored_events = await event_store.load_global_stream(limit=100_000)

        count = 0
        for stored in stored_events:
            event: DomainEvent | None = None

            # Try to reconstruct the typed event
            if event_registry and stored.event_type in event_registry:
                event_cls = event_registry[stored.event_type]
                try:
                    event = event_cls.from_dict(stored.event_data)
                except Exception:
                    logger.warning(
                        "Failed to deserialise event %s, dispatching raw",
                        stored.event_type,
                    )

            if event is not None:
                await self.publish(event)
            else:
                # Dispatch using the event_type string for handlers registered by name
                handlers = list(self._handlers.get(stored.event_type, []))
                handlers.extend(self._global_handlers)
                for handler in handlers:
                    await self._safe_invoke_raw(handler, stored)

            count += 1

        logger.info("Replayed %d events", count)
        return count

    # -- Redis integration ---------------------------------------------------

    async def _publish_to_redis(self, event: DomainEvent) -> None:
        """Publish an event to a Redis pub/sub channel.

        Channel name is ``{prefix}:{event_type}``.
        """
        if self._redis is None:
            return
        try:
            channel = f"{self._redis_prefix}:{type(event).__name__}"
            payload = json.dumps(event.to_dict(), default=str)
            await self._redis.publish(channel, payload)
            logger.debug("Published event %s to Redis channel %s", type(event).__name__, channel)
        except Exception:
            logger.exception("Failed to publish event to Redis")

    async def start_redis_subscriber(
        self,
        event_types: list[str] | None = None,
        event_registry: dict[str, type[DomainEvent]] | None = None,
    ) -> None:
        """Subscribe to Redis channels and dispatch received events.

        This runs indefinitely and should be launched as a background task.

        Args:
            event_types: List of event type names to subscribe to.
                         If None, subscribes to the wildcard pattern.
            event_registry: Mapping from event type names to classes.
        """
        if self._redis is None:
            raise RuntimeError("Redis client not configured on EventBus")

        pubsub = self._redis.pubsub()

        if event_types:
            channels = [f"{self._redis_prefix}:{et}" for et in event_types]
            await pubsub.subscribe(*channels)
        else:
            await pubsub.psubscribe(f"{self._redis_prefix}:*")

        logger.info("Redis subscriber started")

        try:
            async for message in pubsub.listen():
                if message["type"] not in ("message", "pmessage"):
                    continue

                try:
                    data = json.loads(message["data"])
                    channel: str = message.get("channel", "")
                    event_type_name = channel.rsplit(":", 1)[-1] if ":" in channel else ""

                    event: DomainEvent | None = None
                    if event_registry and event_type_name in event_registry:
                        event_cls = event_registry[event_type_name]
                        event = event_cls.from_dict(data)

                    if event is not None:
                        await self.publish(event)
                    else:
                        # Dispatch to string-keyed handlers
                        handlers = list(self._handlers.get(event_type_name, []))
                        handlers.extend(self._global_handlers)
                        for handler in handlers:
                            await self._safe_invoke_raw(handler, data)

                except Exception:
                    logger.exception("Error processing Redis message")
        finally:
            await pubsub.unsubscribe()
            await pubsub.aclose()

    # -- Internal helpers ----------------------------------------------------

    @staticmethod
    async def _safe_invoke(handler: EventHandler, event: DomainEvent) -> None:
        """Invoke a handler, catching and logging any exceptions."""
        try:
            await handler(event)
        except Exception:
            logger.exception(
                "Handler %s failed for event %s",
                handler.__name__,
                type(event).__name__,
            )

    @staticmethod
    async def _safe_invoke_raw(handler: EventHandler, data: Any) -> None:
        """Invoke a handler with raw data, catching exceptions."""
        try:
            await handler(data)
        except Exception:
            logger.exception("Handler %s failed for raw event data", handler.__name__)
