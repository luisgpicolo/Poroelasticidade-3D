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

logger = logging.getLogger(__name__)

router = APIRouter(tags=["users"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_user_service():  # noqa: ANN202
    """Return the user/auth service instance."""
    from backend.src.user_management.service import UserService  # type: ignore[import-untyped]

    return UserService()


async def _get_current_user() -> UserProfile:
    """Extract and validate the current user from the request.

    In production this reads the JWT from the Authorization header and
    resolves the user.  Implemented as a dependency so it can be easily
    overridden in tests.
    """
    # Placeholder: real implementation will decode JWT and query the DB.
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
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
    """Authenticate with email and password.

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
    user: UserProfile = Depends(_get_current_user),
) -> UserProfile:
    """Return the profile of the currently authenticated user."""
    return user


@router.get(
    "/projects",
    response_model=ProjectListResponse,
    summary="List user projects",
)
async def list_projects(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    user: UserProfile = Depends(_get_current_user),
    service=Depends(_get_user_service),
) -> ProjectListResponse:
    """Return a paginated list of projects belonging to the current user."""
    items, total = await service.list_projects(user_id=user.id, offset=offset, limit=limit)
    return ProjectListResponse(items=items, total=total)
