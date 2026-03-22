"""User Management domain ports (hexagonal architecture interfaces)."""

from __future__ import annotations

import abc
import uuid

from src.user_management.domain.entities import User


class AuthPort(abc.ABC):
    """Port for authentication operations."""

    @abc.abstractmethod
    async def authenticate(self, username: str, password: str) -> str:
        """Authenticate a user and return an access token.

        Raises:
            AuthenticationError: If credentials are invalid.
        """

    @abc.abstractmethod
    async def validate_token(self, token: str) -> dict:
        """Validate a JWT token and return decoded claims.

        Raises:
            AuthenticationError: If the token is invalid or expired.
        """

    @abc.abstractmethod
    async def get_current_user(self, token: str) -> User:
        """Extract and return the current user from a valid token.

        Raises:
            AuthenticationError: If the token is invalid.
            SimulationNotFoundError: If the user no longer exists.
        """


class UserRepositoryPort(abc.ABC):
    """Port for user persistence operations."""

    @abc.abstractmethod
    async def create(self, user: User) -> User:
        """Persist a new user and return it with generated fields populated."""

    @abc.abstractmethod
    async def get(self, user_id: uuid.UUID) -> User | None:
        """Retrieve a user by ID, or None if not found."""

    @abc.abstractmethod
    async def get_by_username(self, username: str) -> User | None:
        """Retrieve a user by username, or None if not found."""

    @abc.abstractmethod
    async def list(self, *, offset: int = 0, limit: int = 100) -> list[User]:
        """Return a paginated list of users."""

    @abc.abstractmethod
    async def update(self, user: User) -> User:
        """Update an existing user and return the updated entity."""

    @abc.abstractmethod
    async def delete(self, user_id: uuid.UUID) -> bool:
        """Delete a user by ID. Returns True if the user was deleted."""
