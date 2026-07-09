"""Celery task definitions for asynchronous simulation execution.

Provides a Celery app configured with Redis as broker and result backend,
and a task that drives the simulation lifecycle with progress reporting
via Redis Pub/Sub.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import uuid
from collections.abc import AsyncIterator

import redis
from celery import Celery
from celery.signals import worker_process_init

from src.shared.pubsub import (
    NOTIFICATION_CHANNEL,
    MessageType,
    build_message,
    fields_channel,
    progress_channel,
    publish_sync,
)
from src.simulation.domain.entities import SimulationConfig
from src.simulation.domain.ports import SolverPort
from src.simulation.domain.value_objects import TimeStep

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Celery app configuration
# ---------------------------------------------------------------------------

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "localhost:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "minioadmin")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "minioadmin")

# Interval (in steps) at which field data snapshots are published.
# Configurable via environment variable; defaults to every 5 steps.
FIELD_SNAPSHOT_INTERVAL = int(os.getenv("FIELD_SNAPSHOT_INTERVAL", "5"))

celery_app = Celery(
    "poroelasticidade",
    broker=REDIS_URL,
    backend=REDIS_URL,
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
)

# ---------------------------------------------------------------------------
# OpenTelemetry worker bootstrap (LGTM stack: end-to-end API -> worker traces)
# ---------------------------------------------------------------------------


@worker_process_init.connect(weak=False)
def _init_worker_telemetry(**_kwargs: object) -> None:
    """Initialise OpenTelemetry in each Celery worker child process.

    Runs on the ``worker_process_init`` signal (once per prefork child) so
    that the TracerProvider and the OTLP exporter are created *after* the
    fork, as recommended by opentelemetry-instrumentation-celery.

    ``CeleryInstrumentor`` extracts the ``traceparent`` injected into the
    task headers by the API producer, making the solver task span a child of
    the originating HTTP request span (TCC requirement: end-to-end tracing
    API -> solver worker).

    Guarded twice so the worker keeps functioning without observability:
    - ``OTEL_ENABLED`` env toggle (also honoured inside ``init_telemetry``);
    - ``ImportError`` when the OTel packages are not installed.
    """
    if os.getenv("OTEL_ENABLED", "false").strip().lower() not in ("1", "true", "yes"):
        logger.info("OTEL_ENABLED not set; worker telemetry disabled")
        return

    try:
        from opentelemetry.instrumentation.celery import CeleryInstrumentor

        from src.shared.telemetry import init_telemetry
    except ImportError:
        logger.info(
            "OpenTelemetry packages not installed; worker runs without tracing"
        )
        return

    try:
        # Configures providers/exporters and instruments Celery (idempotent).
        init_telemetry()

        # Defensive: ensure the consumer-side instrumentor is active even if
        # init_telemetry bailed out early (e.g. provider setup failure).
        instrumentor = CeleryInstrumentor()
        if not instrumentor.is_instrumented_by_opentelemetry:
            instrumentor.instrument()
        logger.info("Worker OpenTelemetry instrumentation initialised")
    except Exception:
        logger.warning("Worker OpenTelemetry init failed", exc_info=True)


# ---------------------------------------------------------------------------
# Redis Pub/Sub helpers (synchronous, for use inside Celery tasks)
# ---------------------------------------------------------------------------


def _publish_progress(
    redis_client: redis.Redis,
    simulation_id: str | uuid.UUID,
    data: dict,
) -> None:
    """Publish a progress update to the simulation's Redis Pub/Sub channel.

    Publishes to both the legacy ``simulation:{id}:progress`` channel and
    the new ``sim:{id}:progress`` channel used by the WebSocket layer.

    Args:
        redis_client: Connected Redis client.
        simulation_id: UUID of the simulation.
        data: Progress payload (step_index, time, residual, status, etc.).
    """
    sid = str(simulation_id)

    # Legacy channel (kept for backward compatibility with existing WS in simulations.py)
    legacy_channel = f"simulation:{simulation_id}:progress"
    legacy_message = json.dumps(data, default=str)
    redis_client.publish(legacy_channel, legacy_message)

    # New standardised channel via pubsub module
    msg = build_message(
        data.get("status", MessageType.PROGRESS),
        data,
        simulation_id=sid,
    )
    publish_sync(REDIS_URL, progress_channel(sid), msg)


def _publish_field_snapshot(
    simulation_id: str | uuid.UUID,
    *,
    step: int,
    time: float,
    displacement: dict | None = None,
    pressure: dict | None = None,
    von_mises: dict | None = None,
) -> None:
    """Publish a field data snapshot to the fields channel.

    Args:
        simulation_id: UUID of the simulation.
        step: Current step index.
        time: Physical time [s].
        displacement: Displacement field summary.
        pressure: Pressure field summary.
        von_mises: Von Mises stress field summary.
    """
    sid = str(simulation_id)
    msg = build_message(
        MessageType.FIELD_DATA,
        {
            "step": step,
            "time": time,
            "fields": {
                "displacement": displacement,
                "pressure": pressure,
                "von_mises": von_mises,
            },
        },
        simulation_id=sid,
    )
    publish_sync(REDIS_URL, fields_channel(sid), msg)


def _publish_notification_sync(
    notification_type: str,
    payload: dict,
    *,
    simulation_id: str | None = None,
) -> None:
    """Publish a system notification synchronously.

    Args:
        notification_type: Sub-type (e.g. ``simulation_complete``).
        payload: Notification payload.
        simulation_id: Optional simulation UUID.
    """
    msg = build_message(
        MessageType.NOTIFICATION,
        {"notification_type": notification_type, **payload},
        simulation_id=simulation_id,
    )
    publish_sync(REDIS_URL, NOTIFICATION_CHANNEL, msg)


# ---------------------------------------------------------------------------
# Field snapshot streaming
# ---------------------------------------------------------------------------


class SnapshotStreamingSolver(SolverPort):
    """SolverPort decorator that publishes field snapshots while solving.

    Every ``FIELD_SNAPSHOT_INTERVAL`` steps, if the wrapped solver exposes a
    ``pressure_profile`` method (the analytical adapter does), the real
    computed pore-pressure profile is published to the fields channel for
    WebSocket streaming.  Backends without field data publish nothing —
    field payloads are never fabricated.
    """

    def __init__(self, inner: SolverPort, simulation_id: str | uuid.UUID) -> None:
        self._inner = inner
        self._simulation_id = str(simulation_id)

    async def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        async for step in self._inner.solve(config):
            if FIELD_SNAPSHOT_INTERVAL > 0 and step.index % FIELD_SNAPSHOT_INTERVAL == 0:
                self._publish_snapshot(config, step)
            yield step

    async def validate_mesh(self, config: SimulationConfig) -> bool:
        return await self._inner.validate_mesh(config)

    def _publish_snapshot(self, config: SimulationConfig, step: TimeStep) -> None:
        profile_fn = getattr(self._inner, "pressure_profile", None)
        if profile_fn is None:
            return
        try:
            profile = profile_fn(config, step.time)
            values = [point["pressure"] for point in profile]
            _publish_field_snapshot(
                self._simulation_id,
                step=step.index,
                time=step.time,
                pressure={
                    "profile": profile,
                    "min": min(values),
                    "max": max(values),
                },
            )
        except Exception:
            logger.exception(
                "Failed to publish field snapshot for %s", self._simulation_id
            )


# ---------------------------------------------------------------------------
# Celery task
# ---------------------------------------------------------------------------


@celery_app.task(
    bind=True,
    name="simulation.run",
    max_retries=0,
    acks_late=True,
)
def run_simulation_task(self, simulation_id: str) -> dict:
    """Celery task to execute a poroelastic simulation.

    This task is the async entry point dispatched by the API layer.
    It instantiates the required adapters, wires them into the
    SimulationService, and drives the simulation lifecycle.

    Progress is reported through:
      - Celery task state updates (via self.update_state).
      - Redis Pub/Sub messages for real-time WebSocket streaming.

    Args:
        simulation_id: String UUID of the simulation to run.

    Returns:
        Dictionary with completion status and summary statistics.
    """
    from minio import Minio

    from src.simulation.adapters.mesh_repository import MinIOMeshRepository
    from src.simulation.adapters.results_storage import MinIOResultsStorage
    from src.simulation.adapters.solver_factory import SolverFactory
    from src.simulation.application.commands import RunSimulationCommand
    from src.simulation.application.services import SimulationService

    sim_uuid = uuid.UUID(simulation_id)
    redis_client = redis.Redis.from_url(REDIS_URL)

    # Publish initial status
    _publish_progress(redis_client, sim_uuid, {
        "status": "STARTED",
        "simulation_id": simulation_id,
    })

    # Update Celery task state
    self.update_state(
        state="STARTED",
        meta={"simulation_id": simulation_id, "progress": 0.0},
    )

    try:
        # Wire adapters
        minio_client = Minio(
            endpoint=MINIO_ENDPOINT,
            access_key=MINIO_ACCESS_KEY,
            secret_key=MINIO_SECRET_KEY,
            secure=False,
        )

        solver = SnapshotStreamingSolver(SolverFactory.create(), sim_uuid)
        mesh_repo = MinIOMeshRepository(client=minio_client)
        results_storage = MinIOResultsStorage(client=minio_client)

        # PostgreSQL simulation repository
        from src.shared.database import create_session_factory
        from src.shared.event_bus import EventBus
        from src.shared.event_store import EventStore
        from src.simulation.adapters.postgres_repository import PostgresSimulationRepository

        session_factory = create_session_factory()
        sim_repo = PostgresSimulationRepository(session_factory)

        # Event sourcing infrastructure
        event_store = EventStore(session_factory)

        import redis.asyncio as aioredis

        async_redis = aioredis.from_url(REDIS_URL, decode_responses=True)
        event_bus = EventBus(redis_client=async_redis)

        service = SimulationService(
            solver=solver,
            mesh_repository=mesh_repo,
            results_storage=results_storage,
            simulation_repository=sim_repo,
            event_store=event_store,
            event_bus=event_bus,
        )

        command = RunSimulationCommand(simulation_id=sim_uuid)

        # Run the async service in a synchronous Celery context
        loop = asyncio.new_event_loop()
        try:
            loop.run_until_complete(service.run_simulation(command))
        finally:
            loop.close()

        # Publish completion to progress channel
        _publish_progress(redis_client, sim_uuid, {
            "status": "COMPLETED",
            "simulation_id": simulation_id,
            "progress": 1.0,
        })

        # Broadcast completion notification
        _publish_notification_sync(
            "simulation_complete",
            {"message": f"Simulation {simulation_id} completed successfully."},
            simulation_id=simulation_id,
        )

        self.update_state(
            state="SUCCESS",
            meta={"simulation_id": simulation_id, "progress": 1.0},
        )

        return {
            "simulation_id": simulation_id,
            "status": "COMPLETED",
        }

    except Exception as exc:
        logger.exception("Simulation %s failed", simulation_id)

        _publish_progress(redis_client, sim_uuid, {
            "status": "FAILED",
            "simulation_id": simulation_id,
            "error": str(exc),
        })

        # Broadcast error notification
        _publish_notification_sync(
            "simulation_error",
            {
                "message": f"Simulation {simulation_id} failed.",
                "error": str(exc),
            },
            simulation_id=simulation_id,
        )

        self.update_state(
            state="FAILURE",
            meta={
                "simulation_id": simulation_id,
                "error": str(exc),
            },
        )

        raise

    finally:
        redis_client.close()

        # Close the async Redis client used by EventBus
        try:
            loop = asyncio.new_event_loop()
            loop.run_until_complete(async_redis.close())
            loop.close()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Import additional Celery tasks so they are registered with this app
# ---------------------------------------------------------------------------
try:
    import src.simulation.adapters.celery_solver_task  # noqa: F401
except Exception:
    pass
