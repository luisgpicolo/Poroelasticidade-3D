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

import redis
from celery import Celery

from backend.src.shared.pubsub import (
    MessageType,
    build_message,
    fields_channel,
    progress_channel,
    publish_sync,
    NOTIFICATION_CHANNEL,
)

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

    from backend.src.simulation.adapters.fenicsx_solver import FEniCSxSolver
    from backend.src.simulation.adapters.mesh_repository import MinIOMeshRepository
    from backend.src.simulation.adapters.results_storage import MinIOResultsStorage
    from backend.src.simulation.application.commands import RunSimulationCommand
    from backend.src.simulation.application.services import SimulationService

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

        solver = FEniCSxSolver()
        mesh_repo = MinIOMeshRepository(client=minio_client)
        results_storage = MinIOResultsStorage(client=minio_client)

        # TODO: Replace with actual SimulationRepositoryPort adapter (e.g., PostgreSQL)
        # For now, we use an in-memory stub that will be replaced when
        # the persistence adapter is implemented.
        from backend.src.simulation.domain.entities import Simulation, SimulationStatus

        class _InMemorySimulationRepo:
            """Temporary in-memory simulation repository for task execution."""

            def __init__(self) -> None:
                self._store: dict[uuid.UUID, Simulation] = {}

            async def save(self, simulation: Simulation) -> None:
                self._store[simulation.id] = simulation

            async def get(self, simulation_id: uuid.UUID) -> Simulation | None:
                return self._store.get(simulation_id)

            async def list_all(self) -> list[Simulation]:
                return list(self._store.values())

            async def update_status(
                self, simulation_id: uuid.UUID, status: SimulationStatus
            ) -> None:
                sim = self._store.get(simulation_id)
                if sim:
                    sim.status = status

        sim_repo = _InMemorySimulationRepo()

        service = SimulationService(
            solver=solver,
            mesh_repository=mesh_repo,
            results_storage=results_storage,
            simulation_repository=sim_repo,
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
