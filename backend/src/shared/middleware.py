"""FastAPI middleware: request IDs, CORS, and error handling."""

from __future__ import annotations

import time
import uuid
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from shared.config import get_settings
from shared.exceptions import (
    AuthenticationError,
    AuthorizationError,
    DomainError,
)
from shared.logging import (
    correlation_id_ctx,
    generate_correlation_id,
    get_logger,
    request_id_ctx,
    span_id_ctx,
    trace_id_ctx,
)

logger = get_logger(__name__)

_REQUEST_ID_HEADER = "X-Request-ID"
_CORRELATION_ID_HEADER = "X-Correlation-ID"


# ---------------------------------------------------------------------------
# Request-ID middleware
# ---------------------------------------------------------------------------

class RequestIDMiddleware(BaseHTTPMiddleware):
    """Attach a unique request ID and propagate correlation / trace IDs."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        # Use incoming correlation ID if present, otherwise generate one.
        correlation_id = request.headers.get(
            _CORRELATION_ID_HEADER, generate_correlation_id()
        )
        request_id = uuid.uuid4().hex

        # Populate context vars for structured logging.
        correlation_id_ctx.set(correlation_id)
        trace_id_ctx.set(request_id)
        request_id_ctx.set(request_id)

        # Propagate OTel span context if available.
        try:
            from opentelemetry import trace as otel_trace

            span = otel_trace.get_current_span()
            ctx = span.get_span_context()
            if ctx and ctx.trace_id:
                trace_id_ctx.set(format(ctx.trace_id, "032x"))
                span_id_ctx.set(format(ctx.span_id, "016x"))
        except ImportError:
            pass

        start = time.perf_counter()
        response = await call_next(request)
        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

        response.headers[_REQUEST_ID_HEADER] = request_id
        response.headers[_CORRELATION_ID_HEADER] = correlation_id

        logger.info(
            "request_completed",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            elapsed_ms=elapsed_ms,
        )
        return response


# ---------------------------------------------------------------------------
# Error-handler middleware
# ---------------------------------------------------------------------------

class ErrorHandlerMiddleware(BaseHTTPMiddleware):
    """Catch domain exceptions and return appropriate JSON error responses."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        try:
            return await call_next(request)
        except AuthenticationError as exc:
            return _error_response(401, exc.message)
        except AuthorizationError as exc:
            return _error_response(403, exc.message)
        except DomainError as exc:
            return _error_response(400, exc.message)
        except Exception:
            logger.exception("unhandled_error")
            return _error_response(500, "Internal server error.")


def _error_response(status_code: int, detail: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"detail": detail},
    )


# ---------------------------------------------------------------------------
# CORS configuration helper
# ---------------------------------------------------------------------------

def configure_cors(app: FastAPI, origins: list[str] | None = None) -> None:
    """Add CORSMiddleware to the FastAPI application."""
    settings = get_settings()
    allowed_origins = origins or settings.cors_origins

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )


# ---------------------------------------------------------------------------
# Convenience: register all middleware in the correct order
# ---------------------------------------------------------------------------

def register_middleware(app: FastAPI) -> None:
    """Register all middleware on the given FastAPI app.

    Order matters -- outermost middleware is added last.
    """
    from shared.metrics_middleware import register_metrics_middleware
    from shared.rbac import RateLimitMiddleware

    # Prometheus /metrics endpoint + HTTP/WebSocket instrumentation.
    register_metrics_middleware(app)

    configure_cors(app)
    app.add_middleware(RateLimitMiddleware)
    app.add_middleware(ErrorHandlerMiddleware)
    app.add_middleware(RequestIDMiddleware)
