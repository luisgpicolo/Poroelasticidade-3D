"""WebSocket endpoints for real-time simulation progress streaming.

Provides three WebSocket routes:

- ``/ws/simulations/{simulation_id}/progress`` -- stream solver progress
- ``/ws/simulations/{simulation_id}/fields``   -- stream field data snapshots
- ``/ws/notifications``                        -- broadcast system notifications

All endpoints authenticate via a ``token`` query parameter (JWT).
Connections are kept alive with periodic heartbeat pings.
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status
from jose import JWTError, jwt

from backend.src.api.websocket_manager import manager
from backend.src.shared.config import get_settings
from backend.src.shared.pubsub import (
    NOTIFICATION_CHANNEL,
    MessageType,
    build_message,
    fields_channel,
    progress_channel,
    subscribe,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

HEARTBEAT_INTERVAL_SECONDS = 30
"""Seconds between server-initiated heartbeat pings."""


# ---------------------------------------------------------------------------
# JWT authentication helper
# ---------------------------------------------------------------------------


async def _authenticate_ws(token: str | None) -> dict | None:
    """Validate a JWT token and return its claims, or ``None`` on failure.

    Args:
        token: The raw JWT string from the ``token`` query parameter.

    Returns:
        Decoded claims dictionary, or ``None`` if validation fails.
    """
    if not token:
        return None

    settings = get_settings()
    try:
        claims: dict = jwt.decode(
            token,
            settings.auth.secret_key,
            algorithms=[settings.auth.algorithm],
        )
        if "sub" not in claims:
            return None
        return claims
    except JWTError:
        logger.warning("WebSocket JWT validation failed")
        return None


# ---------------------------------------------------------------------------
# Heartbeat helper
# ---------------------------------------------------------------------------


async def _heartbeat_loop(websocket: WebSocket) -> None:
    """Send periodic heartbeat pings to keep the connection alive.

    This coroutine runs indefinitely and should be used as a background
    task that is cancelled when the WebSocket closes.
    """
    hb_message = build_message(MessageType.HEARTBEAT, {})
    while True:
        await asyncio.sleep(HEARTBEAT_INTERVAL_SECONDS)
        try:
            await websocket.send_text(hb_message)
        except Exception:
            break


# ---------------------------------------------------------------------------
# Redis subscriber bridge
# ---------------------------------------------------------------------------


async def _bridge_redis_to_ws(
    websocket: WebSocket,
    channel: str,
    simulation_id: str | None = None,
    *,
    broadcast_key: str | None = None,
) -> None:
    """Subscribe to a Redis channel and forward messages to a WebSocket.

    Also bridges messages through the :pydata:`ConnectionManager` so that
    all connected clients receive the data.

    Args:
        websocket: The WebSocket connection to send messages through.
        channel: Redis pub/sub channel to subscribe to.
        simulation_id: If set, broadcast through the manager's simulation group.
        broadcast_key: If set, broadcast through the manager's topic group.
    """
    async for message in subscribe(channel):
        try:
            if simulation_id is not None:
                await manager.broadcast_to_simulation(simulation_id, message)
            elif broadcast_key is not None:
                await manager.broadcast_to_topic(broadcast_key, message)
            else:
                await websocket.send_text(message)
        except Exception:
            logger.debug("Failed to forward message from %s", channel)
            break


# ---------------------------------------------------------------------------
# WebSocket endpoints
# ---------------------------------------------------------------------------


@router.websocket("/ws/simulations/{simulation_id}/progress")
async def ws_simulation_progress(
    websocket: WebSocket,
    simulation_id: UUID,
    token: str | None = Query(None),
) -> None:
    """Stream simulation progress updates in real time.

    Publishes JSON frames containing step index, physical time,
    convergence residual, and overall progress percentage.

    Authentication is required via the ``token`` query parameter.

    Args:
        websocket: The WebSocket connection.
        simulation_id: UUID of the simulation to watch.
        token: JWT authentication token.
    """
    # --- Authenticate -------------------------------------------------------
    claims = await _authenticate_ws(token)
    if claims is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    sid = str(simulation_id)
    await manager.connect_simulation(websocket, sid)

    # Start heartbeat in background
    heartbeat_task = asyncio.create_task(_heartbeat_loop(websocket))
    redis_task: asyncio.Task | None = None

    try:
        # Bridge Redis -> all connected WebSocket clients for this simulation
        channel = progress_channel(sid)
        redis_task = asyncio.create_task(
            _bridge_redis_to_ws(websocket, channel, simulation_id=sid)
        )

        # Keep the connection open and handle client messages / disconnects
        while True:
            # Wait for client messages (or disconnect).  Clients may send
            # JSON commands like {"action": "ping"} but we don't require it.
            try:
                data = await websocket.receive_text()
                # Echo back a pong if client sends a ping
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "ping":
                        pong = build_message(MessageType.HEARTBEAT, {"echo": "pong"})
                        await websocket.send_text(pong)
                except (json.JSONDecodeError, TypeError):
                    pass
            except WebSocketDisconnect:
                break

    except Exception:
        logger.exception("WebSocket error for simulation progress %s", sid)
    finally:
        heartbeat_task.cancel()
        if redis_task is not None:
            redis_task.cancel()
        await manager.disconnect_simulation(websocket, sid)
        logger.info("Cleaned up progress WS for simulation %s", sid)


@router.websocket("/ws/simulations/{simulation_id}/fields")
async def ws_simulation_fields(
    websocket: WebSocket,
    simulation_id: UUID,
    token: str | None = Query(None),
) -> None:
    """Stream field data snapshots (displacement, pressure, von Mises).

    Each frame contains the field values for a completed time step.

    Authentication is required via the ``token`` query parameter.

    Args:
        websocket: The WebSocket connection.
        simulation_id: UUID of the simulation to watch.
        token: JWT authentication token.
    """
    # --- Authenticate -------------------------------------------------------
    claims = await _authenticate_ws(token)
    if claims is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    sid = str(simulation_id)
    await manager.connect_simulation(websocket, sid)

    heartbeat_task = asyncio.create_task(_heartbeat_loop(websocket))
    redis_task: asyncio.Task | None = None

    try:
        channel = fields_channel(sid)
        redis_task = asyncio.create_task(
            _bridge_redis_to_ws(websocket, channel, simulation_id=sid)
        )

        while True:
            try:
                data = await websocket.receive_text()
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "ping":
                        pong = build_message(MessageType.HEARTBEAT, {"echo": "pong"})
                        await websocket.send_text(pong)
                except (json.JSONDecodeError, TypeError):
                    pass
            except WebSocketDisconnect:
                break

    except Exception:
        logger.exception("WebSocket error for simulation fields %s", sid)
    finally:
        heartbeat_task.cancel()
        if redis_task is not None:
            redis_task.cancel()
        await manager.disconnect_simulation(websocket, sid)
        logger.info("Cleaned up fields WS for simulation %s", sid)


@router.websocket("/ws/notifications")
async def ws_notifications(
    websocket: WebSocket,
    token: str | None = Query(None),
) -> None:
    """Broadcast system-wide notifications to connected clients.

    Events include simulation completion, errors, and other system
    alerts.

    Authentication is required via the ``token`` query parameter.

    Args:
        websocket: The WebSocket connection.
        token: JWT authentication token.
    """
    # --- Authenticate -------------------------------------------------------
    claims = await _authenticate_ws(token)
    if claims is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    topic = "notifications"
    await manager.connect_topic(websocket, topic)

    heartbeat_task = asyncio.create_task(_heartbeat_loop(websocket))
    redis_task: asyncio.Task | None = None

    try:
        redis_task = asyncio.create_task(
            _bridge_redis_to_ws(
                websocket,
                NOTIFICATION_CHANNEL,
                broadcast_key=topic,
            )
        )

        while True:
            try:
                data = await websocket.receive_text()
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "ping":
                        pong = build_message(MessageType.HEARTBEAT, {"echo": "pong"})
                        await websocket.send_text(pong)
                except (json.JSONDecodeError, TypeError):
                    pass
            except WebSocketDisconnect:
                break

    except Exception:
        logger.exception("WebSocket error for notifications")
    finally:
        heartbeat_task.cancel()
        if redis_task is not None:
            redis_task.cancel()
        await manager.disconnect_topic(websocket, topic)
        logger.info("Cleaned up notifications WebSocket")
