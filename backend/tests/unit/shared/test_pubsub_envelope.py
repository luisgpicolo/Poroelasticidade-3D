"""Tests for the pub/sub envelope and the WebSocket heartbeat frame.

Clients discriminate frames on ``type``. ``str(MessageType.HEARTBEAT)`` renders
as ``"MessageType.HEARTBEAT"`` on a ``(str, Enum)``, which matched nothing,
while lifecycle frames published as plain strings arrived as ``"STARTED"``.
The envelope must always carry the enum *value*, and each heartbeat must carry
the instant it was sent.
"""

from __future__ import annotations

import json

import pytest

from src.shared.pubsub import MessageType, build_message


class TestBuildMessage:
    @pytest.mark.parametrize(
        ("msg_type", "expected"),
        [
            (MessageType.HEARTBEAT, "heartbeat"),
            (MessageType.NOTIFICATION, "notification"),
            (MessageType.PROGRESS, "progress"),
            (MessageType.FIELD_DATA, "field_data"),
        ],
    )
    def test_enum_types_are_published_as_their_value(self, msg_type, expected) -> None:
        envelope = json.loads(build_message(msg_type, {}))

        assert envelope["type"] == expected

    def test_plain_string_types_are_published_unchanged(self) -> None:
        envelope = json.loads(build_message("STARTED", {"progress": 0.0}))

        assert envelope["type"] == "STARTED"

    def test_simulation_id_is_included_when_given(self) -> None:
        envelope = json.loads(
            build_message(MessageType.PROGRESS, {}, simulation_id="fem-1")
        )

        assert envelope["simulation_id"] == "fem-1"


class TestHeartbeat:
    def test_each_heartbeat_carries_a_fresh_timestamp(self) -> None:
        pytest.importorskip("fastapi")
        from src.api.routers import websocket

        first = json.loads(websocket._build_heartbeat_message())
        second = json.loads(websocket._build_heartbeat_message())

        assert first["type"] == "heartbeat"
        assert second["timestamp"] >= first["timestamp"]

    async def test_heartbeat_loop_rebuilds_the_message_on_every_send(
        self, monkeypatch
    ) -> None:
        pytest.importorskip("fastapi")
        import asyncio

        from src.api.routers import websocket

        sent: list[str] = []
        built: list[str] = []

        def fake_build() -> str:
            built.append(f"hb-{len(built)}")
            return built[-1]

        class FakeSocket:
            async def send_text(self, message: str) -> None:
                sent.append(message)
                if len(sent) == 3:
                    raise ConnectionError("closed")

        monkeypatch.setattr(websocket, "_build_heartbeat_message", fake_build)
        monkeypatch.setattr(websocket, "HEARTBEAT_INTERVAL_SECONDS", 0)

        await asyncio.wait_for(
            websocket._heartbeat_loop(FakeSocket()),  # type: ignore[arg-type]
            timeout=5,
        )

        assert sent == ["hb-0", "hb-1", "hb-2"]
