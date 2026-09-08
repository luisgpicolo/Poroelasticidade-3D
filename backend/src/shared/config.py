"""Application configuration using Pydantic Settings."""

from __future__ import annotations

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class DatabaseSettings(BaseSettings):
    """PostgreSQL connection settings.

    Accepts both POSTGRES_* (from docker-compose) and DB_* env vars.
    POSTGRES_* takes precedence via validation aliases.
    """

    model_config = SettingsConfigDict(env_prefix="DB_")

    host: str = "localhost"
    port: int = 5432
    user: str = "poroelastic"
    password: str = "poroelastic"
    name: str = "poroelasticidade_3d"
    echo: bool = False

    def __init__(self, **kwargs):
        import os
        # Map POSTGRES_* env vars to DB_* so both prefixes work
        mappings = {
            "POSTGRES_HOST": "DB_HOST",
            "POSTGRES_PORT": "DB_PORT",
            "POSTGRES_USER": "DB_USER",
            "POSTGRES_PASSWORD": "DB_PASSWORD",
            "POSTGRES_DB": "DB_NAME",
        }
        for pg_key, db_key in mappings.items():
            val = os.environ.get(pg_key)
            if val and not os.environ.get(db_key):
                os.environ[db_key] = val
        super().__init__(**kwargs)

    @property
    def async_url(self) -> str:
        return (
            f"postgresql+asyncpg://{self.user}:{self.password}"
            f"@{self.host}:{self.port}/{self.name}"
        )


class RedisSettings(BaseSettings):
    """Redis connection settings."""

    model_config = SettingsConfigDict(env_prefix="REDIS_")

    host: str = "localhost"
    port: int = 6379
    db: int = 0
    password: str | None = None

    @property
    def url(self) -> str:
        auth = f":{self.password}@" if self.password else ""
        return f"redis://{auth}{self.host}:{self.port}/{self.db}"


class MinIOSettings(BaseSettings):
    """MinIO / S3-compatible object storage settings."""

    model_config = SettingsConfigDict(env_prefix="MINIO_")

    endpoint: str = "localhost:9000"
    access_key: str = "minioadmin"
    secret_key: str = "minioadmin"
    bucket: str = "poroelasticidade"
    secure: bool = False


class KeycloakSettings(BaseSettings):
    """Keycloak OIDC / OAuth2 settings."""

    model_config = SettingsConfigDict(env_prefix="KEYCLOAK_")

    enabled: bool = True
    server_url: str = "http://localhost:8080"
    realm: str = "poroelasticidade"
    client_id: str = "backend-api"
    client_secret: str = "backend-api-secret-change-in-production"
    jwks_cache_ttl: int = 300  # seconds

    @property
    def issuer_url(self) -> str:
        return f"{self.server_url}/realms/{self.realm}"

    @property
    def jwks_url(self) -> str:
        return f"{self.issuer_url}/protocol/openid-connect/certs"

    @property
    def token_url(self) -> str:
        return f"{self.issuer_url}/protocol/openid-connect/token"

    @property
    def introspect_url(self) -> str:
        return f"{self.issuer_url}/protocol/openid-connect/token/introspect"

    @property
    def userinfo_url(self) -> str:
        return f"{self.issuer_url}/protocol/openid-connect/userinfo"

    @property
    def auth_url(self) -> str:
        return f"{self.issuer_url}/protocol/openid-connect/auth"

    @property
    def logout_url(self) -> str:
        return f"{self.issuer_url}/protocol/openid-connect/logout"


class AuthSettings(BaseSettings):
    """JWT / authentication settings."""

    model_config = SettingsConfigDict(env_prefix="AUTH_")

    secret_key: str = "change-me-in-production"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 30


class OTelSettings(BaseSettings):
    """OpenTelemetry observability settings."""

    model_config = SettingsConfigDict(env_prefix="OTEL_")

    service_name: str = "poroelasticidade-3d"
    exporter_endpoint: str = "http://localhost:4317"
    enabled: bool = False


class AppSettings(BaseSettings):
    """Top-level settings aggregating all sub-configurations."""

    model_config = SettingsConfigDict(env_prefix="APP_")

    debug: bool = False
    cors_origins: list[str] = ["http://localhost:3000", "https://poroelasticidade-3d.vercel.app"]

    # Solver backend selection: "auto" picks FEniCSx when installed,
    # otherwise the analytical Terzaghi solver ("fenicsx" | "analytical" | "auto").
    solver_backend: str = "auto"

    db: DatabaseSettings = Field(default_factory=DatabaseSettings)
    redis: RedisSettings = Field(default_factory=RedisSettings)
    minio: MinIOSettings = Field(default_factory=MinIOSettings)
    auth: AuthSettings = Field(default_factory=AuthSettings)
    keycloak: KeycloakSettings = Field(default_factory=KeycloakSettings)
    otel: OTelSettings = Field(default_factory=OTelSettings)


def get_settings() -> AppSettings:
    """Read current environment settings, including nested configurations."""
    return AppSettings()
