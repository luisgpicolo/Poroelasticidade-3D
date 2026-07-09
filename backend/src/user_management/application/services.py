"""User Management application services (use-case orchestration layer)."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Any

from passlib.context import CryptContext

from src.shared.exceptions import AuthorizationError, DomainError
from src.user_management.domain.entities import Project, Role, User
from src.user_management.domain.events import (
    UserDeactivated,
    UserRegistered,
    UserRoleAssigned,
)
from src.user_management.domain.ports import AuthPort, UserRepositoryPort

logger = logging.getLogger(__name__)

_pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")


async def _safe_publish(event_bus: Any | None, event: Any) -> None:
    """Publish a domain event, never letting event errors break the use-case."""
    if event_bus is None:
        return
    try:
        await event_bus.publish(event)
    except Exception:
        logger.exception(
            "Failed to publish %s event", type(event).__name__
        )


class AuthService:
    """Orchestrates authentication use-cases by delegating to ports."""

    def __init__(self, auth_adapter: AuthPort, user_repo: UserRepositoryPort) -> None:
        self._auth = auth_adapter
        self._user_repo = user_repo

    async def login(self, username: str, password: str) -> str:
        """Authenticate and return an access token."""
        return await self._auth.authenticate(username, password)

    async def current_user(self, token: str) -> User:
        """Return the user associated with the given token."""
        return await self._auth.get_current_user(token)

    async def validate(self, token: str) -> dict:
        """Validate a token and return its claims."""
        return await self._auth.validate_token(token)


class UserService:
    """Orchestrates user CRUD use-cases.

    Args:
        user_repo: Persistence port for users.
        event_bus: Optional ``EventBus`` used to publish User Management
            domain events (``UserRegistered``, ``UserRoleAssigned``,
            ``UserDeactivated``). When ``None`` the service works exactly
            as before, without event emission.
    """

    def __init__(
        self,
        user_repo: UserRepositoryPort,
        event_bus: Any | None = None,
    ) -> None:
        self._repo = user_repo
        self._event_bus = event_bus

    async def register(
        self,
        username: str,
        email: str,
        full_name: str,
        password: str,
        role: Role = Role.VIEWER,
    ) -> User:
        """Register a new user and emit ``UserRegistered``."""
        existing = await self._repo.get_by_username(username)
        if existing is not None:
            raise DomainError(f"Username '{username}' is already taken.")

        user = User(
            username=username,
            email=email,
            full_name=full_name,
            hashed_password=_pwd_ctx.hash(password),
            role=role,
        )
        created = await self._repo.create(user)

        await _safe_publish(
            self._event_bus,
            UserRegistered(
                user_id=created.id,
                username=created.username,
                email=str(created.email),
                role=created.role.value,
                auth_provider="local",
            ),
        )
        return created

    async def get_user(self, user_id: uuid.UUID) -> User | None:
        """Get a user by ID."""
        return await self._repo.get(user_id)

    async def list_users(self, *, offset: int = 0, limit: int = 100) -> list[User]:
        """Return a paginated user list."""
        return await self._repo.list(offset=offset, limit=limit)

    async def update_user(
        self,
        user_id: uuid.UUID,
        *,
        full_name: str | None = None,
        email: str | None = None,
        role: Role | None = None,
        is_active: bool | None = None,
    ) -> User:
        """Partially update a user.

        Emits ``UserRoleAssigned`` when the role changes and
        ``UserDeactivated`` when the account is disabled.
        """
        user = await self._repo.get(user_id)
        if user is None:
            raise DomainError(f"User {user_id} not found.")

        previous_role = user.role
        was_active = user.is_active

        if full_name is not None:
            user.full_name = full_name
        if email is not None:
            user.email = email
        if role is not None:
            user.role = role
        if is_active is not None:
            user.is_active = is_active

        user.updated_at = datetime.utcnow()
        updated = await self._repo.update(user)

        if role is not None and role != previous_role:
            await _safe_publish(
                self._event_bus,
                UserRoleAssigned(
                    user_id=updated.id,
                    previous_role=previous_role.value,
                    new_role=updated.role.value,
                ),
            )
        if was_active and is_active is False:
            await _safe_publish(
                self._event_bus,
                UserDeactivated(user_id=updated.id, reason="deactivated via update"),
            )
        return updated

    async def delete_user(
        self,
        user_id: uuid.UUID,
        *,
        requester: User,
    ) -> bool:
        """Delete a user. Only admins may delete users."""
        if requester.role != Role.ADMIN:
            raise AuthorizationError("Only admins can delete users.")
        return await self._repo.delete(user_id)


class ProjectService:
    """Orchestrates project-level use-cases."""

    def __init__(self) -> None:
        self._projects: dict[uuid.UUID, Project] = {}

    async def create_project(self, name: str, owner_id: uuid.UUID) -> Project:
        """Create a new project."""
        project = Project(name=name, owner_id=owner_id)
        self._projects[project.id] = project
        return project

    async def get_project(self, project_id: uuid.UUID) -> Project | None:
        """Retrieve a project by ID."""
        return self._projects.get(project_id)

    async def list_projects(self, owner_id: uuid.UUID | None = None) -> list[Project]:
        """List projects, optionally filtered by owner."""
        projects = list(self._projects.values())
        if owner_id is not None:
            projects = [p for p in projects if p.owner_id == owner_id]
        return projects

    async def delete_project(
        self,
        project_id: uuid.UUID,
        *,
        requester: User,
    ) -> bool:
        """Delete a project. Owner or admin only."""
        project = self._projects.get(project_id)
        if project is None:
            return False
        if requester.role != Role.ADMIN and requester.id != project.owner_id:
            raise AuthorizationError(
                "Only the project owner or an admin can delete a project."
            )
        del self._projects[project_id]
        return True
