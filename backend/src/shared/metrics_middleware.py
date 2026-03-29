"""FastAPI middleware for automatic Prometheus instrumentation.

Intercepts every HTTP request to record:
- ``api_request_duration_seconds`` (histogram)
- ``api_request_total`` (counter)
- ``api_request_payload_bytes`` / ``api_response_payload_bytes``

Also tracks active WebSocket connections via a lifespan hook.
"""

from __future__ import annotations

import time
import re
from typing import Callable

from fastapi import FastAPI, Request, Response
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.websockets import WebSocket

from src.shared.metrics import (
    api_request_duration_seconds,
    api_request_payload_bytes,
    api_request_total,
    api_response_payload_bytes,
    websocket_connections_active,
)

# Paths we should never instrument (health, metrics themselves, static).
_SKIP_PATHS = re.compile(r"^/(metrics|health|readiness|docs|openapi\.json|redoc|favicon\.ico)")

# Normalise parameterised path segments so cardinality stays bounded.
_PARAM_RE = re.compile(
    r"/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)


def _normalise_path(path: str) -> str:
    """Replace UUID path segments with ``:id`` to limit label cardinality."""
    normalised = _PARAM_RE.sub("/:id", path)
    # Also collapse pure-numeric segments (e.g. ``/simulations/42``)
    normalised = re.sub(r"/\d+", "/:id", normalised)
    return normalised


class MetricsMiddleware(BaseHTTPMiddleware):
    """Record per-request Prometheus metrics for all HTTP routes."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        path = request.url.path

        # Skip endpoints that would create noise.
        if _SKIP_PATHS.match(path):
            return await call_next(request)

        method = request.method
        normalised_path = _normalise_path(path)

        # --- Request payload size ---
        content_length = request.headers.get("content-length")
        if content_length and content_length.isdigit():
            api_request_payload_bytes.labels(
                method=method, path=normalised_path
            ).observe(int(content_length))

        # --- Timing ---
        start = time.perf_counter()
        response = await call_next(request)
        duration = time.perf_counter() - start

        status_code = str(response.status_code)

        api_request_duration_seconds.labels(
            method=method, path=normalised_path, status_code=status_code
        ).observe(duration)

        api_request_total.labels(
            method=method, path=normalised_path, status_code=status_code
        ).inc()

        # --- Response payload size ---
        resp_length = response.headers.get("content-length")
        if resp_length and resp_length.isdigit():
            api_response_payload_bytes.labels(
                method=method, path=normalised_path
            ).observe(int(resp_length))

        return response


# ---------------------------------------------------------------------------
# WebSocket tracking helper
# ---------------------------------------------------------------------------


class WebSocketMetricsMiddleware:
    """ASGI middleware that tracks active WebSocket connections."""

    def __init__(self, app: Callable) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:  # type: ignore[override]
        if scope["type"] == "websocket":
            websocket_connections_active.inc()
            try:
                await self.app(scope, receive, send)
            finally:
                websocket_connections_active.dec()
        else:
            await self.app(scope, receive, send)


# ---------------------------------------------------------------------------
# Registration helper
# ---------------------------------------------------------------------------


def register_metrics_middleware(app: FastAPI) -> None:
    """Wire up all metrics middleware and the ``/metrics`` endpoint."""
    from src.shared.metrics import metrics_endpoint

    # Add the /metrics scrape endpoint.
    app.add_api_route("/metrics", metrics_endpoint, methods=["GET"], include_in_schema=False)

    # HTTP metrics middleware.
    app.add_middleware(MetricsMiddleware)

    # WebSocket connection tracking (raw ASGI layer).
    app.add_middleware(WebSocketMetricsMiddleware)  # type: ignore[arg-type]
