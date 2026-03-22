"""WebSocket connection manager for real-time simulation streaming.

Tracks active WebSocket connections per simulation, handles broadcasts,
graceful disconnections, and per-client outgoing rate limiting.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from uuid import UUID

from fastapi import WebSocket

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Rate limiter
# ---------------------------------------------------------------------------

MAX_MESSAGES_PER_SECOND = 10


@dataclass
class _RateLimiter:
    """Token-bucket rate limiter for outgoing WebSocket messages."""

    max_tokens: int = MAX_MESSAGES_PER_SECOND
    tokens: float = field(init=False)
    last_refill: float = field(init=False)

    def __post_init__(self) -> None:
        self.tokens = float(self.max_tokens)
        self.last_refill = time.monotonic()

    def allow(self) -> bool:
        """Return ``True`` if a message may be sent, consuming one token."""
        now = time.monotonic()
        elapsed = now - self.last_refill
        self.tokens = min(
            self.max_tokens,
            self.tokens + elapsed * self.max_tokens,
        )
        self.last_refill = now

        if self.tokens >= 1.0:
            self.tokens -= 1.0
            return True
        return False


# ---------------------------------------------------------------------------
# Connection manager
# ---------------------------------------------------------------------------


class ConnectionManager:
    """Manages WebSocket connections grouped by simulation or topic.

    Each connection is tracked with a per-client rate limiter.  The
    manager supports broadcasting to all clients watching a specific
    simulation as well as global broadcasts (e.g. notifications).

    Thread safety: This class is designed for single-event-loop usage
    (the FastAPI event loop).  No internal locking is required.
    """

    def __init__(self) -> None:
        # simulation_id -> set of (websocket, rate_limiter)
        self._simulation_connections: dict[
            str, dict[WebSocket, _RateLimiter]
        ] = {}
        # topic -> set of (websocket, rate_limiter)  e.g. "notifications"
        self._topic_connections: dict[
            str, dict[WebSocket, _RateLimiter]
        ] = {}
        self._lock = asyncio.Lock()

    # -- Connection lifecycle ------------------------------------------------

    async def connect_simulation(
        self,
        websocket: WebSocket,
        simulation_id: str | UUID,
    ) -> None:
        """Accept a WebSocket and register it for a simulation.

        Args:
            websocket: The FastAPI WebSocket instance.
            simulation_id: UUID of the simulation to watch.
        """
        await websocket.accept()
        sid = str(simulation_id)
        async with self._lock:
            if sid not in self._simulation_connections:
                self._simulation_connections[sid] = {}
            self._simulation_connections[sid][websocket] = _RateLimiter()
        logger.info(
            "WebSocket connected for simulation %s (total: %d)",
            sid,
            len(self._simulation_connections[sid]),
        )

    async def connect_topic(
        self,
        websocket: WebSocket,
        topic: str,
    ) -> None:
        """Accept a WebSocket and register it for a broadcast topic.

        Args:
            websocket: The FastAPI WebSocket instance.
            topic: Topic name (e.g. ``"notifications"``).
        """
        await websocket.accept()
        async with self._lock:
            if topic not in self._topic_connections:
                self._topic_connections[topic] = {}
            self._topic_connections[topic][websocket] = _RateLimiter()
        logger.info(
            "WebSocket connected for topic '%s' (total: %d)",
            topic,
            len(self._topic_connections[topic]),
        )

    async def disconnect_simulation(
        self,
        websocket: WebSocket,
        simulation_id: str | UUID,
    ) -> None:
        """Remove a WebSocket from a simulation's connection set.

        Args:
            websocket: The WebSocket to remove.
            simulation_id: UUID of the simulation.
        """
        sid = str(simulation_id)
        async with self._lock:
            conns = self._simulation_connections.get(sid)
            if conns and websocket in conns:
                del conns[websocket]
                if not conns:
                    del self._simulation_connections[sid]
        logger.info("WebSocket disconnected for simulation %s", sid)

    async def disconnect_topic(
        self,
        websocket: WebSocket,
        topic: str,
    ) -> None:
        """Remove a WebSocket from a topic's connection set.

        Args:
            websocket: The WebSocket to remove.
            topic: Topic name.
        """
        async with self._lock:
            conns = self._topic_connections.get(topic)
            if conns and websocket in conns:
                del conns[websocket]
                if not conns:
                    del self._topic_connections[topic]
        logger.info("WebSocket disconnected for topic '%s'", topic)

    # -- Broadcasting --------------------------------------------------------

    async def broadcast_to_simulation(
        self,
        simulation_id: str | UUID,
        message: str,
    ) -> int:
        """Send a message to all clients watching a simulation.

        Rate limiting is applied per client: messages exceeding the
        per-client budget are silently dropped for that client.

        Args:
            simulation_id: UUID of the simulation.
            message: JSON-encoded message to send.

        Returns:
            Number of clients that actually received the message.
        """
        sid = str(simulation_id)
        async with self._lock:
            conns = self._simulation_connections.get(sid, {})
            # snapshot to avoid mutation during iteration
            snapshot = list(conns.items())

        sent = 0
        stale: list[WebSocket] = []

        for ws, limiter in snapshot:
            if not limiter.allow():
                continue
            try:
                await ws.send_text(message)
                sent += 1
            except Exception:
                stale.append(ws)

        # Clean up broken connections
        if stale:
            async with self._lock:
                conns = self._simulation_connections.get(sid, {})
                for ws in stale:
                    conns.pop(ws, None)
                if not conns and sid in self._simulation_connections:
                    del self._simulation_connections[sid]

        return sent

    async def broadcast_to_topic(
        self,
        topic: str,
        message: str,
    ) -> int:
        """Send a message to all clients subscribed to a topic.

        Args:
            topic: Topic name.
            message: JSON-encoded message to send.

        Returns:
            Number of clients that actually received the message.
        """
        async with self._lock:
            conns = self._topic_connections.get(topic, {})
            snapshot = list(conns.items())

        sent = 0
        stale: list[WebSocket] = []

        for ws, limiter in snapshot:
            if not limiter.allow():
                continue
            try:
                await ws.send_text(message)
                sent += 1
            except Exception:
                stale.append(ws)

        if stale:
            async with self._lock:
                conns = self._topic_connections.get(topic, {})
                for ws in stale:
                    conns.pop(ws, None)
                if not conns and topic in self._topic_connections:
                    del self._topic_connections[topic]

        return sent

    # -- Introspection -------------------------------------------------------

    def simulation_client_count(self, simulation_id: str | UUID) -> int:
        """Return the number of connected clients for a simulation."""
        return len(self._simulation_connections.get(str(simulation_id), {}))

    def topic_client_count(self, topic: str) -> int:
        """Return the number of connected clients for a topic."""
        return len(self._topic_connections.get(topic, {}))


# ---------------------------------------------------------------------------
# Singleton instance
# ---------------------------------------------------------------------------

manager = ConnectionManager()
"""Module-level singleton used by WebSocket route handlers."""
