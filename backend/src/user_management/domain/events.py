"""Domain events for the User Management bounded context.

Events capture meaningful state transitions in the user lifecycle:
registration (including Keycloak JIT provisioning), role assignment,
and deactivation. They follow the same frozen-dataclass pattern used by
the other bounded contexts and share the ``DomainEvent`` base from
``src.shared.events``.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from src.shared.events import DomainEvent

# ---------------------------------------------------------------------------
# User lifecycle events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class UserRegistered(DomainEvent):
    """Emitted when a new user account is created.

    This covers both self-service registration through the application
    service and just-in-time (JIT) provisioning from a validated Keycloak
    token.

    Attributes:
        user_id: UUID of the newly created user.
        username: Login name of the user.
        email: E-mail address of the user.
        role: Role assigned at creation time (e.g. "admin", "engineer",
            "viewer").
        auth_provider: Identity source ("local" or "keycloak").
    """

    user_id: uuid.UUID = field(default_factory=uuid.uuid4)
    username: str = ""
    email: str = ""
    role: str = "viewer"
    auth_provider: str = "local"


@dataclass(frozen=True)
class UserRoleAssigned(DomainEvent):
    """Emitted when a user's role changes.

    Attributes:
        user_id: UUID of the user.
        previous_role: Role before the change.
        new_role: Role after the change.
    """

    user_id: uuid.UUID = field(default_factory=uuid.uuid4)
    previous_role: str = ""
    new_role: str = ""


@dataclass(frozen=True)
class UserDeactivated(DomainEvent):
    """Emitted when a user account is deactivated (soft delete / disable).

    Attributes:
        user_id: UUID of the deactivated user.
        reason: Optional human-readable reason for deactivation.
    """

    user_id: uuid.UUID = field(default_factory=uuid.uuid4)
    reason: str = ""


# ---------------------------------------------------------------------------
# Event registry — maps event type names to classes for deserialisation
# ---------------------------------------------------------------------------

USER_MANAGEMENT_EVENT_REGISTRY: dict[str, type[DomainEvent]] = {
    cls.__name__: cls
    for cls in [
        UserRegistered,
        UserRoleAssigned,
        UserDeactivated,
    ]
}
