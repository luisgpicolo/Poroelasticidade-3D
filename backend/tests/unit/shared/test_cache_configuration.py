"""Tests for Redis client configuration at the API boundary."""

from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import pytest


@pytest.mark.asyncio
async def test_init_redis_uses_application_settings(monkeypatch) -> None:
    """Local development must use REDIS_HOST instead of a Docker-only hostname."""
    from src.shared import cache

    client = Mock()
    client.ping = AsyncMock()
    factory = Mock(return_value=client)
    monkeypatch.setattr(cache, "_redis_client", None)
    monkeypatch.setattr(cache.aioredis, "from_url", factory)
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.setenv("REDIS_HOST", "127.0.0.1")
    monkeypatch.setenv("REDIS_PORT", "6380")
    monkeypatch.setenv("REDIS_DB", "2")

    await cache.init_redis()

    factory.assert_called_once_with("redis://127.0.0.1:6380/2", decode_responses=True)
    client.ping.assert_awaited_once()


@pytest.mark.asyncio
async def test_init_redis_prefers_explicit_redis_url(monkeypatch) -> None:
    """Compose and worker-compatible REDIS_URL overrides host fragments."""
    from src.shared import cache

    client = Mock()
    client.ping = AsyncMock()
    factory = Mock(return_value=client)
    monkeypatch.setattr(cache, "_redis_client", None)
    monkeypatch.setattr(cache.aioredis, "from_url", factory)
    monkeypatch.setenv("REDIS_URL", "redis://cache.internal:6381/4")
    monkeypatch.setenv("REDIS_HOST", "ignored-host")

    await cache.init_redis()

    factory.assert_called_once_with("redis://cache.internal:6381/4", decode_responses=True)


@pytest.mark.asyncio
async def test_init_redis_argument_overrides_environment(monkeypatch) -> None:
    from src.shared import cache

    client = Mock()
    client.ping = AsyncMock()
    factory = Mock(return_value=client)
    monkeypatch.setattr(cache, "_redis_client", None)
    monkeypatch.setattr(cache.aioredis, "from_url", factory)
    monkeypatch.setenv("REDIS_URL", "redis://environment:6379/0")

    await cache.init_redis("redis://explicit:6379/9")

    factory.assert_called_once_with("redis://explicit:6379/9", decode_responses=True)
