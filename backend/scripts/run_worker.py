"""Celery worker entrypoint for the Poroelasticidade-3D project.

Usage:
    python -m scripts.run_worker          # start with defaults
    python -m scripts.run_worker --loglevel=debug --concurrency=4
"""

from __future__ import annotations

import sys

import structlog

logger = structlog.get_logger(__name__)


def make_celery_app():
    """Create and configure the Celery application.

    Returns the Celery app instance. Broker and backend URLs are read
    from environment variables (via pydantic-settings) or fall back to
    sensible local-dev defaults.
    """
    import os

    from celery import Celery

    broker_url = os.getenv("CELERY_BROKER_URL", "redis://localhost:6379/0")
    result_backend = os.getenv("CELERY_RESULT_BACKEND", "redis://localhost:6379/1")

    app = Celery(
        "poroelasticidade_3d",
        broker=broker_url,
        backend=result_backend,
    )

    app.conf.update(
        task_serializer="json",
        result_serializer="json",
        accept_content=["json"],
        timezone="UTC",
        enable_utc=True,
        task_track_started=True,
        task_acks_late=True,
        worker_prefetch_multiplier=1,
    )

    # Auto-discover tasks in each bounded context
    app.autodiscover_tasks(
        [
            "src.simulation.adapters",
            "src.analytics.adapters",
            "src.visualization.adapters",
        ]
    )

    return app


def main() -> None:
    """Start the Celery worker."""
    app = make_celery_app()
    logger.info("worker.starting", broker=app.conf.broker_url)

    # Forward any CLI arguments (e.g. --loglevel=debug --concurrency=4)
    argv = ["worker"] + sys.argv[1:]
    app.worker_main(argv)


if __name__ == "__main__":
    main()
