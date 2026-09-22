"""Security headers middleware.

Applies defence-in-depth HTTP headers to every response:
- Content-Security-Policy
- X-Content-Type-Options
- X-Frame-Options
- X-XSS-Protection
- Strict-Transport-Security (HSTS)
- Referrer-Policy
- Permissions-Policy

Configurable via environment variables:
    SECURITY_CSP         -- Content-Security-Policy value
    SECURITY_DOCS_CSP    -- Policy used on /api/docs and /api/redoc, which need
                            their CDN bundle and an inline bootstrap script
    SECURITY_HSTS_MAX_AGE -- HSTS max-age in seconds (default: 31536000 = 1 year)
    SECURITY_HSTS_ENABLED -- Enable HSTS header (default: true in production)
"""

from __future__ import annotations

import os

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response

# ---------------------------------------------------------------------------
# Configurable header values
# ---------------------------------------------------------------------------

_DEFAULT_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "font-src 'self'; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)

# The interactive documentation (Swagger UI / ReDoc) loads its bundle from a
# CDN and boots from an inline script, which the strict policy above blocks --
# both pages rendered blank. Those paths (and only those) get a policy that
# allows that single CDN origin and the inline bootstrap.
DOCS_CDN_ORIGINS = "https://cdn.jsdelivr.net"

_DOCS_CSP = (
    "default-src 'self'; "
    f"script-src 'self' 'unsafe-inline' {DOCS_CDN_ORIGINS}; "
    f"style-src 'self' 'unsafe-inline' {DOCS_CDN_ORIGINS}; "
    f"img-src 'self' data: https://fastapi.tiangolo.com {DOCS_CDN_ORIGINS}; "
    f"font-src 'self' data: {DOCS_CDN_ORIGINS}; "
    "connect-src 'self'; "
    "worker-src 'self' blob:; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)

#: Paths that serve the interactive documentation pages.
DOCS_PATHS = frozenset({"/api/docs", "/api/redoc", "/api/docs/oauth2-redirect"})

SECURITY_CSP = os.getenv("SECURITY_CSP", _DEFAULT_CSP)
SECURITY_DOCS_CSP = os.getenv("SECURITY_DOCS_CSP", _DOCS_CSP)
SECURITY_HSTS_MAX_AGE = int(os.getenv("SECURITY_HSTS_MAX_AGE", "31536000"))
SECURITY_HSTS_ENABLED = os.getenv("SECURITY_HSTS_ENABLED", "true").lower() in (
    "true",
    "1",
    "yes",
)

_PERMISSIONS_POLICY = (
    "accelerometer=(), "
    "camera=(), "
    "geolocation=(), "
    "gyroscope=(), "
    "magnetometer=(), "
    "microphone=(), "
    "payment=(), "
    "usb=()"
)


def csp_for_path(path: str) -> str:
    """Return the Content-Security-Policy that applies to ``path``."""
    return SECURITY_DOCS_CSP if path in DOCS_PATHS else SECURITY_CSP


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Add security-related HTTP headers to every response."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        response = await call_next(request)

        # Prevent MIME-type sniffing.
        response.headers["X-Content-Type-Options"] = "nosniff"

        # Prevent clickjacking.
        response.headers["X-Frame-Options"] = "DENY"

        # Legacy XSS filter (still useful for older browsers).
        response.headers["X-XSS-Protection"] = "1; mode=block"

        # Content Security Policy (relaxed only on the documentation pages).
        response.headers["Content-Security-Policy"] = csp_for_path(request.url.path)

        # Referrer Policy.
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

        # Permissions Policy (formerly Feature-Policy).
        response.headers["Permissions-Policy"] = _PERMISSIONS_POLICY

        # HTTP Strict Transport Security.
        if SECURITY_HSTS_ENABLED:
            response.headers["Strict-Transport-Security"] = (
                f"max-age={SECURITY_HSTS_MAX_AGE}; includeSubDomains"
            )

        # Prevent caching of sensitive API responses.
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
            response.headers["Pragma"] = "no-cache"

        return response
