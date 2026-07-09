"""Integration tests for Redis caching behavior.

Uses testcontainers to spin up a real Redis instance.

NOTE: Requires testcontainers[redis] and Docker.
"""

from __future__ import annotations

import json

import pytest

from tests.conftest import requires_testcontainers_redis

pytestmark = pytest.mark.integration


@pytest.mark.containers
@requires_testcontainers_redis
class TestRedisCache:
    """Test Redis caching operations against a real Redis instance."""

    def test_redis_container_starts(self, redis_url):
        """Verify the testcontainer provides a valid Redis URL."""
        assert redis_url is not None
        assert "redis://" in redis_url

    def test_set_and_get_value(self, redis_url):
        """Basic set/get round-trip."""
        try:
            import redis as redis_lib

            r = redis_lib.from_url(redis_url)
            r.set("test:key", "hello")
            val = r.get("test:key")
            assert val == b"hello"
            r.delete("test:key")
            r.close()
        except ImportError:
            pytest.skip("redis package not installed")

    def test_set_and_get_json(self, redis_url):
        """Store and retrieve JSON data."""
        try:
            import redis as redis_lib

            r = redis_lib.from_url(redis_url)
            data = {"simulation_id": "abc-123", "status": "running", "progress": 0.5}
            r.set("sim:abc-123:status", json.dumps(data))

            raw = r.get("sim:abc-123:status")
            parsed = json.loads(raw)
            assert parsed["simulation_id"] == "abc-123"
            assert parsed["progress"] == 0.5

            r.delete("sim:abc-123:status")
            r.close()
        except ImportError:
            pytest.skip("redis package not installed")

    def test_key_expiration(self, redis_url):
        """Test that keys can be set with TTL."""
        try:
            import redis as redis_lib

            r = redis_lib.from_url(redis_url)
            r.setex("test:expiring", 2, "value")
            assert r.get("test:expiring") == b"value"

            ttl = r.ttl("test:expiring")
            assert ttl > 0
            assert ttl <= 2

            r.delete("test:expiring")
            r.close()
        except ImportError:
            pytest.skip("redis package not installed")

    def test_pubsub_simulation_progress(self, redis_url):
        """Test Redis pub/sub for simulation progress updates."""
        try:
            import threading

            import redis as redis_lib

            r = redis_lib.from_url(redis_url)
            pubsub = r.pubsub()
            channel = "simulation:test-123:progress"
            pubsub.subscribe(channel)

            received = []

            def listener():
                for msg in pubsub.listen():
                    if msg["type"] == "message":
                        received.append(json.loads(msg["data"]))
                        break

            thread = threading.Thread(target=listener, daemon=True)
            thread.start()

            # Give subscriber time to connect
            import time
            time.sleep(0.1)

            # Publish a progress update
            progress_msg = {"step": 5, "total": 10, "progress": 50.0}
            r.publish(channel, json.dumps(progress_msg))

            thread.join(timeout=2.0)

            assert len(received) == 1
            assert received[0]["step"] == 5
            assert received[0]["progress"] == 50.0

            pubsub.unsubscribe(channel)
            r.close()
        except ImportError:
            pytest.skip("redis package not installed")

    def test_delete_key(self, redis_url):
        """Test key deletion."""
        try:
            import redis as redis_lib

            r = redis_lib.from_url(redis_url)
            r.set("test:delete_me", "value")
            assert r.get("test:delete_me") is not None
            r.delete("test:delete_me")
            assert r.get("test:delete_me") is None
            r.close()
        except ImportError:
            pytest.skip("redis package not installed")
