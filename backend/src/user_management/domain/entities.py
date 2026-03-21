"""User Management domain entities."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


class Role(str, enum.Enum):
    """User roles within the system."""

    ADMIN = "admin"
    ENGINEER = "engineer"
    VIEWER = "viewer"


class User(BaseModel):
    """Domain entity representing a system user."""

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    username: str = Field(..., min_length=3, max_length=64)
    email: EmailStr
    full_name: str = Field(..., min_length=1, max_length=128)
    hashed_password: str
    role: Role = Role.VIEWER
    is_active: bool = True
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class Project(BaseModel):
    """Domain entity representing a simulation project."""

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str = Field(..., min_length=1, max_length=256)
    owner_id: uuid.UUID
    created_at: datetime = Field(default_factory=datetime.utcnow)

    model_config = {"from_attributes": True}
