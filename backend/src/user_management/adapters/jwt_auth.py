"""JWT authentication adapter implementing AuthPort using python-jose."""

from __future__ import annotations

from datetime import datetime, timedelta

from jose import JWTError, jwt
from passlib.context import CryptContext

from src.shared.exceptions import AuthenticationError
from src.user_management.domain.entities import User
from src.user_management.domain.ports import AuthPort, UserRepositoryPort

_pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")


class JWTAuthAdapter(AuthPort):
    """Concrete adapter for JWT-based authentication."""

    def __init__(
        self,
        user_repo: UserRepositoryPort,
        *,
        secret_key: str,
        algorithm: str = "HS256",
        access_token_expire_minutes: int = 30,
    ) -> None:
        self._user_repo = user_repo
        self._secret_key = secret_key
        self._algorithm = algorithm
        self._expire_minutes = access_token_expire_minutes

    def _create_access_token(self, sub: str) -> str:
        """Create a signed JWT with an expiration claim."""
        expire = datetime.utcnow() + timedelta(minutes=self._expire_minutes)
        payload = {"sub": sub, "exp": expire}
        return jwt.encode(payload, self._secret_key, algorithm=self._algorithm)

    async def authenticate(self, username: str, password: str) -> str:
        """Verify credentials and return an access token."""
        user = await self._user_repo.get_by_username(username)
        if user is None or not _pwd_ctx.verify(password, user.hashed_password):
            raise AuthenticationError("Invalid username or password.")
        if not user.is_active:
            raise AuthenticationError("User account is disabled.")
        return self._create_access_token(sub=str(user.id))

    async def validate_token(self, token: str) -> dict:
        """Decode and validate a JWT, returning its claims."""
        try:
            payload: dict = jwt.decode(
                token, self._secret_key, algorithms=[self._algorithm]
            )
        except JWTError as exc:
            raise AuthenticationError(f"Invalid token: {exc}") from exc

        if "sub" not in payload:
            raise AuthenticationError("Token missing 'sub' claim.")
        return payload

    async def get_current_user(self, token: str) -> User:
        """Resolve the user entity from a valid token."""
        claims = await self.validate_token(token)
        user = await self._user_repo.get(claims["sub"])
        if user is None:
            raise AuthenticationError("User associated with token no longer exists.")
        if not user.is_active:
            raise AuthenticationError("User account is disabled.")
        return user
