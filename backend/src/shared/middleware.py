"""FastAPI middleware: request IDs, CORS, error handling, and security.

Registers all middleware in the correct order including:
- CORS (configurable per environment via CORS_ALLOWED_ORIGINS)
- Security headers
- Rate limiting (Redis-backed)
- Input validation
- Request ID propagation
- Error handling
"""

from __future__ import annotations

import os
import time
import uuid
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from src.shared.config import get_settings
from src.shared.exceptions import (
    AuthenticationError,
    AuthorizationError,
    DomainError,
)
from src.shared.logging import (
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

# Environment-aware CORS origin whitelist.
# In production, set CORS_ALLOWED_ORIGINS to a comma-separated list.
# In development/staging, defaults to localhost:3000.
_CORS_ORIGINS_ENV = os.getenv("CORS_ALLOWED_ORIGINS", "")
_CORS_STAGING_ORIGINS_ENV = os.getenv("CORS_STAGING_ORIGINS", "")


def _resolve_cors_origins() -> list[str]:
    """Resolve CORS origins from environment, falling back to settings.

    Production: uses CORS_ALLOWED_ORIGINS env var (comma-separated).
    Staging: uses CORS_STAGING_ORIGINS env var if APP_ENV=staging.
    Development: falls back to AppSettings.cors_origins.
    """
    app_env = os.getenv("APP_ENV", "development").lower()

    if app_env == "production" and _CORS_ORIGINS_ENV:
        return [o.strip() for o in _CORS_ORIGINS_ENV.split(",") if o.strip()]

    if app_env == "staging" and _CORS_STAGING_ORIGINS_ENV:
        return [o.strip() for o in _CORS_STAGING_ORIGINS_ENV.split(",") if o.strip()]

    settings = get_settings()
    return settings.cors_origins


def configure_cors(app: FastAPI, origins: list[str] | None = None) -> None:
    """Add CORSMiddleware to the FastAPI application.

    In production, only explicitly whitelisted origins are allowed.
    The allow-all wildcard ``*`` is never used in production.
    """
    allowed_origins = origins or _resolve_cors_origins()

    # Safety: never allow "*" in production.
    app_env = os.getenv("APP_ENV", "development").lower()
    if app_env == "production" and "*" in allowed_origins:
        logger.warning(
            "cors_wildcard_blocked",
            detail="Wildcard CORS origin blocked in production. "
            "Set CORS_ALLOWED_ORIGINS to specific domains.",
        )
        allowed_origins = [o for o in allowed_origins if o != "*"]

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-API-Key",
            "X-Request-ID",
            "X-Correlation-ID",
            "ngrok-skip-browser-warning",
        ],
        expose_headers=[
            "X-Request-ID",
            "X-Correlation-ID",
            "X-RateLimit-Limit",
            "X-RateLimit-Remaining",
            "X-RateLimit-Reset",
        ],
    )


# ---------------------------------------------------------------------------
# Convenience: register all middleware in the correct order
# ---------------------------------------------------------------------------

def register_middleware(app: FastAPI) -> None:
    """Register all middleware on the given FastAPI app.

    Order matters -- outermost middleware is added last.
    Middleware dispatch order (first to last):
    1. RequestIDMiddleware (assign request/correlation IDs)
    2. ErrorHandlerMiddleware (catch exceptions)
    3. SecurityHeadersMiddleware (add security headers)
    4. RateLimiterMiddleware (Redis-based rate limiting)
    5. InputValidationMiddleware (body size, depth, injection checks)
    6. RateLimitMiddleware (per-role in-memory -- legacy)
    7. MetricsMiddleware (Prometheus instrumentation)
    8. CORSMiddleware (origin enforcement)
    """
    from src.shared.metrics_middleware import register_metrics_middleware
    from src.shared.rate_limiter import RateLimiterMiddleware
    from src.shared.rbac import RateLimitMiddleware
    from src.shared.security_headers import SecurityHeadersMiddleware
    from src.shared.validators import InputValidationMiddleware

    # Prometheus /metrics endpoint + HTTP/WebSocket instrumentation.
    register_metrics_middleware(app)

    # CORS must be outermost to handle preflight correctly.
    configure_cors(app)

    # Input validation (body size, depth, injections).
    app.add_middleware(InputValidationMiddleware)

    # Redis-backed sliding window rate limiter.
    app.add_middleware(RateLimiterMiddleware)

    # Legacy per-role in-memory rate limiter.
    app.add_middleware(RateLimitMiddleware)

    # Security response headers.
    app.add_middleware(SecurityHeadersMiddleware)

    # Error handling.
    app.add_middleware(ErrorHandlerMiddleware)

    # Request ID / correlation ID propagation (outermost).
    app.add_middleware(RequestIDMiddleware)
