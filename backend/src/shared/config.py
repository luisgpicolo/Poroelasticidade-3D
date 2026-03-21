"""Application configuration using Pydantic Settings."""

from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


class DatabaseSettings(BaseSettings):
    """PostgreSQL connection settings."""

    model_config = SettingsConfigDict(env_prefix="DB_")

    host: str = "localhost"
    port: int = 5432
    user: str = "poroelastic"
    password: str = "poroelastic"
    name: str = "poroelasticidade_3d"
    echo: bool = False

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
    cors_origins: list[str] = ["http://localhost:3000"]

    db: DatabaseSettings = DatabaseSettings()
    redis: RedisSettings = RedisSettings()
    minio: MinIOSettings = MinIOSettings()
    auth: AuthSettings = AuthSettings()
    otel: OTelSettings = OTelSettings()


def get_settings() -> AppSettings:
    """Factory that returns a cached AppSettings instance."""
    return AppSettings()
