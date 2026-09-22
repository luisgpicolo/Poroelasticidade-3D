"""Redis-based sliding window rate limiter middleware.

Provides:
- Per-IP rate limiting (default: 100 requests/minute)
- Per-user rate limiting (configurable by role)
- Per-endpoint rate limiting (heavy endpoints)
- Standard rate limit response headers
- 429 Too Many Requests with Retry-After header

Configurable via environment variables:
    RATE_LIMIT_DEFAULT_PER_MINUTE  -- global per-IP default (100)
    RATE_LIMIT_ADMIN_PER_MINUTE    -- per-user Admin limit (1000)
    RATE_LIMIT_ENGINEER_PER_MINUTE -- per-user Engineer limit (200)
    RATE_LIMIT_VIEWER_PER_MINUTE   -- per-user Viewer limit (50)
    RATE_LIMIT_WINDOW_SECONDS      -- sliding window size (60)
    RATE_LIMIT_ENABLED             -- enable/disable rate limiting (true)
"""

from __future__ import annotations

import logging
import os
import time
from typing import Any

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import JSONResponse, Response

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Configuration from environment
# ---------------------------------------------------------------------------

RATE_LIMIT_ENABLED = os.getenv("RATE_LIMIT_ENABLED", "true").lower() in ("true", "1", "yes")
RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60"))
RATE_LIMIT_DEFAULT_PER_MINUTE = int(os.getenv("RATE_LIMIT_DEFAULT_PER_MINUTE", "100"))
RATE_LIMIT_ADMIN_PER_MINUTE = int(os.getenv("RATE_LIMIT_ADMIN_PER_MINUTE", "1000"))
RATE_LIMIT_ENGINEER_PER_MINUTE = int(os.getenv("RATE_LIMIT_ENGINEER_PER_MINUTE", "200"))
RATE_LIMIT_VIEWER_PER_MINUTE = int(os.getenv("RATE_LIMIT_VIEWER_PER_MINUTE", "50"))
RATE_LIMIT_POLLING_PER_MINUTE = int(os.getenv("RATE_LIMIT_POLLING_PER_MINUTE", "600"))

# Per-endpoint overrides: path prefix -> (method, limit per window)
# Heavy endpoints get stricter limits.
_ENDPOINT_LIMITS: dict[tuple[str, str], int] = {
    ("POST", "/api/v1/simulations"): int(os.getenv("RATE_LIMIT_SIMULATIONS_POST", "10")),
    ("POST", "/api/v1/analytics/surrogate/train"): int(
        os.getenv("RATE_LIMIT_ANALYTICS_TRAIN", "5")
    ),
}

# Probes and instrumentation: never rate limited. These are the paths the app
# actually serves (the health router is mounted under the /api/v1 prefix); the
# unprefixed spellings are kept for probes configured against older routes.
EXEMPT_PATHS: frozenset[str] = frozenset({
    "/api/v1/health",
    "/api/v1/ready",
    "/health",
    "/ready",
    "/readiness",
    "/metrics",
    "/api/docs",
    "/api/docs/oauth2-redirect",
    "/api/redoc",
    "/api/openapi.json",
})

# Status polling: cheap reads that the run screen issues once per second for
# the whole duration of a simulation. They get their own generous budget so a
# long run cannot exhaust the shared per-IP budget and freeze the progress UI.
_POLLING_LIMITS: dict[tuple[str, str], int] = {
    ("GET", "/api/v1/solver/status"): RATE_LIMIT_POLLING_PER_MINUTE,
    ("GET", "/api/v1/solver/results"): RATE_LIMIT_POLLING_PER_MINUTE,
}

# Role string -> limit mapping (mirrors user_management.domain.entities.Role values).
_ROLE_LIMITS: dict[str, int] = {
    "admin": RATE_LIMIT_ADMIN_PER_MINUTE,
    "engineer": RATE_LIMIT_ENGINEER_PER_MINUTE,
    "viewer": RATE_LIMIT_VIEWER_PER_MINUTE,
}


# ---------------------------------------------------------------------------
# Redis-backed sliding window counter
# ---------------------------------------------------------------------------

# Lua script for atomic sliding-window increment.
# KEYS[1] = the rate-limit key
# ARGV[1] = current timestamp (float seconds)
# ARGV[2] = window size in seconds
# ARGV[3] = maximum allowed requests
# Returns: [allowed (0/1), current_count, ttl_ms_until_oldest_expires]
_SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max_requests = tonumber(ARGV[3])
local cutoff = now - window

-- Remove expired entries
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)

-- Count current entries
local current = redis.call('ZCARD', key)

if current >= max_requests then
    -- Find the oldest entry to compute Retry-After
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local retry_after = 0
    if #oldest > 0 then
        retry_after = math.ceil(tonumber(oldest[2]) + window - now)
        if retry_after < 1 then retry_after = 1 end
    end
    return {0, current, retry_after}
end

-- Add current request
redis.call('ZADD', key, now, now .. ':' .. math.random(1000000))
redis.call('EXPIRE', key, math.ceil(window) + 1)

return {1, current + 1, 0}
"""


async def _check_rate_limit(
    redis: Any,
    key: str,
    limit: int,
    window: int,
) -> tuple[bool, int, int, int]:
    """Check and increment rate limit using Redis sorted sets.

    Returns:
        (allowed, current_count, remaining, retry_after_seconds)
    """
    now = time.time()
    try:
        result = await redis.eval(
            _SLIDING_WINDOW_LUA,
            1,
            key,
            str(now),
            str(window),
            str(limit),
        )
        allowed = bool(result[0])
        current_count = int(result[1])
        retry_after = int(result[2])
        remaining = max(0, limit - current_count)
        return allowed, current_count, remaining, retry_after
    except Exception:
        logger.warning("Rate limiter Redis error; allowing request", exc_info=True)
        return True, 0, limit, 0


def _get_client_ip(request: Request) -> str:
    """Extract the real client IP, respecting X-Forwarded-For."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        # Take the first IP in the chain (original client).
        return forwarded.split(",")[0].strip()
    if request.client:
        return request.client.host
    return "unknown"


def _match_limit(limits: dict[tuple[str, str], int], method: str, path: str) -> int | None:
    """Return the configured limit when ``method``/``path`` matches a prefix."""
    for (ep_method, ep_prefix), ep_limit in limits.items():
        if method == ep_method and path.rstrip("/").startswith(ep_prefix.rstrip("/")):
            # Ensure it's an exact prefix match (not a substring of a longer path segment).
            remainder = path[len(ep_prefix.rstrip("/")):]
            if remainder == "" or remainder.startswith("/"):
                return ep_limit
    return None


def _match_endpoint_limit(method: str, path: str) -> int | None:
    """Return the per-endpoint limit if the request matches a heavy endpoint."""
    return _match_limit(_ENDPOINT_LIMITS, method, path)


def _match_polling_limit(method: str, path: str) -> int | None:
    """Return the polling limit if the request is a cheap status/result poll."""
    return _match_limit(_POLLING_LIMITS, method, path)


def is_exempt(path: str) -> bool:
    """Return True for probe/documentation paths that are never rate limited."""
    return path.rstrip("/") in EXEMPT_PATHS or path in EXEMPT_PATHS


def _rate_limit_response(
    limit: int,
    retry_after: int,
    reset_at: int,
) -> JSONResponse:
    """Build a 429 Too Many Requests response."""
    return JSONResponse(
        status_code=429,
        content={
            "detail": "Rate limit exceeded. Please retry after the indicated time.",
        },
        headers={
            "Retry-After": str(retry_after),
            "X-RateLimit-Limit": str(limit),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": str(reset_at),
        },
    )


# ---------------------------------------------------------------------------
# Middleware
# ---------------------------------------------------------------------------

class RateLimiterMiddleware(BaseHTTPMiddleware):
    """Redis-based sliding window rate limiter.

    Applies three layers of rate limiting (checked in order):
    1. Per-endpoint limits for heavy operations
    2. Per-user limits based on role (when authenticated)
    3. Per-IP limits for all requests (fallback)

    The most restrictive applicable limit is enforced.
    """

    def __init__(self, app: Any) -> None:
        super().__init__(app)
        self._redis: Any | None = None
        self._lua_sha: str | None = None

    async def _get_redis(self) -> Any | None:
        """Lazily obtain the Redis connection."""
        if self._redis is not None:
            return self._redis
        try:
            from src.shared.cache import get_redis  # type: ignore[import-untyped]
            self._redis = get_redis()
            return self._redis
        except Exception:
            logger.debug("Redis not available for rate limiting")
            return None

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        if not RATE_LIMIT_ENABLED:
            return await call_next(request)

        # Skip rate limiting for health/metrics/documentation endpoints.
        path = request.url.path
        if is_exempt(path):
            return await call_next(request)

        redis = await self._get_redis()
        if redis is None:
            # No Redis available -- fall through without rate limiting.
            return await call_next(request)

        method = request.method
        client_ip = _get_client_ip(request)
        window = RATE_LIMIT_WINDOW_SECONDS
        now_epoch = int(time.time())
        reset_at = now_epoch + window

        # 0. Status polling: own budget, and it does not consume the shared one.
        polling_limit = _match_polling_limit(method, path)
        if polling_limit is not None:
            poll_key = f"rl:poll:{method}:{client_ip}"
            allowed, _, remaining, retry_after = await _check_rate_limit(
                redis, poll_key, polling_limit, window
            )
            if not allowed:
                return _rate_limit_response(polling_limit, retry_after, reset_at)
            response = await call_next(request)
            response.headers["X-RateLimit-Limit"] = str(polling_limit)
            response.headers["X-RateLimit-Remaining"] = str(remaining)
            response.headers["X-RateLimit-Reset"] = str(reset_at)
            return response

        # 1. Per-endpoint limit check
        endpoint_limit = _match_endpoint_limit(method, path)
        if endpoint_limit is not None:
            ep_key = f"rl:ep:{method}:{path.rstrip('/')}:{client_ip}"
            allowed, _, remaining, retry_after = await _check_rate_limit(
                redis, ep_key, endpoint_limit, window
            )
            if not allowed:
                return _rate_limit_response(endpoint_limit, retry_after, reset_at)

        # Determine user info (set by auth middleware/dependency upstream).
        user = getattr(request.state, "current_user", None)

        # 2. Per-user limit check
        user_limit = RATE_LIMIT_DEFAULT_PER_MINUTE
        if user is not None:
            role_value = user.role.value if hasattr(user.role, "value") else str(user.role)
            user_limit = _ROLE_LIMITS.get(role_value, RATE_LIMIT_DEFAULT_PER_MINUTE)
            user_key = f"rl:user:{user.id}"
            allowed, count, remaining, retry_after = await _check_rate_limit(
                redis, user_key, user_limit, window
            )
            if not allowed:
                return _rate_limit_response(user_limit, retry_after, reset_at)
        else:
            # 3. Per-IP limit check (unauthenticated)
            ip_key = f"rl:ip:{client_ip}"
            allowed, count, remaining, retry_after = await _check_rate_limit(
                redis, ip_key, RATE_LIMIT_DEFAULT_PER_MINUTE, window
            )
            user_limit = RATE_LIMIT_DEFAULT_PER_MINUTE
            if not allowed:
                return _rate_limit_response(user_limit, retry_after, reset_at)

        # Process the request.
        response = await call_next(request)

        # Attach rate limit headers to successful responses.
        response.headers["X-RateLimit-Limit"] = str(user_limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        response.headers["X-RateLimit-Reset"] = str(reset_at)

        return response
