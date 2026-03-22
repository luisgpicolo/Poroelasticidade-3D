"""Authentication and user management endpoints."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.src.api.schemas.user import (
    LoginRequest,
    ProjectListResponse,
    RegisterRequest,
    TokenResponse,
    UserProfile,
)
from shared.rbac import (
    CurrentUser,
    get_current_user as get_authenticated_user,
    require_role,
)
from user_management.domain.entities import User

logger = logging.getLogger(__name__)

router = APIRouter(tags=["users"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_user_service():  # noqa: ANN202
    """Return the user/auth service instance."""
    from backend.src.user_management.service import UserService  # type: ignore[import-untyped]

    return UserService()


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
    """Authenticate with email and password via Keycloak.

    Returns a JWT access/refresh token pair on success.
    """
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
    """Create a new user account.

    The email must be unique across the system.
    """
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
    user: CurrentUser,
) -> UserProfile:
    """Return the profile of the currently authenticated user."""
    return UserProfile(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        username=user.username,
        role=user.role.value,
        is_active=user.is_active,
    )


@router.get(
    "/users",
    summary="List all users",
    dependencies=[Depends(require_role("Admin"))],
)
async def list_users(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    service=Depends(_get_user_service),
):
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
    user: CurrentUser = None,
    service=Depends(_get_user_service),
) -> ProjectListResponse:
    """Return a paginated list of projects belonging to the current user."""
    items, total = await service.list_projects(user_id=user.id, offset=offset, limit=limit)
    return ProjectListResponse(items=items, total=total)
