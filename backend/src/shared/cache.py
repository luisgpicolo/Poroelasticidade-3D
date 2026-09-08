
import os

import redis.asyncio as aioredis

from src.shared.config import get_settings

_redis_client: aioredis.Redis | None = None

async def init_redis(url: str | None = None) -> None:
    """Initialise the shared Redis client from application settings.

    The previous Docker-only default (``redis://redis:6379/0``) made a local
    API process ignore ``REDIS_HOST``/``REDIS_PORT`` and fail to connect even
    when a local Redis instance was configured correctly.
    """
    global _redis_client
    redis_url = url or os.getenv("REDIS_URL") or get_settings().redis.url
    _redis_client = aioredis.from_url(redis_url, decode_responses=True)
    await _redis_client.ping()

async def close_redis():
    global _redis_client
    if _redis_client:
        await _redis_client.close()
        _redis_client = None

def get_redis() -> aioredis.Redis | None:
    return _redis_client
