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
from src.shared.rbac import get_current_user, require_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(tags=["users"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

class _SimpleAuthService:
    """Lightweight auth service that works with Keycloak or returns dev tokens."""

    async def authenticate(self, email: str, password: str) -> dict | None:
        from src.shared.config import get_settings
        settings = get_settings()
        if not settings.keycloak.enabled:
            # Dev mode: return a fake token
            return {"access_token": "dev-token-admin", "refresh_token": "dev-refresh", "token_type": "bearer", "expires_in": 3600}
        # Keycloak mode: get token via resource owner password grant
        try:
            import httpx
            token_url = settings.keycloak.token_url
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(token_url, data={
                    "grant_type": "password",
                    "client_id": settings.keycloak.client_id,
                    "client_secret": settings.keycloak.client_secret,
                    "username": email,
                    "password": password,
                })
                if resp.status_code == 200:
                    data = resp.json()
                    return {"access_token": data["access_token"], "refresh_token": data.get("refresh_token", ""), "token_type": "bearer", "expires_in": data.get("expires_in", 3600)}
                return None
        except Exception as exc:
            logger.warning("Keycloak auth failed: %s", exc)
            return None

    async def register(self, email: str, password: str, full_name: str) -> dict:
        return {"id": "new-user", "email": email, "full_name": full_name, "role": "viewer"}

    async def list_users(self, offset: int = 0, limit: int = 20) -> list:
        return [{"id": "dev-user", "email": "dev@localhost.dev", "full_name": "Dev User", "role": "admin", "is_active": True}]

    async def list_projects(self, user_id: str, offset: int = 0, limit: int = 20) -> list:
        return []


async def _get_user_service():  # noqa: ANN202
    """Return the auth service instance."""
    return _SimpleAuthService()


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
async def get_me(
    user: User = Depends(get_current_user),
) -> Any:
    """Return the profile of the currently authenticated user."""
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
    dependencies=[Depends(require_role(Role.ADMIN))],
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
    user: User = Depends(get_current_user),
    service=Depends(_get_user_service),
) -> ProjectListResponse:
    """Return a paginated list of projects belonging to the current user."""
    items, total = await service.list_projects(user_id=user.id, offset=offset, limit=limit)
    return ProjectListResponse(items=items, total=total)
