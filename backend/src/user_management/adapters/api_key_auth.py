"""API Key authentication adapter.

Features:
- 256-bit random key generation (base64 encoded)
- SHA-256 hashed storage in PostgreSQL
- Validation middleware (X-API-Key header)
- Key rotation (create new, deprecate old)
- Key scoping (read-only, read-write, admin)
- Usage tracking (last_used_at, request_count)
- Revocation support
"""

from __future__ import annotations

import hashlib
import logging
import os
import secrets
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

import sqlalchemy as sa
from fastapi import Depends, HTTPException, Request, Security, status
from fastapi.security import APIKeyHeader
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from src.shared.database import Base, get_session

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Key scope enumeration
# ---------------------------------------------------------------------------

class ApiKeyScope(str, Enum):
    """Permissions scope for an API key."""

    READ_ONLY = "read_only"
    READ_WRITE = "read_write"
    ADMIN = "admin"


# Mapping from scope to allowed HTTP methods.
_SCOPE_METHODS: dict[ApiKeyScope, set[str]] = {
    ApiKeyScope.READ_ONLY: {"GET", "HEAD", "OPTIONS"},
    ApiKeyScope.READ_WRITE: {"GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"},
    ApiKeyScope.ADMIN: {"GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"},
}


# ---------------------------------------------------------------------------
# SQLAlchemy ORM model
# ---------------------------------------------------------------------------

class ApiKeyModel(Base):
    """SQLAlchemy model for the api_keys table."""

    __tablename__ = "api_keys"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(
        sa.String(128), nullable=False
    )
    key_hash: Mapped[str] = mapped_column(
        sa.String(64), nullable=False, unique=True, index=True
    )
    key_prefix: Mapped[str] = mapped_column(
        sa.String(8), nullable=False,
        comment="First 8 chars of the key for identification"
    )
    scope: Mapped[str] = mapped_column(
        sa.String(16), nullable=False, default=ApiKeyScope.READ_ONLY.value
    )
    is_active: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=True
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    last_used_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    request_count: Mapped[int] = mapped_column(
        sa.Integer, nullable=False, default=0
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    metadata_: Mapped[dict | None] = mapped_column(
        "metadata", JSONB, nullable=True
    )

    def __repr__(self) -> str:
        return f"<ApiKey {self.key_prefix}... user={self.user_id} scope={self.scope}>"


# ---------------------------------------------------------------------------
# Key generation and hashing
# ---------------------------------------------------------------------------

def generate_api_key() -> str:
    """Generate a 256-bit cryptographically random API key, base64url encoded.

    Returns a string like ``poro_k_<base64url>`` with a recognisable prefix.
    """
    raw_bytes = secrets.token_bytes(32)  # 256 bits
    encoded = secrets.token_urlsafe(32)
    return f"poro_k_{encoded}"


def hash_api_key(raw_key: str) -> str:
    """Hash an API key using SHA-256 for storage."""
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def get_key_prefix(raw_key: str) -> str:
    """Extract the first 8 characters of a key for identification."""
    return raw_key[:8]


# ---------------------------------------------------------------------------
# API Key service
# ---------------------------------------------------------------------------

class ApiKeyService:
    """Service for managing API keys."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create_key(
        self,
        user_id: uuid.UUID,
        name: str,
        scope: ApiKeyScope = ApiKeyScope.READ_ONLY,
        expires_at: datetime | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> tuple[str, ApiKeyModel]:
        """Create a new API key for a user.

        Returns:
            A tuple of (raw_key, model). The raw key is only returned once
            and must be shown to the user immediately.
        """
        raw_key = generate_api_key()
        key_hash = hash_api_key(raw_key)
        prefix = get_key_prefix(raw_key)

        model = ApiKeyModel(
            id=uuid.uuid4(),
            user_id=user_id,
            name=name,
            key_hash=key_hash,
            key_prefix=prefix,
            scope=scope.value,
            is_active=True,
            created_at=datetime.now(timezone.utc),
            expires_at=expires_at,
            request_count=0,
            metadata_=metadata,
        )

        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)

        logger.info("API key created for user %s (prefix=%s)", user_id, prefix)
        return raw_key, model

    async def validate_key(self, raw_key: str) -> ApiKeyModel | None:
        """Validate an API key and return its model if valid.

        Also updates usage tracking (last_used_at, request_count).
        Returns None if the key is invalid, expired, or revoked.
        """
        key_hash = hash_api_key(raw_key)

        stmt = sa.select(ApiKeyModel).where(ApiKeyModel.key_hash == key_hash)
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()

        if model is None:
            return None

        # Check if key is active.
        if not model.is_active:
            return None

        # Check if key has been revoked.
        if model.revoked_at is not None:
            return None

        # Check expiration.
        if model.expires_at is not None:
            if datetime.now(timezone.utc) > model.expires_at:
                return None

        # Update usage tracking.
        model.last_used_at = datetime.now(timezone.utc)
        model.request_count += 1
        await self._session.flush()

        return model

    async def revoke_key(self, key_id: uuid.UUID, user_id: uuid.UUID) -> bool:
        """Revoke an API key.

        Returns True if the key was found and revoked, False otherwise.
        """
        stmt = sa.select(ApiKeyModel).where(
            ApiKeyModel.id == key_id,
            ApiKeyModel.user_id == user_id,
        )
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()

        if model is None:
            return False

        model.is_active = False
        model.revoked_at = datetime.now(timezone.utc)
        await self._session.flush()

        logger.info("API key revoked: %s (user=%s)", key_id, user_id)
        return True

    async def rotate_key(
        self,
        key_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> tuple[str, ApiKeyModel] | None:
        """Rotate an API key: create a new one and revoke the old one.

        Returns:
            A tuple of (new_raw_key, new_model) or None if the old key
            was not found.
        """
        # Find the old key.
        stmt = sa.select(ApiKeyModel).where(
            ApiKeyModel.id == key_id,
            ApiKeyModel.user_id == user_id,
            ApiKeyModel.is_active.is_(True),
        )
        result = await self._session.execute(stmt)
        old_model = result.scalar_one_or_none()

        if old_model is None:
            return None

        # Create new key with same scope and name.
        new_raw_key, new_model = await self.create_key(
            user_id=user_id,
            name=f"{old_model.name} (rotated)",
            scope=ApiKeyScope(old_model.scope),
            expires_at=old_model.expires_at,
            metadata={"rotated_from": str(old_model.id)},
        )

        # Revoke the old key.
        old_model.is_active = False
        old_model.revoked_at = datetime.now(timezone.utc)
        await self._session.flush()

        logger.info(
            "API key rotated: old=%s -> new=%s (user=%s)",
            key_id,
            new_model.id,
            user_id,
        )
        return new_raw_key, new_model

    async def list_keys(
        self,
        user_id: uuid.UUID,
        *,
        include_revoked: bool = False,
    ) -> list[ApiKeyModel]:
        """List all API keys for a user."""
        stmt = sa.select(ApiKeyModel).where(
            ApiKeyModel.user_id == user_id
        ).order_by(ApiKeyModel.created_at.desc())

        if not include_revoked:
            stmt = stmt.where(ApiKeyModel.is_active.is_(True))

        result = await self._session.execute(stmt)
        return list(result.scalars().all())

    async def get_key(self, key_id: uuid.UUID) -> ApiKeyModel | None:
        """Get a single API key by ID."""
        stmt = sa.select(ApiKeyModel).where(ApiKeyModel.id == key_id)
        result = await self._session.execute(stmt)
        return result.scalar_one_or_none()


# ---------------------------------------------------------------------------
# FastAPI security dependency
# ---------------------------------------------------------------------------

_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


async def get_api_key_user(
    request: Request,
    api_key: str | None = Security(_api_key_header),
) -> ApiKeyModel | None:
    """FastAPI dependency: validate X-API-Key header if present.

    Returns the ApiKeyModel if valid, None if no key was provided.
    Raises HTTP 401 if a key was provided but is invalid.
    Raises HTTP 403 if the key scope doesn't allow the HTTP method.
    """
    if api_key is None:
        return None

    # Get a session for validation.
    async for session in get_session():
        service = ApiKeyService(session)
        model = await service.validate_key(api_key)

        if model is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired API key.",
                headers={"WWW-Authenticate": "ApiKey"},
            )

        # Check scope against HTTP method.
        scope = ApiKeyScope(model.scope)
        allowed_methods = _SCOPE_METHODS.get(scope, set())
        if request.method not in allowed_methods:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"API key scope '{scope.value}' does not permit "
                    f"{request.method} requests."
                ),
            )

        # Attach the API key user_id to request state for downstream use.
        request.state.api_key_user_id = model.user_id
        request.state.api_key_scope = scope

        return model

    # Should not reach here, but just in case.
    return None
