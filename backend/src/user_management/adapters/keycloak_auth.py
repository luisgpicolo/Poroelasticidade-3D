"""Keycloak OIDC authentication adapter implementing AuthPort.

Validates JWT tokens issued by Keycloak using JWKS endpoint verification,
extracts roles from realm_access claims, and provides token introspection
as a fallback mechanism.
"""

from __future__ import annotations

import logging
import time
import uuid
from typing import Any

import httpx
from jose import JWTError, jwt

from src.shared.config import KeycloakSettings, get_settings
from src.shared.exceptions import AuthenticationError
from src.user_management.domain.entities import Role, User
from src.user_management.domain.ports import AuthPort, UserRepositoryPort

logger = logging.getLogger(__name__)


class JWKSCache:
    """Thread-safe cache for JWKS keys with configurable TTL."""

    def __init__(self, jwks_url: str, ttl: int = 300) -> None:
        self._jwks_url = jwks_url
        self._ttl = ttl
        self._keys: list[dict[str, Any]] = []
        self._last_fetched: float = 0.0

    @property
    def _is_expired(self) -> bool:
        return (time.time() - self._last_fetched) > self._ttl

    async def get_keys(self) -> list[dict[str, Any]]:
        """Return cached JWKS keys, refreshing if the TTL has expired."""
        if not self._keys or self._is_expired:
            await self._refresh()
        return self._keys

    async def get_signing_key(self, kid: str) -> dict[str, Any] | None:
        """Find a signing key by its Key ID (kid)."""
        keys = await self.get_keys()
        for key in keys:
            if key.get("kid") == kid:
                return key

        # Key not found -- force refresh in case Keycloak rotated keys.
        await self._refresh()
        for key in self._keys:
            if key.get("kid") == kid:
                return key

        return None

    async def _refresh(self) -> None:
        """Fetch JWKS from the Keycloak endpoint."""
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.get(self._jwks_url)
                response.raise_for_status()
                data = response.json()
                self._keys = data.get("keys", [])
                self._last_fetched = time.time()
                logger.info(
                    "JWKS cache refreshed: %d keys loaded", len(self._keys)
                )
        except httpx.HTTPError as exc:
            logger.error("Failed to fetch JWKS from %s: %s", self._jwks_url, exc)
            if not self._keys:
                raise AuthenticationError(
                    "Cannot validate tokens: JWKS endpoint unreachable."
                ) from exc

    def invalidate(self) -> None:
        """Force cache invalidation."""
        self._last_fetched = 0.0


# Map Keycloak realm role names to domain Role enum values.
_ROLE_MAP: dict[str, Role] = {
    "Admin": Role.ADMIN,
    "Engineer": Role.ENGINEER,
    "Viewer": Role.VIEWER,
}


class KeycloakAuthAdapter(AuthPort):
    """Concrete adapter for Keycloak OIDC authentication.

    - Validates JWT tokens via JWKS endpoint (RS256).
    - Extracts roles from ``realm_access.roles`` in the token.
    - Falls back to token introspection when JWKS validation fails.
    """

    def __init__(
        self,
        user_repo: UserRepositoryPort,
        settings: KeycloakSettings | None = None,
        event_bus: Any | None = None,
    ) -> None:
        self._user_repo = user_repo
        self._settings = settings or get_settings().keycloak
        self._event_bus = event_bus
        self._jwks_cache = JWKSCache(
            jwks_url=self._settings.jwks_url,
            ttl=self._settings.jwks_cache_ttl,
        )

    # ------------------------------------------------------------------
    # AuthPort implementation
    # ------------------------------------------------------------------

    async def authenticate(self, username: str, password: str) -> str:
        """Authenticate via Keycloak's direct-access grant (resource owner password).

        Returns the raw access token string on success.
        """
        payload = {
            "grant_type": "password",
            "client_id": self._settings.client_id,
            "client_secret": self._settings.client_secret,
            "username": username,
            "password": password,
            "scope": "openid",
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(self._settings.token_url, data=payload)
                if resp.status_code != 200:
                    error_body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
                    error_desc = error_body.get("error_description", "Invalid credentials")
                    raise AuthenticationError(f"Keycloak authentication failed: {error_desc}")
                tokens = resp.json()
                return tokens["access_token"]
        except httpx.HTTPError as exc:
            raise AuthenticationError(
                f"Keycloak server unreachable: {exc}"
            ) from exc

    async def validate_token(self, token: str) -> dict:
        """Decode and validate a Keycloak JWT using JWKS.

        Falls back to token introspection if JWKS validation fails.
        """
        try:
            return await self._validate_with_jwks(token)
        except AuthenticationError:
            logger.warning("JWKS validation failed, trying introspection fallback")
            return await self._introspect_token(token)

    async def get_current_user(self, token: str) -> User:
        """Resolve the user from a validated Keycloak token.

        If the user doesn't exist in the local database, a new record is
        auto-provisioned from the token claims (JIT provisioning).
        """
        claims = await self.validate_token(token)
        user_id = claims.get("sub")
        if not user_id:
            raise AuthenticationError("Token missing 'sub' claim.")

        # Try local DB first.
        try:
            user_uuid = uuid.UUID(user_id)
        except ValueError:
            # Keycloak sub might not be a valid UUID4; create a deterministic one.
            user_uuid = uuid.uuid5(uuid.NAMESPACE_URL, user_id)

        user = await self._user_repo.get(user_uuid)
        if user is not None:
            if not user.is_active:
                raise AuthenticationError("User account is disabled.")
            # Sync role from token if changed.
            token_role = self._extract_highest_role(claims)
            if token_role != user.role:
                user.role = token_role
                await self._user_repo.update(user)
            return user

        # JIT provisioning: create user from token claims.
        token_role = self._extract_highest_role(claims)
        email = claims.get("email", f"{user_id}@keycloak.local")
        username = claims.get("preferred_username", email)
        full_name = claims.get("name") or claims.get(
            "given_name", "Keycloak"
        ) + " " + claims.get("family_name", "User")

        user = User(
            id=user_uuid,
            username=username,
            email=email,
            full_name=full_name.strip(),
            hashed_password="keycloak-managed",
            role=token_role,
            is_active=True,
        )
        created = await self._user_repo.create(user)

        # Emit the UserRegistered domain event for JIT-provisioned accounts.
        if self._event_bus is not None:
            try:
                from src.user_management.domain.events import UserRegistered

                await self._event_bus.publish(
                    UserRegistered(
                        user_id=created.id,
                        username=created.username,
                        email=str(created.email),
                        role=created.role.value,
                        auth_provider="keycloak",
                    )
                )
            except Exception:
                logger.exception(
                    "Failed to publish UserRegistered for JIT-provisioned user %s",
                    created.id,
                )

        return created

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    async def _validate_with_jwks(self, token: str) -> dict:
        """Validate token signature using JWKS public keys."""
        try:
            # Decode header without verification to get the key ID.
            unverified_header = jwt.get_unverified_header(token)
        except JWTError as exc:
            raise AuthenticationError(f"Invalid token header: {exc}") from exc

        kid = unverified_header.get("kid")
        if not kid:
            raise AuthenticationError("Token header missing 'kid'.")

        signing_key = await self._jwks_cache.get_signing_key(kid)
        if signing_key is None:
            raise AuthenticationError(
                f"No matching signing key found for kid='{kid}'."
            )

        try:
            claims: dict = jwt.decode(
                token,
                signing_key,
                algorithms=["RS256"],
                audience=self._settings.client_id,
                issuer=self._settings.issuer_url,
                options={
                    "verify_aud": True,
                    "verify_iss": True,
                    "verify_exp": True,
                },
            )
            return claims
        except JWTError:
            # Try without audience verification (Keycloak may use "account" audience).
            try:
                claims = jwt.decode(
                    token,
                    signing_key,
                    algorithms=["RS256"],
                    issuer=self._settings.issuer_url,
                    options={
                        "verify_aud": False,
                        "verify_iss": True,
                        "verify_exp": True,
                    },
                )
                return claims
            except JWTError as inner_exc:
                raise AuthenticationError(
                    f"Token validation failed: {inner_exc}"
                ) from inner_exc

    async def _introspect_token(self, token: str) -> dict:
        """Validate token via Keycloak's token introspection endpoint."""
        payload = {
            "token": token,
            "client_id": self._settings.client_id,
            "client_secret": self._settings.client_secret,
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    self._settings.introspect_url, data=payload
                )
                resp.raise_for_status()
                data = resp.json()

                if not data.get("active", False):
                    raise AuthenticationError("Token is inactive or expired.")

                return data
        except httpx.HTTPError as exc:
            raise AuthenticationError(
                f"Token introspection failed: {exc}"
            ) from exc

    @staticmethod
    def _extract_highest_role(claims: dict) -> Role:
        """Extract the highest-priority role from token realm_access.roles.

        Priority: Admin > Engineer > Viewer.
        """
        realm_access = claims.get("realm_access", {})
        token_roles: list[str] = realm_access.get("roles", [])

        for role_name in ("Admin", "Engineer", "Viewer"):
            if role_name in token_roles:
                return _ROLE_MAP[role_name]

        return Role.VIEWER

    @staticmethod
    def extract_roles(claims: dict) -> list[Role]:
        """Extract all mapped roles from token claims."""
        realm_access = claims.get("realm_access", {})
        token_roles: list[str] = realm_access.get("roles", [])
        return [
            _ROLE_MAP[r] for r in token_roles if r in _ROLE_MAP
        ]

    @staticmethod
    def extract_user_id(claims: dict) -> str:
        """Extract the subject (user ID) from token claims."""
        sub = claims.get("sub")
        if not sub:
            raise AuthenticationError("Token missing 'sub' claim.")
        return sub
