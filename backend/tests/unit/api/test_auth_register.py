"""Contract for ``POST /api/v1/auth/register``.

Registration used to answer 500 (``ResponseValidationError``: the service
returned the literal id ``"new-user"`` against ``UserProfile.id: UUID``). The
API owns no user store, so the endpoint must say so explicitly instead.
"""

from __future__ import annotations

import asyncio

import pytest
from fastapi import HTTPException

pytest.importorskip("fastapi")
users = pytest.importorskip("src.api.routers.users")

from src.api.schemas.user import RegisterRequest, UserProfile  # noqa: E402


def _request() -> RegisterRequest:
    return RegisterRequest(
        email="new@example.com", password="Secret123!", full_name="New User"
    )


class TestRegister:
    def test_register_reports_501_with_an_actionable_message(self) -> None:
        service = users._SimpleAuthService()
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(users.register(payload=_request(), service=service))
        assert excinfo.value.status_code == 501
        detail = excinfo.value.detail
        assert "login" in detail.lower() or "keycloak" in detail.lower()

    def test_service_never_returns_a_profile_the_schema_rejects(self) -> None:
        """Whatever register() returns must satisfy the response model."""
        service = users._SimpleAuthService()
        try:
            user = asyncio.run(
                service.register(
                    email="new@example.com", password="Secret123!", full_name="New"
                )
            )
        except NotImplementedError:
            return
        UserProfile.model_validate(user)  # must not raise

    def test_conflict_is_still_reported_when_a_service_returns_none(self) -> None:
        class _ConflictingService:
            async def register(self, **_kwargs):
                return None

        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(users.register(payload=_request(), service=_ConflictingService()))
        assert excinfo.value.status_code == 409


class TestListUsers:
    def test_listed_ids_are_uuids(self) -> None:
        """The dev listing must match the identity the auth layer hands out."""
        import uuid

        service = users._SimpleAuthService()
        listed = asyncio.run(service.list_users())
        assert listed, "the development listing should not be empty"
        for entry in listed:
            uuid.UUID(entry["id"])  # must not raise
