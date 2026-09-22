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
        """Create a user account.

        Accounts live in Keycloak; this API owns no user store, so there is
        nowhere to persist a new account. Raising here keeps the endpoint
        honest instead of returning a profile that does not exist anywhere.

        Raises:
            NotImplementedError: Always, with the message shown to the caller.
        """
        from src.shared.config import get_settings
        settings = get_settings()
        if not settings.keycloak.enabled:
            raise NotImplementedError(
                "User registration is unavailable: this deployment runs with "
                "Keycloak disabled (KEYCLOAK_ENABLED=false) and has no local "
                "user store. Any credentials are accepted by "
                "POST /api/v1/auth/login while in development mode."
            )
        raise NotImplementedError(
            "User registration is not exposed by this API. Create the account in "
            f"the Keycloak realm '{settings.keycloak.realm}' "
            f"({settings.keycloak.server_url}) and then sign in with "
            "POST /api/v1/auth/login."
        )

    async def list_users(self, offset: int = 0, limit: int = 20) -> list:
        from src.shared.rbac import _dev_user
        dev_user = _dev_user()
        return [{
            "id": str(dev_user.id),
            "email": dev_user.email,
            "full_name": dev_user.full_name,
            "role": dev_user.role.value,
            "is_active": dev_user.is_active,
        }]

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
    responses={
        501: {"description": "Registration is handled by Keycloak, not by this API"},
        409: {"description": "A user with this email already exists"},
    },
)
async def register(
    payload: RegisterRequest,
    service=Depends(_get_user_service),
) -> UserProfile:
    """Create a new user account.

    Identities are owned by Keycloak: this API has no local user store, so the
    endpoint reports 501 with the concrete step to take instead of returning a
    profile that is never persisted (which previously failed response
    validation and surfaced as a 500).
    """
    try:
        user = await service.register(
            email=payload.email,
            password=payload.password,
            full_name=payload.full_name,
        )
    except NotImplementedError as exc:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail=str(exc),
        ) from None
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
    items = await service.list_projects(user_id=user.id, offset=offset, limit=limit)
    return ProjectListResponse(items=items, total=len(items))
