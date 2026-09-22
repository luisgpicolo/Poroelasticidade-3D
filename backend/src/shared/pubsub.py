"""Redis Pub/Sub integration for cross-process real-time communication.

Provides helpers to publish simulation events to Redis channels and
subscribe to channels for forwarding messages to WebSocket clients.

Channel naming convention:
    - ``sim:{simulation_id}:progress`` -- solver progress updates
    - ``sim:{simulation_id}:fields``   -- field data snapshots
    - ``notifications``                -- system-wide broadcast notifications
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from enum import Enum
from typing import Any, cast

import redis.asyncio as aioredis

from src.shared.config import get_settings

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Channel helpers
# ---------------------------------------------------------------------------

NOTIFICATION_CHANNEL = "notifications"


def progress_channel(simulation_id: str) -> str:
    """Return the Redis channel name for simulation progress updates."""
    return f"sim:{simulation_id}:progress"


def fields_channel(simulation_id: str) -> str:
    """Return the Redis channel name for simulation field data."""
    return f"sim:{simulation_id}:fields"


# ---------------------------------------------------------------------------
# Message types
# ---------------------------------------------------------------------------


class MessageType(str, Enum):
    """Enumeration of pub/sub message types."""

    PROGRESS = "progress"
    FIELD_DATA = "field_data"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
    NOTIFICATION = "notification"
    HEARTBEAT = "heartbeat"


def build_message(
    msg_type: MessageType | str,
    payload: dict[str, Any],
    *,
    simulation_id: str | None = None,
) -> str:
    """Build a JSON-encoded pub/sub message with standard envelope.

    Args:
        msg_type: The message type discriminator.
        payload: Arbitrary payload data.
        simulation_id: Optional simulation UUID to include in the envelope.

    Returns:
        JSON string ready for publishing.
    """
    envelope: dict[str, Any] = {
        # ``MessageType`` is a ``(str, Enum)``: ``str(MessageType.HEARTBEAT)``
        # renders as "MessageType.HEARTBEAT" on Python 3.11, which clients
        # cannot match against the plain status strings published elsewhere
        # ("STARTED", "COMPLETED"). Always emit the enum *value*.
        "type": getattr(msg_type, "value", msg_type),
        "payload": payload,
        "timestamp": datetime.now(UTC).isoformat(),
    }
    if simulation_id is not None:
        envelope["simulation_id"] = simulation_id
    return json.dumps(envelope, default=str)


# ---------------------------------------------------------------------------
# Async Redis pub/sub client
# ---------------------------------------------------------------------------

_redis_client: aioredis.Redis | None = None


async def get_pubsub_redis() -> aioredis.Redis:
    """Return a shared async Redis client for pub/sub operations.

    Creates the client lazily on first call.
    """
    global _redis_client  # noqa: PLW0603
    if _redis_client is None:
        settings = get_settings()
        _redis_client = aioredis.from_url(
            settings.redis.url,
            decode_responses=True,
        )
    return _redis_client


async def close_pubsub_redis() -> None:
    """Close the shared async Redis client."""
    global _redis_client  # noqa: PLW0603
    if _redis_client is not None:
        await _redis_client.aclose()
        _redis_client = None
        logger.info("Pub/Sub Redis connection closed")


# ---------------------------------------------------------------------------
# Publish helpers (async)
# ---------------------------------------------------------------------------


async def publish(channel: str, message: str) -> int:
    """Publish a pre-encoded message to a Redis channel.

    Args:
        channel: Target channel name.
        message: JSON-encoded message string.

    Returns:
        Number of subscribers that received the message.
    """
    client = await get_pubsub_redis()
    count: int = await client.publish(channel, message)
    logger.debug("Published to %s (%d receivers)", channel, count)
    return count


async def publish_progress(
    simulation_id: str,
    *,
    step: int,
    total_steps: int,
    time: float,
    residual: float,
    status: str = "RUNNING",
) -> int:
    """Convenience wrapper to publish a progress update.

    Args:
        simulation_id: UUID of the simulation.
        step: Current step index (0-based).
        total_steps: Total number of steps.
        time: Current physical time [s].
        residual: Convergence residual norm.
        status: Simulation status string.

    Returns:
        Number of subscribers that received the message.
    """
    msg = build_message(
        MessageType.PROGRESS,
        {
            "step": step,
            "total_steps": total_steps,
            "time": time,
            "residual": residual,
            "progress": step / max(total_steps, 1),
            "status": status,
        },
        simulation_id=simulation_id,
    )
    return await publish(progress_channel(simulation_id), msg)


async def publish_field_data(
    simulation_id: str,
    *,
    step: int,
    time: float,
    displacement: dict[str, Any] | None = None,
    pressure: dict[str, Any] | None = None,
    von_mises: dict[str, Any] | None = None,
) -> int:
    """Publish a field data snapshot to the fields channel.

    Args:
        simulation_id: UUID of the simulation.
        step: Time step index.
        time: Physical time [s].
        displacement: Displacement field summary (min, max, mean, etc.).
        pressure: Pressure field summary.
        von_mises: Von Mises stress field summary.

    Returns:
        Number of subscribers that received the message.
    """
    msg = build_message(
        MessageType.FIELD_DATA,
        {
            "step": step,
            "time": time,
            "fields": {
                "displacement": displacement,
                "pressure": pressure,
                "von_mises": von_mises,
            },
        },
        simulation_id=simulation_id,
    )
    return await publish(fields_channel(simulation_id), msg)


async def publish_notification(
    notification_type: str,
    payload: dict[str, Any],
    *,
    simulation_id: str | None = None,
) -> int:
    """Broadcast a system notification.

    Args:
        notification_type: Sub-type (e.g. ``simulation_complete``, ``error``).
        payload: Notification payload.
        simulation_id: Optional simulation UUID.

    Returns:
        Number of subscribers that received the message.
    """
    msg = build_message(
        MessageType.NOTIFICATION,
        {"notification_type": notification_type, **payload},
        simulation_id=simulation_id,
    )
    return await publish(NOTIFICATION_CHANNEL, msg)


# ---------------------------------------------------------------------------
# Subscribe helpers (async iterator)
# ---------------------------------------------------------------------------


async def subscribe(channel: str) -> AsyncIterator[str]:
    """Subscribe to a Redis channel and yield messages as they arrive.

    Yields:
        JSON-encoded message strings.
    """
    client = await get_pubsub_redis()
    pubsub = client.pubsub()
    await pubsub.subscribe(channel)
    logger.info("Subscribed to Redis channel: %s", channel)

    try:
        async for message in pubsub.listen():
            if message["type"] == "message":
                yield message["data"]
    finally:
        await pubsub.unsubscribe(channel)
        await pubsub.aclose()
        logger.info("Unsubscribed from Redis channel: %s", channel)


# ---------------------------------------------------------------------------
# Synchronous publish helpers (for Celery tasks)
# ---------------------------------------------------------------------------


def publish_sync(
    redis_url: str,
    channel: str,
    message: str,
) -> int:
    """Publish a message synchronously using a blocking Redis client.

    Intended for use inside Celery tasks or other synchronous contexts.

    Args:
        redis_url: Redis connection URL.
        channel: Target channel name.
        message: JSON-encoded message string.

    Returns:
        Number of subscribers that received the message.
    """
    import redis as sync_redis

    client = sync_redis.Redis.from_url(redis_url, decode_responses=True)
    try:
        count = cast(int, client.publish(channel, message))
        return count
    finally:
        client.close()
