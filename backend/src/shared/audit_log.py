"""Structured audit logging to PostgreSQL.

Records all security-relevant events:
- Authentication events (login, logout, failed attempts)
- Mutation operations (create, update, delete)
- Admin actions
- API key operations

Each entry captures: user_id, action, resource, resource_id, ip_address,
user_agent, details (JSONB), and timestamp.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from src.shared.database import Base

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Audit action types
# ---------------------------------------------------------------------------

class AuditAction(str, Enum):
    """Enumeration of auditable actions."""

    # Authentication
    LOGIN_SUCCESS = "login_success"
    LOGIN_FAILURE = "login_failure"
    LOGOUT = "logout"
    TOKEN_REFRESH = "token_refresh"

    # API keys
    API_KEY_CREATED = "api_key_created"
    API_KEY_REVOKED = "api_key_revoked"
    API_KEY_ROTATED = "api_key_rotated"
    API_KEY_USED = "api_key_used"

    # CRUD operations
    RESOURCE_CREATED = "resource_created"
    RESOURCE_UPDATED = "resource_updated"
    RESOURCE_DELETED = "resource_deleted"

    # Admin actions
    USER_ROLE_CHANGED = "user_role_changed"
    USER_DEACTIVATED = "user_deactivated"
    USER_ACTIVATED = "user_activated"
    SETTINGS_CHANGED = "settings_changed"

    # Security events
    RATE_LIMIT_EXCEEDED = "rate_limit_exceeded"
    UNAUTHORIZED_ACCESS = "unauthorized_access"
    SUSPICIOUS_INPUT = "suspicious_input"


# ---------------------------------------------------------------------------
# SQLAlchemy ORM model
# ---------------------------------------------------------------------------

class AuditLogModel(Base):
    """SQLAlchemy model for the audit_log table."""

    __tablename__ = "audit_log"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    timestamp: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
        index=True,
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    action: Mapped[str] = mapped_column(
        sa.String(64), nullable=False, index=True
    )
    resource: Mapped[str | None] = mapped_column(
        sa.String(128), nullable=True, index=True
    )
    resource_id: Mapped[str | None] = mapped_column(
        sa.String(256), nullable=True
    )
    ip_address: Mapped[str | None] = mapped_column(
        sa.String(45), nullable=True  # IPv6 max length
    )
    user_agent: Mapped[str | None] = mapped_column(
        sa.String(512), nullable=True
    )
    details: Mapped[dict | None] = mapped_column(
        JSONB, nullable=True
    )

    def __repr__(self) -> str:
        return (
            f"<AuditLog {self.action} user={self.user_id} "
            f"resource={self.resource}/{self.resource_id}>"
        )


# ---------------------------------------------------------------------------
# Audit logger service
# ---------------------------------------------------------------------------

class AuditLogger:
    """Service for writing structured audit log entries to PostgreSQL."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def log(
        self,
        action: AuditAction | str,
        *,
        user_id: uuid.UUID | str | None = None,
        resource: str | None = None,
        resource_id: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> AuditLogModel:
        """Write an audit log entry.

        Args:
            action: The action that was performed.
            user_id: The user who performed the action (None for anonymous).
            resource: Type of resource acted upon (e.g. "simulation", "user").
            resource_id: Identifier of the specific resource.
            ip_address: Client IP address.
            user_agent: Client User-Agent header.
            details: Additional structured details (stored as JSONB).

        Returns:
            The created AuditLogModel instance.
        """
        action_value = action.value if isinstance(action, AuditAction) else str(action)
        uid = uuid.UUID(str(user_id)) if user_id is not None else None

        entry = AuditLogModel(
            id=uuid.uuid4(),
            timestamp=datetime.now(timezone.utc),
            user_id=uid,
            action=action_value,
            resource=resource,
            resource_id=str(resource_id) if resource_id is not None else None,
            ip_address=ip_address,
            user_agent=user_agent[:512] if user_agent else None,
            details=details,
        )

        self._session.add(entry)
        await self._session.flush()

        logger.info(
            "audit_event",
            extra={
                "audit_action": action_value,
                "user_id": str(uid) if uid else None,
                "resource": resource,
                "resource_id": resource_id,
            },
        )

        return entry

    async def log_auth_event(
        self,
        action: AuditAction,
        *,
        user_id: uuid.UUID | str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        success: bool = True,
        details: dict[str, Any] | None = None,
    ) -> AuditLogModel:
        """Convenience method for authentication events."""
        extra = {"success": success}
        if details:
            extra.update(details)
        return await self.log(
            action,
            user_id=user_id,
            resource="auth",
            ip_address=ip_address,
            user_agent=user_agent,
            details=extra,
        )

    async def log_mutation(
        self,
        action: AuditAction,
        *,
        user_id: uuid.UUID | str,
        resource: str,
        resource_id: str,
        ip_address: str | None = None,
        user_agent: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> AuditLogModel:
        """Convenience method for create/update/delete operations."""
        return await self.log(
            action,
            user_id=user_id,
            resource=resource,
            resource_id=resource_id,
            ip_address=ip_address,
            user_agent=user_agent,
            details=details,
        )

    async def log_admin_action(
        self,
        description: str,
        *,
        user_id: uuid.UUID | str,
        resource: str | None = None,
        resource_id: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> AuditLogModel:
        """Convenience method for admin actions."""
        extra = {"description": description}
        if details:
            extra.update(details)
        return await self.log(
            AuditAction.SETTINGS_CHANGED,
            user_id=user_id,
            resource=resource,
            resource_id=resource_id,
            ip_address=ip_address,
            user_agent=user_agent,
            details=extra,
        )


# ---------------------------------------------------------------------------
# FastAPI dependency
# ---------------------------------------------------------------------------

async def get_audit_logger(session: AsyncSession) -> AuditLogger:
    """FastAPI dependency that provides an AuditLogger bound to the request session."""
    return AuditLogger(session)
