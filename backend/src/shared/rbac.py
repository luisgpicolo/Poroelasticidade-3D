"""Role-Based Access Control (RBAC) middleware and FastAPI dependencies.

Provides:
- ``get_current_user`` -- FastAPI dependency that extracts and validates the
  Keycloak JWT from the Authorization header.
- ``require_role`` / ``require_any_role`` -- dependency factories that enforce
  role-level access on routes.
- ``RateLimiter`` -- per-role rate limiting middleware.
- Row-level filtering helpers for ownership-based access control.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections import defaultdict
from typing import Annotated, Callable

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response

from src.shared.config import get_settings
from src.shared.exceptions import AuthenticationError, AuthorizationError
from src.user_management.adapters.keycloak_auth import KeycloakAuthAdapter
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

_security = HTTPBearer(auto_error=False)


def _is_keycloak_enabled() -> bool:
    """Return True if Keycloak authentication is enabled in settings."""
    try:
        return get_settings().keycloak.enabled
    except Exception:
        return False


def _dev_user() -> User:
    """Return a synthetic Admin user for development when Keycloak is disabled."""
    return User(
        id=uuid.UUID("00000000-0000-0000-0000-000000000000"),
        username="dev-user",
        email="dev@localhost.dev",
        full_name="Development User",
        hashed_password="disabled",
        role=Role.ADMIN,
        is_active=True,
    )


# ---------------------------------------------------------------------------
# Keycloak adapter singleton
# ---------------------------------------------------------------------------

_keycloak_adapter: KeycloakAuthAdapter | None = None


def _get_keycloak_adapter() -> KeycloakAuthAdapter:
    """Lazy-initialise and return the Keycloak auth adapter singleton."""
    global _keycloak_adapter  # noqa: PLW0603
    if _keycloak_adapter is None:
        from src.shared.database import _get_session_factory
        from src.user_management.adapters.postgres_users import PostgresUserRepository

        # The adapter needs a UserRepositoryPort. We create a lightweight
        # wrapper that will use a fresh session for each request. Actual
        # session management is handled via the FastAPI dependency system,
        # but for the singleton adapter we provide a stub that will be
        # replaced per-request.
        settings = get_settings()
        _keycloak_adapter = KeycloakAuthAdapter(
            user_repo=_NullUserRepo(),  # replaced per-request by dependency
            settings=settings.keycloak,
        )
    return _keycloak_adapter


class _NullUserRepo:
    """Placeholder repo used by the singleton adapter.

    The actual user repo is injected per-request via the dependency system.
    """

    async def get(self, user_id: uuid.UUID) -> None:
        return None

    async def get_by_username(self, username: str) -> None:
        return None

    async def create(self, user: User) -> User:
        return user

    async def update(self, user: User) -> User:
        return user

    async def list(self, *, offset: int = 0, limit: int = 100) -> list:
        return []

    async def delete(self, user_id: uuid.UUID) -> bool:
        return False


# ---------------------------------------------------------------------------
# Core authentication dependency
# ---------------------------------------------------------------------------

async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_security),
) -> User:
    """FastAPI dependency: extract and validate the Keycloak bearer token.

    Returns the ``User`` domain entity associated with the token.
    Raises HTTP 401 if the token is missing, invalid, or expired.

    When Keycloak is disabled (``KEYCLOAK_ENABLED=false``) or unreachable,
    a synthetic Admin user is returned so the application remains usable in
    development environments.
    """
    if not _is_keycloak_enabled():
        user = _dev_user()
        request.state.current_user = user
        return user

    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    adapter = _get_keycloak_adapter()

    try:
        user = await adapter.get_current_user(credentials.credentials)
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except Exception as exc:
        # Keycloak unreachable -- fall back to dev mode.
        logger.warning(
            "Keycloak unreachable, falling back to dev user: %s", exc,
        )
        user = _dev_user()

    # Attach user to request state for downstream middleware / handlers.
    request.state.current_user = user
    return user


async def get_current_user_claims(
    credentials: HTTPAuthorizationCredentials | None = Depends(_security),
) -> dict:
    """FastAPI dependency: validate the token and return raw claims dict.

    Useful when you need claims but not the full User entity.
    """
    if not _is_keycloak_enabled():
        return {"sub": "00000000-0000-0000-0000-000000000000", "realm_access": {"roles": ["Admin"]}}

    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    adapter = _get_keycloak_adapter()

    try:
        return await adapter.validate_token(credentials.credentials)
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


# Type alias for convenient injection.
CurrentUser = Annotated[User, Depends(get_current_user)]


# ---------------------------------------------------------------------------
# Role enforcement dependencies
# ---------------------------------------------------------------------------

def require_role(role: str | Role) -> Callable:
    """Dependency factory: require the user to have a specific role.

    Usage::

        @router.delete("/users/{id}", dependencies=[Depends(require_role(Role.ADMIN))])
        async def delete_user(...): ...
    """
    target = Role(role) if isinstance(role, str) else role

    async def _check(user: User = Depends(get_current_user)) -> User:
        if not _is_keycloak_enabled():
            return user
        if user.role != target:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{target.value}' required. Your role: '{user.role.value}'.",
            )
        return user

    return _check


def require_any_role(roles: list[str | Role]) -> Callable:
    """Dependency factory: require the user to have at least one of the given roles.

    Usage::

        @router.post("/simulations", dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))])
        async def create_sim(...): ...
    """
    targets = {Role(r) if isinstance(r, str) else r for r in roles}

    async def _check(user: User = Depends(get_current_user)) -> User:
        if not _is_keycloak_enabled():
            return user
        if user.role not in targets:
            allowed = ", ".join(sorted(r.value for r in targets))
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"One of [{allowed}] roles required. Your role: '{user.role.value}'.",
            )
        return user

    return _check


# ---------------------------------------------------------------------------
# Row-level security helpers
# ---------------------------------------------------------------------------

def filter_by_ownership(
    items: list,
    user: User,
    owner_field: str = "owner_id",
) -> list:
    """Filter a list of items so non-Admin users only see their own resources.

    Admin users see everything. Engineers see only their own items.
    Viewers see only their own items.
    """
    if user.role == Role.ADMIN:
        return items

    user_id = user.id
    return [
        item
        for item in items
        if getattr(item, owner_field, None) == user_id
    ]


def check_resource_ownership(
    resource: object,
    user: User,
    owner_field: str = "owner_id",
) -> None:
    """Raise 403 if the user doesn't own the resource and isn't Admin."""
    if user.role == Role.ADMIN:
        return
    resource_owner = getattr(resource, owner_field, None)
    if resource_owner != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this resource.",
        )


def enforce_read_only(user: User) -> None:
    """Raise 403 if the user is a Viewer (read-only role).

    Call this at the start of any create/update/delete endpoint.
    """
    if user.role == Role.VIEWER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Viewers have read-only access. Cannot create, modify, or delete resources.",
        )


# ---------------------------------------------------------------------------
# Per-role rate limiting middleware
# ---------------------------------------------------------------------------

# Requests per minute per role.
_RATE_LIMITS: dict[Role, int] = {
    Role.ADMIN: 0,        # 0 = unlimited
    Role.ENGINEER: 100,
    Role.VIEWER: 30,
}


class _RoleBucket:
    """Simple sliding-window rate limiter per user."""

    __slots__ = ("_timestamps", "_window")

    def __init__(self, window: float = 60.0) -> None:
        self._timestamps: list[float] = []
        self._window = window

    def allow(self, limit: int) -> bool:
        """Return True if the request is within limits."""
        if limit <= 0:
            return True
        now = time.time()
        cutoff = now - self._window
        self._timestamps = [t for t in self._timestamps if t > cutoff]
        if len(self._timestamps) >= limit:
            return False
        self._timestamps.append(now)
        return True

    @property
    def remaining(self) -> int:
        now = time.time()
        cutoff = now - self._window
        active = [t for t in self._timestamps if t > cutoff]
        return max(0, len(active))


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Per-role rate limiting middleware.

    Checks the ``request.state.current_user`` (set by ``get_current_user``
    dependency) and applies the corresponding rate limit.
    Public endpoints (no user on state) are not rate-limited.
    """

    def __init__(self, app, rate_limits: dict[Role, int] | None = None) -> None:
        super().__init__(app)
        self._limits = rate_limits or _RATE_LIMITS
        self._buckets: dict[str, _RoleBucket] = defaultdict(
            lambda: _RoleBucket(window=60.0)
        )

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        response = await call_next(request)

        # Check rate limit after the request (so get_current_user has run).
        user: User | None = getattr(request.state, "current_user", None)
        if user is None:
            return response

        limit = self._limits.get(user.role, 30)
        if limit <= 0:
            # Unlimited.
            return response

        bucket_key = f"{user.id}:{user.role.value}"
        bucket = self._buckets[bucket_key]

        if not bucket.allow(limit):
            return Response(
                content='{"detail":"Rate limit exceeded. Try again later."}',
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                media_type="application/json",
                headers={
                    "Retry-After": "60",
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                },
            )

        remaining = max(0, limit - bucket.remaining)
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)

        return response
