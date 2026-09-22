"""Celery task for running FEniCSx BiotSolver on the worker container.

This task runs INSIDE the worker container which has DOLFINx installed.
Progress and results are written to Redis for the backend API to poll.
"""

from __future__ import annotations

import json
import logging
import os
import time as _time

import redis

from src.simulation.adapters.celery_tasks import celery_app

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
PROGRESS_WRITE_INTERVAL_SECONDS = 0.25
PROGRESS_WRITE_MIN_PERCENT_DELTA = 1.0
PROGRESS_HEARTBEAT_SECONDS = 1.0
STOP_CHECK_INTERVAL_SECONDS = 0.25


def _redis_client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def _results_storage():
    """Build the MinIO results storage used for the durable result copy."""
    from minio import Minio

    from src.simulation.adapters.results_storage import MinIOResultsStorage

    client = Minio(
        endpoint=os.getenv("MINIO_ENDPOINT", "localhost:9000"),
        access_key=os.getenv("MINIO_ACCESS_KEY", "minioadmin"),
        secret_key=os.getenv("MINIO_SECRET_KEY", "minioadmin"),
        secure=False,
    )
    return MinIOResultsStorage(client=client)


def _persist_run_payload(sim_id: str, payload: dict) -> None:
    """Store the finished run in object storage, beside the Redis cache.

    The Redis copy expires (two hours), which used to make a finished FEM run
    unreadable and unexportable afterwards. The same payload is written to
    ``results/{sim_id}/payload.json`` in MinIO, which the visualization and
    results endpoints fall back to. Storage problems are logged, never fatal:
    the run itself succeeded and its Redis copy is already available.
    """
    import asyncio

    try:
        storage = _results_storage()
        asyncio.run(storage.save_run_payload(sim_id, payload))
    except Exception:
        logger.warning(
            "Could not persist run %s to object storage; the result is only "
            "cached in Redis and will expire",
            sim_id,
            exc_info=True,
        )


def _write_progress(redis_client: redis.Redis, sim_id: str, data: dict) -> None:
    redis_client.set(f"solver:{sim_id}:progress", json.dumps(data, default=str), ex=3600)


def _write_results(redis_client: redis.Redis, sim_id: str, data: dict) -> None:
    redis_client.set(f"solver:{sim_id}:results", json.dumps(data, default=str), ex=7200)


def _stop_requested(redis_client: redis.Redis, sim_id: str) -> bool:
    val = redis_client.get(f"solver:{sim_id}:stop")
    return val is not None


def _clear_stop(redis_client: redis.Redis, sim_id: str) -> None:
    redis_client.delete(f"solver:{sim_id}:stop")


class ProgressUpdateThrottle:
    """Limit Redis progress writes without suppressing a terminal state."""

    def __init__(
        self,
        min_interval_seconds: float = PROGRESS_WRITE_INTERVAL_SECONDS,
        min_percent_delta: float = PROGRESS_WRITE_MIN_PERCENT_DELTA,
    ) -> None:
        self._min_interval_seconds = min_interval_seconds
        self._min_percent_delta = min_percent_delta
        self._last_write_at: float | None = None
        self._last_progress: float | None = None

    def should_write(self, *, progress: float, now: float, terminal: bool = False) -> bool:
        if terminal or self._last_write_at is None:
            self._last_write_at = now
            self._last_progress = progress
            return True

        elapsed = now - self._last_write_at
        progress_delta = progress - (self._last_progress or 0.0)
        if elapsed < self._min_interval_seconds:
            return False
        # Long runs still report completed steps even before advancing 1%.
        if progress_delta < self._min_percent_delta and elapsed < PROGRESS_HEARTBEAT_SECONDS:
            return False

        self._last_write_at = now
        self._last_progress = progress
        return True


class StopCheckThrottle:
    """Bounds Redis cancellation polling overhead to at most four checks per second."""

    def __init__(self, min_interval_seconds: float = STOP_CHECK_INTERVAL_SECONDS) -> None:
        self._min_interval_seconds = min_interval_seconds
        self._last_check_at: float | None = None

    def should_check(self, *, now: float) -> bool:
        if self._last_check_at is None or now - self._last_check_at >= self._min_interval_seconds:
            self._last_check_at = now
            return True
        return False


class _StopRequested(Exception):
    """Raised from the solve callback when a stop flag is found in Redis."""


@celery_app.task(
    name="solver.run_fenicsx",
    bind=True,
    max_retries=0,
    acks_late=True,
)
def run_fenicsx_task(self, payload: dict) -> dict:
    """Run BiotSolver with FEniCSx inside the worker container.

    Args:
        payload: Dict with keys: sim_id, geometry, material, solver,
                 load_magnitude, element_type.

    Returns:
        Dict with simulation_id and status.
    """
    sim_id = payload["sim_id"]
    t_start = _time.time()

    geo = payload.get("geometry", {})
    mat_dict = payload.get("material", {})
    sol = payload.get("solver", {})
    P0 = payload.get("load_magnitude", 1e6)
    element_type = payload.get("element_type", "tet4")

    Lx = geo.get("length", 1.0)
    Ly = geo.get("width", 1.0)
    Lz = geo.get("height", 1.0)
    total_time = sol.get("total_time", 10.0)
    num_steps = sol.get("time_steps", 100)
    dt = total_time / max(num_steps, 1)

    E = mat_dict.get("young_modulus", 14.4e9)
    nu = mat_dict.get("poisson_ratio", 0.2)
    k = mat_dict.get("permeability", 190e-15)
    alpha = mat_dict.get("biot_coefficient", 0.79)
    phi = mat_dict.get("porosity", 0.21)
    mu_f = mat_dict.get("fluid_viscosity", 1e-3)

    last_step = {"step": 0, "time": 0.0}
    progress_throttle = ProgressUpdateThrottle()
    stop_check_throttle = StopCheckThrottle()
    redis_client = _redis_client()

    try:
        _write_progress(redis_client, sim_id, {
            "status": "running", "step": 0, "total_steps": num_steps,
            "progress": 0, "solver_type": "fenicsx_biot",
            "element_type": element_type,
        })
        progress_throttle.should_write(progress=0, now=_time.monotonic())
        from solver.biot_solver import BiotSolver
        from solver.consolidation import constants, validate_fem_payload
        from solver.material import PoroelasticMaterial

        divisions = validate_fem_payload(payload)
        K_f = mat_dict.get("fluid_bulk_modulus", 2.2e9)
        K_s = mat_dict.get("grain_bulk_modulus", 36e9)
        constants(E, nu, k, alpha, phi, mu_f, K_f, K_s)

        fenicsx_material = PoroelasticMaterial(
            E=E, nu=nu, k=k, alpha=alpha, phi=phi, mu_f=mu_f, K_f=K_f, K_s=K_s,
        )


        biot_params = {
            "material": fenicsx_material,
            "geometry": {"lx": Lx, "ly": Ly, "lz": Lz},
            "mesh": {"element_type": element_type, "n_elements": divisions},
            "time": {"T": total_time, "num_steps": num_steps, "dt": dt},
            "loading": {"P0": P0},
        }

        logger.info("Starting FEniCSx BiotSolver for %s (element=%s)", sim_id, element_type)

        biot = BiotSolver(biot_params)
        biot.create_mesh()
        biot.setup_function_spaces()
        biot.apply_boundary_conditions()
        biot.assemble_system()

        def on_step(step, t, u_array, p_array, info):
            elapsed = _time.time() - t_start
            last_step["step"] = step
            last_step["time"] = t
            now = _time.monotonic()
            progress = round((step / num_steps) * 100, 1)
            if step < num_steps and progress_throttle.should_write(progress=progress, now=now):
                _write_progress(redis_client, sim_id, {
                    "status": "running",
                    "step": step,
                    "total_steps": num_steps,
                    "time": t,
                    "progress": progress,
                    "elapsed": round(elapsed, 2),
                    "solver_type": "fenicsx_biot",
                    "element_type": element_type,
                })
            if stop_check_throttle.should_check(now=now) and _stop_requested(redis_client, sim_id):
                raise _StopRequested()

        results = biot.solve(callback=on_step)

        from solver.fem_payload import build_fem_payload

        payload_fields = build_fem_payload(biot, results, element_type)
        elapsed = round(_time.time() - t_start, 2)
        result_data = {
            "simulation_id": sim_id, "solver_type": "fenicsx_biot",
            "element_type": element_type, "status": "completed",
            "elapsed_seconds": elapsed, **payload_fields,
            "parameters": {
                "E": E, "nu": nu, "k": k, "alpha": alpha, "phi": phi,
                "mu_f": mu_f, "K_f": K_f, "K_s": K_s, "P0": P0,
                "H": Lz, "Lx": Lx, "Ly": Ly,
                "total_time": total_time, "num_steps": num_steps,
            },
        }

        _write_results(redis_client, sim_id, result_data)
        _persist_run_payload(sim_id, result_data)
        _write_progress(redis_client, sim_id, {
            "status": "completed", "progress": 100,
            "step": num_steps, "total_steps": num_steps,
            "elapsed": elapsed,
            "solver_type": "fenicsx_biot", "element_type": element_type,
        })
        logger.info("FEniCSx solver completed for %s in %.1fs", sim_id, elapsed)
        return {"simulation_id": sim_id, "status": "completed", "solver_type": "fenicsx_biot"}

    except _StopRequested:
        _clear_stop(redis_client, sim_id)
        elapsed = round(_time.time() - t_start, 2)
        logger.info(
            "FEniCSx solver stopped for %s at step %d/%d",
            sim_id, last_step["step"], num_steps,
        )
        _write_progress(redis_client, sim_id, {
            "status": "stopped",
            "step": last_step["step"], "total_steps": num_steps,
            "time": last_step["time"],
            "progress": round((last_step["step"] / num_steps) * 100, 1),
            "elapsed": elapsed,
            "solver_type": "fenicsx_biot", "element_type": element_type,
        })
        _write_results(redis_client, sim_id, {
            "simulation_id": sim_id,
            "solver_type": "fenicsx_biot",
            "element_type": element_type,
            "status": "stopped",
            "elapsed_seconds": elapsed,
            "steps_completed": last_step["step"],
        })
        return {"simulation_id": sim_id, "status": "stopped", "solver_type": "fenicsx_biot"}

    except Exception as exc:
        logger.exception("FEniCSx solver failed for %s: %s", sim_id, exc)
        _write_progress(redis_client, sim_id, {
            "status": "error", "message": str(exc),
            "solver_type": "fenicsx_biot", "element_type": element_type,
        })
        raise
    finally:
        redis_client.close()
