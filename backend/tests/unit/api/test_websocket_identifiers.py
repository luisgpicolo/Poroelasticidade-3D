"""BE-R-09 -- which simulation identifiers the progress WebSocket accepts.

``/ws/simulations/{simulation_id}/progress`` declared ``simulation_id: UUID``,
but only one of the two writers mints UUIDs: ``POST /api/v1/solver/run`` issues
``fem-<epoch-ms>``. Every FEniCSx run therefore failed the handshake with HTTP
403 ("connection rejected" in the backend log); the browser retried five times,
logged five console errors and fell back to HTTP polling, so the WebSocket never
delivered progress for the real FEM flow.

Contract pinned here: both identifier families connect, anything else is refused
explicitly -- the endpoint does not become a free-form channel name.
"""

from __future__ import annotations

import json
import uuid

import pytest

pytest.importorskip("fastapi")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402

from src.api.routers import websocket as ws_router  # noqa: E402

FEM_RUN_ID = "fem-1790124728312"
UUID_RUN_ID = "964f9262-9d0f-4f0c-90af-c8331e7e8801"


class TestNormaliseSimulationId:
    def test_accepts_the_solver_router_identifier(self) -> None:
        assert ws_router.normalise_simulation_id(FEM_RUN_ID) == FEM_RUN_ID

    def test_accepts_a_uuid_in_any_spelling(self) -> None:
        raw = str(uuid.uuid4())
        assert ws_router.normalise_simulation_id(raw.upper()) == raw
        assert ws_router.normalise_simulation_id(f"  {raw}  ") == raw

    @pytest.mark.parametrize(
        "raw",
        [
            None,
            "",
            "   ",
            "fem-",
            "fem-abc",
            "fem-123-tet10",
            "../../etc/passwd",
            "progress",
        ],
    )
    def test_refuses_anything_that_is_not_an_identifier(self, raw) -> None:
        assert ws_router.normalise_simulation_id(raw) is None


@pytest.fixture()
def client(monkeypatch) -> TestClient:
    """A minimal app with only the WebSocket router, and no Keycloak."""
    monkeypatch.setenv("KEYCLOAK_ENABLED", "false")
    app = FastAPI()
    app.include_router(ws_router.router)
    return TestClient(app)


class TestProgressHandshake:
    def test_a_fem_run_connects_and_is_answered(self, client: TestClient) -> None:
        with client.websocket_connect(
            f"/ws/simulations/{FEM_RUN_ID}/progress"
        ) as connection:
            connection.send_text(json.dumps({"action": "ping"}))
            message = json.loads(connection.receive_text())

        assert message["type"] == "heartbeat"

    def test_a_uuid_run_still_connects(self, client: TestClient) -> None:
        with client.websocket_connect(
            f"/ws/simulations/{UUID_RUN_ID}/progress"
        ) as connection:
            connection.send_text(json.dumps({"action": "ping"}))
            message = json.loads(connection.receive_text())

        assert message["type"] == "heartbeat"

    def test_an_identifier_that_is_neither_is_refused(self, client: TestClient) -> None:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(
                "/ws/simulations/not-a-run/progress"
            ) as connection:
                connection.receive_text()

    def test_the_fields_stream_has_the_same_contract(self, client: TestClient) -> None:
        with client.websocket_connect(
            f"/ws/simulations/{FEM_RUN_ID}/fields"
        ) as connection:
            connection.send_text(json.dumps({"action": "ping"}))
            assert json.loads(connection.receive_text())["type"] == "heartbeat"

        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(
                "/ws/simulations/not-a-run/fields"
            ) as connection:
                connection.receive_text()
