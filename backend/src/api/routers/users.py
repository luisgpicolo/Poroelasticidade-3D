"""Authentication and user management endpoints."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from src.api.schemas.user import (
    LoginRequest,
    ProjectListResponse,
    RegisterRequest,
    TokenResponse,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["users"])


# ---------------------------------------------------------------------------
# RBAC helpers -- no-op fallback when RBAC module is not available
# ---------------------------------------------------------------------------

def _noop_dependency():
    """No-op dependency used when RBAC is unavailable."""
    return None


def _get_authenticated_user():
    """Return the get_current_user dependency, or a no-op fallback."""
    try:
        from src.shared.rbac import get_current_user
        return get_current_user
    except Exception:
        return _noop_dependency


def _require_role_safe(role: str):
    """Return a role-check dependency, falling back to no-op."""
    try:
        from src.shared.rbac import require_role
        return require_role(role)
    except Exception:
        return _noop_dependency


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_user_service():  # noqa: ANN202
    """Return the user/auth service instance."""
    try:
        from src.user_management.service import UserService  # type: ignore[import-untyped]
        return UserService()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="User service is not available",
        )


# ---------------------------------------------------------------------------
# Auth endpoints
# ---------------------------------------------------------------------------

@router.post(
    "/auth/login",
    response_model=TokenResponse,
    summary="Login",
)
async def login(
    payload: LoginRequest,
    service=Depends(_get_user_service),
) -> TokenResponse:
    """Authenticate with email and password via Keycloak."""
    tokens = await service.authenticate(payload.email, payload.password)
    if tokens is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return tokens


@router.post(
    "/auth/register",
    response_model=UserProfile,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user",
)
async def register(
    payload: RegisterRequest,
    service=Depends(_get_user_service),
) -> UserProfile:
    """Create a new user account."""
    user = await service.register(
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email already exists",
        )
    return user


# ---------------------------------------------------------------------------
# User endpoints
# ---------------------------------------------------------------------------

@router.get(
    "/me",
    response_model=UserProfile,
    summary="Get current user",
)
async def get_current_user(
    user: Any = Depends(_get_authenticated_user()),
) -> Any:
    """Return the profile of the currently authenticated user."""
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    return UserProfile(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        is_active=getattr(user, "is_active", True),
        created_at=getattr(user, "created_at", None),
    )


@router.get(
    "/users",
    summary="List all users",
    dependencies=[Depends(_require_role_safe("Admin"))],
)
async def list_users(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    service=Depends(_get_user_service),
) -> Any:
    """Return a paginated list of all users. Requires Admin role."""
    users = await service.list_users(offset=offset, limit=limit)
    return {"items": users, "total": len(users), "offset": offset, "limit": limit}


@router.get(
    "/projects",
    response_model=ProjectListResponse,
    summary="List user projects",
)
async def list_projects(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    user: Any = Depends(_get_authenticated_user()),
    service=Depends(_get_user_service),
) -> ProjectListResponse:
    """Return a paginated list of projects belonging to the current user."""
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    items, total = await service.list_projects(user_id=user.id, offset=offset, limit=limit)
    return ProjectListResponse(items=items, total=total)
