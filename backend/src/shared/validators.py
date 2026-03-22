"""Input validation middleware and utilities.

Provides defence-in-depth protections:
- Request body size limiting (max 10 MB)
- JSON depth limiting (max 10 levels)
- Parameter sanitization
- Path traversal prevention
- SQL injection pattern detection

These checks complement (not replace) ORM parameterised queries and
Pydantic schema validation.
"""

from __future__ import annotations

import logging
import os
import re
from typing import Any

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import JSONResponse, Response

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

MAX_REQUEST_BODY_BYTES = int(os.getenv("MAX_REQUEST_BODY_BYTES", str(10 * 1024 * 1024)))  # 10 MB
MAX_JSON_DEPTH = int(os.getenv("MAX_JSON_DEPTH", "10"))

# ---------------------------------------------------------------------------
# SQL injection patterns (defence in depth -- queries use parameterised ORM)
# ---------------------------------------------------------------------------

_SQL_INJECTION_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"(\b(UNION\s+SELECT|INSERT\s+INTO|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE)\b)", re.IGNORECASE),
    re.compile(r"(\b(EXEC(\s+|\())|xp_)", re.IGNORECASE),
    re.compile(r"(--|;)\s*(DROP|ALTER|TRUNCATE|DELETE|INSERT|UPDATE|EXEC)", re.IGNORECASE),
    re.compile(r"'\s*(OR|AND)\s+\d+\s*=\s*\d+", re.IGNORECASE),
    re.compile(r"'\s*(OR|AND)\s+'[^']*'\s*=\s*'[^']*'", re.IGNORECASE),
    re.compile(r"(SLEEP\s*\(|BENCHMARK\s*\(|WAITFOR\s+DELAY)", re.IGNORECASE),
    re.compile(r"(LOAD_FILE\s*\(|INTO\s+(OUT|DUMP)FILE)", re.IGNORECASE),
]

# ---------------------------------------------------------------------------
# Path traversal patterns
# ---------------------------------------------------------------------------

_PATH_TRAVERSAL_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"\.\./"),
    re.compile(r"\.\.\\"),
    re.compile(r"%2e%2e[/\\]", re.IGNORECASE),
    re.compile(r"%252e%252e", re.IGNORECASE),
    re.compile(r"\.\./\.\./", re.IGNORECASE),
]


# ---------------------------------------------------------------------------
# Validation utilities
# ---------------------------------------------------------------------------

def check_json_depth(obj: Any, max_depth: int = MAX_JSON_DEPTH, _current: int = 0) -> bool:
    """Return True if *obj* depth is within limit, False otherwise."""
    if _current > max_depth:
        return False
    if isinstance(obj, dict):
        return all(
            check_json_depth(v, max_depth, _current + 1) for v in obj.values()
        )
    if isinstance(obj, list):
        return all(
            check_json_depth(item, max_depth, _current + 1) for item in obj
        )
    return True


def detect_sql_injection(value: str) -> bool:
    """Return True if a suspicious SQL injection pattern is detected."""
    for pattern in _SQL_INJECTION_PATTERNS:
        if pattern.search(value):
            return True
    return False


def detect_path_traversal(value: str) -> bool:
    """Return True if a path traversal attempt is detected."""
    for pattern in _PATH_TRAVERSAL_PATTERNS:
        if pattern.search(value):
            return True
    return False


def sanitize_string(value: str) -> str:
    """Strip null bytes and control characters from a string."""
    # Remove null bytes.
    value = value.replace("\x00", "")
    # Remove other ASCII control characters (except newline, tab, carriage return).
    value = re.sub(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]", "", value)
    return value


def _scan_values(obj: Any) -> str | None:
    """Recursively scan all string values for injection patterns.

    Returns a description of the violation, or None if clean.
    """
    if isinstance(obj, str):
        if detect_sql_injection(obj):
            return "Potential SQL injection detected in request body."
        if detect_path_traversal(obj):
            return "Potential path traversal detected in request body."
    elif isinstance(obj, dict):
        for k, v in obj.items():
            # Check keys too.
            if isinstance(k, str):
                if detect_sql_injection(k) or detect_path_traversal(k):
                    return "Suspicious pattern detected in request body key."
            result = _scan_values(v)
            if result:
                return result
    elif isinstance(obj, list):
        for item in obj:
            result = _scan_values(item)
            if result:
                return result
    return None


# ---------------------------------------------------------------------------
# Middleware
# ---------------------------------------------------------------------------

class InputValidationMiddleware(BaseHTTPMiddleware):
    """Validate incoming requests for size, depth, and injection patterns."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        # 1. Check request body size via Content-Length header.
        content_length_str = request.headers.get("content-length")
        if content_length_str and content_length_str.isdigit():
            content_length = int(content_length_str)
            if content_length > MAX_REQUEST_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={
                        "detail": (
                            f"Request body too large. "
                            f"Maximum allowed: {MAX_REQUEST_BODY_BYTES} bytes."
                        )
                    },
                )

        # 2. Check URL path for traversal attempts.
        path = request.url.path
        if detect_path_traversal(path):
            logger.warning(
                "Path traversal attempt blocked",
                extra={"path": path, "client": request.client.host if request.client else "unknown"},
            )
            return JSONResponse(
                status_code=400,
                content={"detail": "Invalid request path."},
            )

        # 3. Check query parameters for injection patterns.
        for param_name, param_value in request.query_params.items():
            if detect_sql_injection(param_value):
                logger.warning(
                    "SQL injection pattern in query param",
                    extra={"param": param_name},
                )
                return JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid query parameter value."},
                )
            if detect_path_traversal(param_value):
                return JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid query parameter value."},
                )

        # 4. For JSON request bodies, validate depth and scan for injections.
        content_type = request.headers.get("content-type", "")
        if (
            request.method in ("POST", "PUT", "PATCH")
            and "application/json" in content_type
        ):
            try:
                body = await request.body()

                # Re-check actual body size.
                if len(body) > MAX_REQUEST_BODY_BYTES:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": "Request body too large."},
                    )

                if body:
                    import json

                    try:
                        parsed = json.loads(body)
                    except (json.JSONDecodeError, ValueError):
                        # Let FastAPI's own validation handle malformed JSON.
                        pass
                    else:
                        # Depth check.
                        if not check_json_depth(parsed, MAX_JSON_DEPTH):
                            return JSONResponse(
                                status_code=400,
                                content={
                                    "detail": (
                                        f"JSON nesting too deep. "
                                        f"Maximum depth: {MAX_JSON_DEPTH}."
                                    )
                                },
                            )

                        # Injection pattern scan.
                        violation = _scan_values(parsed)
                        if violation:
                            logger.warning(
                                "Input validation blocked request",
                                extra={"reason": violation, "path": path},
                            )
                            return JSONResponse(
                                status_code=400,
                                content={"detail": violation},
                            )
            except Exception:
                # If we cannot read/parse the body, let it through for
                # downstream handling.
                pass

        return await call_next(request)
