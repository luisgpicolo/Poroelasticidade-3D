"""The broker the Celery app actually publishes to.

Celery reads ``CELERY_BROKER_URL``/``CELERY_RESULT_BACKEND`` from the
environment and those values override the ``broker=``/``backend=`` arguments
the code passes. ``celery_tasks`` used to pass ``REDIS_URL`` and say nothing
about the environment, so a stale ``CELERY_BROKER_URL=redis://localhost:6379/1``
(injected into the container by ``env_file: .env``) silently repointed the queue
and every ``POST /api/v1/solver/run`` answered 503 "FEM worker unavailable".
"""

from __future__ import annotations

import importlib

import pytest

celery = pytest.importorskip("celery")


def _reload(monkeypatch: pytest.MonkeyPatch, **env: str | None):
    for name in ("REDIS_URL", "CELERY_BROKER_URL", "CELERY_RESULT_BACKEND"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        if value is not None:
            monkeypatch.setenv(name, value)
    module = importlib.import_module("src.simulation.adapters.celery_tasks")
    return importlib.reload(module)


class TestBrokerResolution:
    def test_falls_back_to_redis_url_when_no_broker_is_declared(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        module = _reload(monkeypatch, REDIS_URL="redis://redis:6379/0")
        try:
            assert module.BROKER_URL == "redis://redis:6379/0"
            assert module.RESULT_BACKEND_URL == "redis://redis:6379/0"
            assert module.celery_app.conf.broker_url == "redis://redis:6379/0"
        finally:
            _reload(monkeypatch, REDIS_URL="redis://redis:6379/0")

    def test_an_explicit_broker_is_reported_by_the_module_too(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Celery would use it regardless; the module must not claim otherwise."""
        module = _reload(
            monkeypatch,
            REDIS_URL="redis://redis:6379/0",
            CELERY_BROKER_URL="redis://other:6379/2",
        )
        try:
            assert module.BROKER_URL == "redis://other:6379/2"
            assert module.celery_app.conf.broker_url == "redis://other:6379/2"
            # The result backend keeps following REDIS_URL unless it is set too.
            assert module.RESULT_BACKEND_URL == "redis://redis:6379/0"
        finally:
            _reload(monkeypatch, REDIS_URL="redis://redis:6379/0")
