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
from uuid import UUID

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

HEARTBEAT_INTERVAL_SECONDS = 30
"""Seconds between server-initiated heartbeat pings."""


# ---------------------------------------------------------------------------
# Lazy imports -- so this module can load even if jose / redis are missing
# ---------------------------------------------------------------------------

def _get_manager():
    """Lazily import the WebSocket ConnectionManager singleton."""
    from src.api.websocket_manager import manager
    return manager


def _get_pubsub_helpers():
    """Lazily import pub/sub helpers. Returns a dict or None on failure."""
    try:
        from src.shared.pubsub import (
            NOTIFICATION_CHANNEL,
            MessageType,
            build_message,
            fields_channel,
            progress_channel,
            subscribe,
        )
        return {
            "NOTIFICATION_CHANNEL": NOTIFICATION_CHANNEL,
            "MessageType": MessageType,
            "build_message": build_message,
            "fields_channel": fields_channel,
            "progress_channel": progress_channel,
            "subscribe": subscribe,
        }
    except Exception:
        logger.warning("Pub/sub helpers not available")
        return None


# ---------------------------------------------------------------------------
# JWT authentication helper
# ---------------------------------------------------------------------------


_DEV_CLAIMS = {
    "sub": "00000000-0000-0000-0000-000000000000",
    "preferred_username": "dev-user",
    "realm_access": {"roles": ["Admin"]},
}


async def _authenticate_ws(token: str | None) -> dict | None:
    """Validate the connection token and return its claims, or ``None`` on failure.

    Mirrors the REST ``get_current_user`` behaviour (see ``src.shared.rbac``):
    when Keycloak is disabled the connection is accepted as the development
    user; when enabled the token is validated via the Keycloak adapter
    (RS256/JWKS with introspection fallback), and dev claims are returned
    if Keycloak is unreachable.
    """
    from src.shared.exceptions import AuthenticationError
    from src.shared.rbac import _get_keycloak_adapter, _is_keycloak_enabled

    if not _is_keycloak_enabled():
        return dict(_DEV_CLAIMS)

    if not token:
        return None

    try:
        adapter = _get_keycloak_adapter()
        claims: dict = await adapter.validate_token(token)
    except AuthenticationError:
        logger.warning("WebSocket token validation failed")
        return None
    except Exception as exc:
        logger.warning(
            "Keycloak unreachable, accepting WebSocket as dev user: %s", exc,
        )
        return dict(_DEV_CLAIMS)

    if "sub" not in claims:
        return None
    return claims


# ---------------------------------------------------------------------------
# Heartbeat helper
# ---------------------------------------------------------------------------


def _build_heartbeat_message() -> str:
    """Build a heartbeat JSON message, falling back to simple JSON."""
    try:
        ps = _get_pubsub_helpers()
        if ps:
            return ps["build_message"](ps["MessageType"].HEARTBEAT, {})
    except Exception:
        pass
    return json.dumps({"type": "heartbeat", "data": {}})


async def _heartbeat_loop(websocket: WebSocket) -> None:
    """Send periodic heartbeat pings to keep the connection alive.

    The envelope is rebuilt on every iteration so each frame carries the
    instant it was sent; a message built once would keep replaying the
    connection timestamp and make the stream look stalled.
    """
    while True:
        await asyncio.sleep(HEARTBEAT_INTERVAL_SECONDS)
        try:
            await websocket.send_text(_build_heartbeat_message())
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
    """Subscribe to a Redis channel and forward messages to a WebSocket."""
    ps = _get_pubsub_helpers()
    if ps is None:
        logger.warning("Cannot bridge Redis to WS: pubsub not available")
        return

    mgr = _get_manager()
    async for message in ps["subscribe"](channel):
        try:
            if simulation_id is not None:
                await mgr.broadcast_to_simulation(simulation_id, message)
            elif broadcast_key is not None:
                await mgr.broadcast_to_topic(broadcast_key, message)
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
    """Stream simulation progress updates in real time."""
    # --- Authenticate -------------------------------------------------------
    claims = await _authenticate_ws(token)
    if claims is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    sid = str(simulation_id)
    mgr = _get_manager()
    await mgr.connect_simulation(websocket, sid)

    heartbeat_task = asyncio.create_task(_heartbeat_loop(websocket))
    redis_task: asyncio.Task | None = None

    try:
        ps = _get_pubsub_helpers()
        if ps:
            channel = ps["progress_channel"](sid)
            redis_task = asyncio.create_task(
                _bridge_redis_to_ws(websocket, channel, simulation_id=sid)
            )

        while True:
            try:
                data = await websocket.receive_text()
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "ping":
                        pong = _build_heartbeat_message()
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
        await mgr.disconnect_simulation(websocket, sid)
        logger.info("Cleaned up progress WS for simulation %s", sid)


@router.websocket("/ws/simulations/{simulation_id}/fields")
async def ws_simulation_fields(
    websocket: WebSocket,
    simulation_id: UUID,
    token: str | None = Query(None),
) -> None:
    """Stream field data snapshots (displacement, pressure, von Mises)."""
    claims = await _authenticate_ws(token)
    if claims is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    sid = str(simulation_id)
    mgr = _get_manager()
    await mgr.connect_simulation(websocket, sid)

    heartbeat_task = asyncio.create_task(_heartbeat_loop(websocket))
    redis_task: asyncio.Task | None = None

    try:
        ps = _get_pubsub_helpers()
        if ps:
            channel = ps["fields_channel"](sid)
            redis_task = asyncio.create_task(
                _bridge_redis_to_ws(websocket, channel, simulation_id=sid)
            )

        while True:
            try:
                data = await websocket.receive_text()
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "ping":
                        pong = _build_heartbeat_message()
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
        await mgr.disconnect_simulation(websocket, sid)
        logger.info("Cleaned up fields WS for simulation %s", sid)


@router.websocket("/ws/notifications")
async def ws_notifications(
    websocket: WebSocket,
    token: str | None = Query(None),
) -> None:
    """Broadcast system-wide notifications to connected clients."""
    claims = await _authenticate_ws(token)
    if claims is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    topic = "notifications"
    mgr = _get_manager()
    await mgr.connect_topic(websocket, topic)

    heartbeat_task = asyncio.create_task(_heartbeat_loop(websocket))
    redis_task: asyncio.Task | None = None

    try:
        ps = _get_pubsub_helpers()
        if ps:
            redis_task = asyncio.create_task(
                _bridge_redis_to_ws(
                    websocket,
                    ps["NOTIFICATION_CHANNEL"],
                    broadcast_key=topic,
                )
            )

        while True:
            try:
                data = await websocket.receive_text()
                try:
                    msg = json.loads(data)
                    if msg.get("action") == "ping":
                        pong = _build_heartbeat_message()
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
        await mgr.disconnect_topic(websocket, topic)
        logger.info("Cleaned up notifications WebSocket")
