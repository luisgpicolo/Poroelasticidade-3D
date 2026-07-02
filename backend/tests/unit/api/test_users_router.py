"""Unit tests for the users router (project listing)."""

from __future__ import annotations

import asyncio
import uuid

import pytest

pytest.importorskip("fastapi")
users = pytest.importorskip("src.api.routers.users")

from src.api.schemas.user import ProjectListResponse  # noqa: E402


class _DummyUser:
    id = uuid.UUID("00000000-0000-0000-0000-000000000000")


class TestListProjects:
    def test_returns_paginated_response(self) -> None:
        service = users._SimpleAuthService()
        response = asyncio.run(users.list_projects(
            offset=0, limit=20, user=_DummyUser(), service=service,
        ))
        assert isinstance(response, ProjectListResponse)
        assert response.items == []
        assert response.total == 0

    def test_service_returns_plain_list(self) -> None:
        service = users._SimpleAuthService()
        projects = asyncio.run(
            service.list_projects(user_id="dev", offset=0, limit=20)
        )
        assert isinstance(projects, list)
