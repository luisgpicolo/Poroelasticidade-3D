"""User Management application services (use-case orchestration layer)."""

from __future__ import annotations

import uuid
from datetime import datetime

from passlib.context import CryptContext

from src.shared.exceptions import AuthenticationError, AuthorizationError, DomainError
from src.user_management.domain.entities import Project, Role, User
from src.user_management.domain.ports import AuthPort, UserRepositoryPort

_pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")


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
    """Orchestrates user CRUD use-cases."""

    def __init__(self, user_repo: UserRepositoryPort) -> None:
        self._repo = user_repo

    async def register(
        self,
        username: str,
        email: str,
        full_name: str,
        password: str,
        role: Role = Role.VIEWER,
    ) -> User:
        """Register a new user."""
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
        return await self._repo.create(user)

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
        """Partially update a user."""
        user = await self._repo.get(user_id)
        if user is None:
            raise DomainError(f"User {user_id} not found.")

        if full_name is not None:
            user.full_name = full_name
        if email is not None:
            user.email = email
        if role is not None:
            user.role = role
        if is_active is not None:
            user.is_active = is_active

        user.updated_at = datetime.utcnow()
        return await self._repo.update(user)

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
