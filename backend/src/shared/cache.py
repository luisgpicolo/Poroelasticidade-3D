import redis.asyncio as aioredis
from typing import Optional

_redis_client: Optional[aioredis.Redis] = None

async def init_redis(url: str = "redis://redis:6379/0"):
    global _redis_client
    _redis_client = aioredis.from_url(url, decode_responses=True)
    await _redis_client.ping()

async def close_redis():
    global _redis_client
    if _redis_client:
        await _redis_client.close()
        _redis_client = None

def get_redis() -> Optional[aioredis.Redis]:
    return _redis_client
