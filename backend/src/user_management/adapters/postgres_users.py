"""PostgreSQL adapter for the UserRepositoryPort using SQLAlchemy async."""

from __future__ import annotations

import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from src.shared.database import Base
from src.user_management.domain.entities import Role, User
from src.user_management.domain.ports import UserRepositoryPort


class UserModel(Base):
    """SQLAlchemy ORM model for the users table."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        sa.Uuid, primary_key=True, default=uuid.uuid4
    )
    username: Mapped[str] = mapped_column(
        sa.String(64), unique=True, nullable=False, index=True
    )
    email: Mapped[str] = mapped_column(sa.String(256), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(sa.String(128), nullable=False)
    hashed_password: Mapped[str] = mapped_column(sa.Text, nullable=False)
    role: Mapped[str] = mapped_column(
        sa.String(16), nullable=False, default=Role.VIEWER.value
    )
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )
    updated_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )

    def to_domain(self) -> User:
        """Map ORM model to domain entity."""
        return User(
            id=self.id,
            username=self.username,
            email=self.email,
            full_name=self.full_name,
            hashed_password=self.hashed_password,
            role=Role(self.role),
            is_active=self.is_active,
            created_at=self.created_at,
            updated_at=self.updated_at,
        )

    @staticmethod
    def from_domain(user: User) -> "UserModel":
        """Map domain entity to ORM model."""
        return UserModel(
            id=user.id,
            username=user.username,
            email=user.email,
            full_name=user.full_name,
            hashed_password=user.hashed_password,
            role=user.role.value,
            is_active=user.is_active,
            created_at=user.created_at,
            updated_at=user.updated_at,
        )


class PostgresUserRepository(UserRepositoryPort):
    """Concrete adapter that persists users in PostgreSQL via SQLAlchemy."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, user: User) -> User:
        model = UserModel.from_domain(user)
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return model.to_domain()

    async def get(self, user_id: uuid.UUID) -> User | None:
        stmt = sa.select(UserModel).where(UserModel.id == user_id)
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()
        return model.to_domain() if model else None

    async def get_by_username(self, username: str) -> User | None:
        stmt = sa.select(UserModel).where(UserModel.username == username)
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()
        return model.to_domain() if model else None

    async def list(self, *, offset: int = 0, limit: int = 100) -> list[User]:
        stmt = (
            sa.select(UserModel)
            .order_by(UserModel.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self._session.execute(stmt)
        return [row.to_domain() for row in result.scalars().all()]

    async def update(self, user: User) -> User:
        stmt = sa.select(UserModel).where(UserModel.id == user.id)
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()
        if model is None:
            raise ValueError(f"User {user.id} not found in database.")

        model.username = user.username
        model.email = user.email
        model.full_name = user.full_name
        model.hashed_password = user.hashed_password
        model.role = user.role.value
        model.is_active = user.is_active
        model.updated_at = user.updated_at

        await self._session.flush()
        await self._session.refresh(model)
        return model.to_domain()

    async def delete(self, user_id: uuid.UUID) -> bool:
        stmt = sa.select(UserModel).where(UserModel.id == user_id)
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()
        if model is None:
            return False
        await self._session.delete(model)
        await self._session.flush()
        return True
