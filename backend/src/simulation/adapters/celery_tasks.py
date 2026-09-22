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
import time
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

# Minimum wall-clock gap between two per-step progress frames. Steps slower
# than this are all reported; a very fast solve is capped at ten frames per
# second instead of flooding the channel. The final step is always sent.
PROGRESS_STREAM_MIN_INTERVAL_SECONDS = float(
    os.getenv("PROGRESS_STREAM_MIN_INTERVAL_SECONDS", "0.1")
)

# Celery reads CELERY_BROKER_URL / CELERY_RESULT_BACKEND from the environment
# on its own, and those values OVERRIDE the ``broker=``/``backend=`` arguments
# below. Reading them here as well is what keeps this module honest: a stale
# CELERY_BROKER_URL (a developer .env pointing at redis://localhost:6379/1,
# injected into the container by `env_file: .env`) silently repointed the queue
# and every solver dispatch answered 503 "FEM worker unavailable" while this
# file still claimed the broker was REDIS_URL.
BROKER_URL = os.getenv("CELERY_BROKER_URL") or REDIS_URL
RESULT_BACKEND_URL = os.getenv("CELERY_RESULT_BACKEND") or REDIS_URL

celery_app = Celery(
    "poroelasticidade",
    broker=BROKER_URL,
    backend=RESULT_BACKEND_URL,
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
    # Anything a solver prints reaches the worker log as INFO instead of
    # WARNING, so real warnings stay visible (Celery's default would tag
    # every per-step line from BiotSolver as WARNING).
    worker_redirect_stdouts_level="INFO",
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
    *,
    msg_type: MessageType | str | None = None,
) -> None:
    """Publish a progress update to the simulation's Redis Pub/Sub channel.

    Publishes to both the legacy ``simulation:{id}:progress`` channel and
    the new ``sim:{id}:progress`` channel used by the WebSocket layer.

    Args:
        redis_client: Connected Redis client.
        simulation_id: UUID of the simulation.
        data: Progress payload (step, total_steps, progress, status, etc.).
        msg_type: Envelope type. Defaults to the payload's ``status`` (so
            lifecycle frames arrive as ``STARTED``/``COMPLETED``/``FAILED``);
            per-step updates pass ``MessageType.PROGRESS`` explicitly.
    """
    sid = str(simulation_id)

    # Legacy channel (kept for backward compatibility with existing WS in simulations.py)
    legacy_channel = f"simulation:{simulation_id}:progress"
    legacy_message = json.dumps(data, default=str)
    redis_client.publish(legacy_channel, legacy_message)

    # New standardised channel via pubsub module
    msg = build_message(
        msg_type or data.get("status", MessageType.PROGRESS),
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


def _summary_or_none(name: str, values: object) -> dict | None:
    """Return the min/max/mean summary of a field array, or ``None``."""
    from src.simulation.adapters.results_storage import summarise_field

    summary = summarise_field(name, values)
    if summary is None:
        return None
    return {
        "min": summary["min_value"],
        "max": summary["max_value"],
        "mean": summary["mean_value"],
    }


class SnapshotStreamingSolver(SolverPort):
    """SolverPort decorator that streams progress and field snapshots.

    While the wrapped solver runs it publishes:

    - a ``ProgressMessage`` payload (step, total_steps, progress, elapsed) on
      the progress channel after every step, rate-limited by the same
      throttle the FEM worker uses so long runs do not flood Redis; the first
      and last steps always go out;
    - every ``FIELD_SNAPSHOT_INTERVAL`` steps, the real field snapshot the
      backend exposes (``step_fields``, or the analytical ``pressure_profile``
      when present). Backends without field data publish nothing — field
      payloads are never fabricated.
    """

    def __init__(
        self,
        inner: SolverPort,
        simulation_id: str | uuid.UUID,
        *,
        progress_min_interval_seconds: float = PROGRESS_STREAM_MIN_INTERVAL_SECONDS,
    ) -> None:
        self._inner = inner
        self._simulation_id = str(simulation_id)
        self._progress_min_interval = progress_min_interval_seconds

    async def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        from src.simulation.adapters.celery_solver_task import ProgressUpdateThrottle

        total_steps = max(1, int(config.t_end / config.dt))
        throttle = ProgressUpdateThrottle(
            min_interval_seconds=self._progress_min_interval,
            # Rate-limited by time only: every step of a slow run is reported,
            # however little the percentage moved.
            min_percent_delta=0.0,
        )
        redis_client = redis.Redis.from_url(REDIS_URL)
        started = time.monotonic()
        try:
            async for step in self._inner.solve(config):
                completed = step.index + 1
                percent = round(completed / total_steps * 100, 1)
                if throttle.should_write(
                    progress=percent,
                    now=time.monotonic(),
                    terminal=completed >= total_steps,
                ):
                    self._publish_step_progress(
                        redis_client,
                        step=completed,
                        total_steps=total_steps,
                        time_s=step.time,
                        elapsed=time.monotonic() - started,
                    )
                if FIELD_SNAPSHOT_INTERVAL > 0 and step.index % FIELD_SNAPSHOT_INTERVAL == 0:
                    self._publish_snapshot(config, step)
                yield step
        finally:
            redis_client.close()

    async def validate_mesh(self, config: SimulationConfig) -> bool:
        return await self._inner.validate_mesh(config)

    # -- Optional capabilities forwarded to the wrapped solver --------------

    def step_fields(self) -> dict | None:
        return self._inner.step_fields()

    def export_payload(self) -> dict | None:
        return self._inner.export_payload()

    def _publish_step_progress(
        self,
        redis_client: redis.Redis,
        *,
        step: int,
        total_steps: int,
        time_s: float,
        elapsed: float,
    ) -> None:
        """Publish one per-step progress frame; never interrupts the solve."""
        try:
            _publish_progress(
                redis_client,
                self._simulation_id,
                {
                    "status": "RUNNING",
                    "simulation_id": self._simulation_id,
                    "step": step,
                    "total_steps": total_steps,
                    "progress": step / total_steps,
                    "time": time_s,
                    "elapsed_seconds": round(elapsed, 3),
                },
                msg_type=MessageType.PROGRESS,
            )
        except Exception:
            logger.warning(
                "Failed to publish step progress for %s",
                self._simulation_id,
                exc_info=True,
            )

    def _publish_snapshot(self, config: SimulationConfig, step: TimeStep) -> None:
        try:
            profile_fn = getattr(self._inner, "pressure_profile", None)
            if profile_fn is not None:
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
                return

            # FEM backends expose the solved arrays; publish their summaries
            # (min/max/mean) — full nodal arrays are too large for a WS frame
            # and are persisted to object storage instead.
            fields = self._inner.step_fields()
            if not fields:
                return
            summaries = {
                name: _summary_or_none(name, values)
                for name, values in fields.items()
            }
            if not any(summaries.values()):
                return
            _publish_field_snapshot(
                self._simulation_id,
                step=step.index,
                time=step.time,
                displacement=summaries.get("displacement"),
                pressure=summaries.get("pressure"),
            )
        except Exception:
            logger.exception(
                "Failed to publish field snapshot for %s", self._simulation_id
            )


# ---------------------------------------------------------------------------
# Worker-side event handler wiring
# ---------------------------------------------------------------------------


def _register_worker_event_handlers(event_bus, session_factory) -> None:
    """Register the cross-context handlers on the worker's EventBus.

    Simulation domain events are produced *here*, in the Celery worker, so the
    handlers that react to them (training-candidate registration, failure
    notifications, analytics translators) must be registered in this process.
    The API registers the same handlers on its own bus, but that bus never
    sees these events: nothing consumes the ``domain_events:*`` Redis channel
    the worker publishes to. Without this call a completed run left
    ``training_candidates`` empty.

    Failures are logged and swallowed: a missing analytics dependency must not
    fail the simulation itself.
    """
    try:
        from src.analytics.adapters.training_candidates import (
            SqlTrainingCandidateRepository,
        )
        from src.analytics.application.services import TrainingDataCollectionService
        from src.shared.bootstrap import register_cross_context_handlers

        register_cross_context_handlers(
            event_bus,
            training_collection_service=TrainingDataCollectionService(
                SqlTrainingCandidateRepository(session_factory)
            ),
        )
        logger.info("Cross-context event handlers registered on the worker bus")
    except Exception:
        logger.warning(
            "Cross-context event handler wiring failed in the worker; domain "
            "events will still be persisted and published",
            exc_info=True,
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
    # Bound up-front so the cleanup block never raises NameError when the
    # wiring above it fails.
    async_redis = None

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
        _register_worker_event_handlers(event_bus, session_factory)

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

        # No update_state("FAILURE", ...) here: Celery's result backend
        # requires exc_type/exc_message in that meta and rejected the plain
        # dict with 'Pool callback raised exception: ValueError(...)' on every
        # failed run. Re-raising records a proper FAILURE with the traceback.
        raise

    finally:
        redis_client.close()

        # Close the async Redis client used by EventBus
        if async_redis is not None:
            try:
                loop = asyncio.new_event_loop()
                loop.run_until_complete(async_redis.aclose())
                loop.close()
            except Exception:
                logger.debug("Closing the worker Redis client failed", exc_info=True)


# ---------------------------------------------------------------------------
# Import additional Celery tasks so they are registered with this app
# ---------------------------------------------------------------------------
try:
    import src.simulation.adapters.celery_solver_task  # noqa: F401
except Exception:
    pass
