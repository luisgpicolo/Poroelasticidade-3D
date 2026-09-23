"""Solver endpoint dispatching to Celery worker (FEniCSx) with Redis progress.

Flow:
  1. POST /solver/run → dispatches Celery task to worker container (has DOLFINx)
  2. Worker runs BiotSolver, writes progress/results to Redis
  3. GET /solver/status/{id} → reads progress from Redis
  4. GET /solver/results/{id} → reads results from Redis
  5. If Celery dispatch fails → return 503 without substitute results
"""

from __future__ import annotations

import json
import logging
import os
import time as _time
from datetime import UTC, datetime
from typing import Any, cast

import redis
from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Query, status
from pydantic import AliasChoices, BaseModel, Field

from solver.consolidation import validate_fem_payload
from src.shared.rbac import get_current_user, require_any_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/solver", tags=["solver"])

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")

# In-memory fallback for analytical solver (same process)
_solver_state: dict[str, dict[str, Any]] = {}


# ── Schemas ─────────────────────────────────────────────────────────────────

class SolverConfig(BaseModel):
    geometry: dict = Field(default_factory=lambda: {"length": 1.0, "width": 1.0, "height": 1.0})
    material: dict = Field(default_factory=dict)
    solver: dict = Field(default_factory=lambda: {"total_time": 10.0, "time_steps": 100})
    load_magnitude: float = 1e6
    element_type: str = "tet10"
    structure: dict | None = None


class SolverStopRequest(BaseModel):
    """Optional JSON body for ``POST /solver/stop``.

    The identifier may be sent as the ``sim_id`` query parameter or in the
    body, under ``sim_id`` or ``simulation_id`` -- clients have used both.
    """

    sim_id: str | None = Field(
        default=None,
        validation_alias=AliasChoices("sim_id", "simulation_id"),
        description="Identifier of the run to stop (e.g. 'fem-1790097076514')",
    )


# ── Redis helpers ───────────────────────────────────────────────────────────

class RedisUnavailableError(RuntimeError):
    """Raised when the run registry (Redis) cannot be reached."""


def _redis_client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def _redis_unavailable() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=(
            "The solver run registry (Redis) is unavailable. "
            "Check the Redis service and retry."
        ),
    )


def _unknown_run(sim_id: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=(
            f"Unknown simulation id '{sim_id}': no solver run is registered under "
            "it. Start a run with POST /api/v1/solver/run; records expire one "
            "hour after the run finishes."
        ),
    )


def _read_json(key: str) -> dict | None:
    """Return a JSON record from Redis, or None when the key is absent.

    Raises:
        RedisUnavailableError: When Redis itself cannot be reached, so callers
            can answer 503 instead of reporting the run as unknown.
    """
    try:
        r = _redis_client()
        try:
            val = cast("str | None", r.get(key))
        finally:
            r.close()
    except Exception as exc:  # redis errors, DNS failures, bad URL
        raise RedisUnavailableError(str(exc)) from exc
    if not val:
        return None
    try:
        return json.loads(val)
    except json.JSONDecodeError:
        # A corrupt record must not turn every poll into a 500.
        logger.warning("Discarding malformed Redis record for key %s", key)
        return None


def _write_progress(sim_id: str, data: dict) -> None:
    try:
        r = _redis_client()
        r.set(f"solver:{sim_id}:progress", json.dumps(data, default=str), ex=3600)
        r.close()
    except Exception:
        pass


def _write_results(sim_id: str, data: dict) -> None:
    try:
        r = _redis_client()
        r.set(f"solver:{sim_id}:results", json.dumps(data, default=str), ex=7200)
        r.close()
    except Exception:
        pass


def _read_progress(sim_id: str) -> dict | None:
    """Progress record for a run, or None when absent or Redis is down."""
    try:
        return _read_json(f"solver:{sim_id}:progress")
    except RedisUnavailableError:
        return None


def _read_results(sim_id: str) -> dict | None:
    """Result record for a run, or None when absent or Redis is down."""
    try:
        return _read_json(f"solver:{sim_id}:results")
    except RedisUnavailableError:
        return None


def _iso_from_epoch_ms(epoch_ms: int) -> str:
    """Format an epoch-milliseconds instant as UTC ISO-8601 with a Z suffix."""
    return (
        datetime.fromtimestamp(epoch_ms / 1000, tz=UTC)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )


def _run_created_at(sim_id: str, progress: dict) -> str | None:
    """Return when the run actually started.

    Prefers the ``started_at`` stamp written at dispatch; otherwise derives the
    instant from the ``fem-<epoch_ms>`` identifier. Returns None when neither is
    usable, so clients can tell "unknown" from a fabricated date.
    """
    started_at = progress.get("started_at")
    if isinstance(started_at, str) and started_at:
        return started_at
    _, _, suffix = sim_id.partition("-")
    try:
        return _iso_from_epoch_ms(int(suffix))
    except (TypeError, ValueError, OSError, OverflowError):
        return None


def _stop_requested(sim_id: str) -> bool:
    try:
        r = _redis_client()
        val = r.get(f"solver:{sim_id}:stop")
        r.close()
        return val is not None
    except Exception:
        return False


def _clear_stop(sim_id: str) -> None:
    try:
        r = _redis_client()
        r.delete(f"solver:{sim_id}:stop")
        r.close()
    except Exception:
        pass


# ── Analytical fallback (runs inline in backend) ───────────────────────────

class _MaterialParams:
    def __init__(self, E=14.4e9, nu=0.2, k=190e-15, alpha=0.79, phi=0.21, mu_f=1e-3):
        self.E, self.nu, self.k = E, nu, k
        self.alpha, self.phi, self.mu_f = alpha, phi, mu_f


# ── Endpoints ───────────────────────────────────────────────────────────────

@router.post(
    "/run",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def run_solver(config: SolverConfig, background_tasks: BackgroundTasks):
    """Start a solver run.

    Dispatches to Celery worker (FEniCSx) if available.
    Dispatch failure returns 503 without substituting the requested physics.
    """
    try:
        validate_fem_payload(config.model_dump())
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    started_ms = int(_time.time() * 1000)
    sim_id = f"fem-{started_ms}"

    _write_progress(sim_id, {
        "status": "starting", "step": 0,
        "total_steps": config.solver.get("time_steps", 100),
        "progress": 0, "solver_type": "dispatching",
        "element_type": config.element_type,
        # Real dispatch instant, so listings can report when a run started
        # even if the worker's progress updates drop the field.
        "started_at": _iso_from_epoch_ms(started_ms),
    })

    # Try Celery dispatch to worker (has FEniCSx)
    try:
        from src.simulation.adapters.celery_tasks import celery_app

        task_payload = {
            "sim_id": sim_id,
            "geometry": config.geometry,
            "material": config.material,
            "solver": config.solver,
            "load_magnitude": config.load_magnitude,
            "element_type": config.element_type,
        }

        celery_app.send_task(
            "solver.run_fenicsx",
            args=[task_payload],
            queue="celery",
        )

        logger.info("Dispatched FEniCSx solver task to Celery worker for %s", sim_id)
        return {"simulation_id": sim_id, "status": "running", "solver_type": "fenicsx_biot"}

    except Exception as exc:
        logger.warning(
            "Celery dispatch failed for %s",
            sim_id, exc_info=True,
        )
        raise HTTPException(status_code=503, detail="FEM worker unavailable. No analytical result was substituted.") from exc


@router.get("/status/{sim_id}")
async def solver_status(sim_id: str, current_user: User = Depends(get_current_user)):
    """Poll solver progress. Results are fetched separately via /results/{id}.

    The Redis progress record expires an hour after a run finishes; from then
    on the status is rebuilt from the copy the worker persisted to object
    storage, the same fallback ``/results/{id}`` already had. Without it a run
    that ``/results`` and ``/list`` still served answered 404 here.
    """
    try:
        progress = _read_json(f"solver:{sim_id}:progress")
    except RedisUnavailableError:
        raise _redis_unavailable() from None
    if progress:
        return {"simulation_id": sim_id, **progress}

    stored = await _read_stored_summary(sim_id)
    if stored is None:
        stored = await _read_stored_results(sim_id)
    if stored is None:
        raise _unknown_run(sim_id)
    return _stored_status(sim_id, stored)


def _results_storage():
    """Read-only object storage client for the durable copy of the results."""
    from minio import Minio

    from src.simulation.adapters.results_storage import MinIOResultsStorage

    return MinIOResultsStorage(
        client=Minio(
            endpoint=os.getenv("MINIO_ENDPOINT", "localhost:9000"),
            access_key=os.getenv("MINIO_ACCESS_KEY", "minioadmin"),
            secret_key=os.getenv("MINIO_SECRET_KEY", "minioadmin"),
            secure=False,
        ),
        # A read path never creates the bucket: nothing stored is a 404.
        ensure_bucket=False,
    )


async def _read_stored_results(sim_id: str) -> dict | None:
    """Read the durable copy of a run's results from object storage.

    The Redis record expires two hours after a run finishes; the worker also
    writes the payload to MinIO under ``results/{sim_id}/payload.json``.
    """
    try:
        return await _results_storage().get_run_payload(sim_id)
    except Exception:
        logger.warning(
            "Object storage unavailable while reading results for %s",
            sim_id,
            exc_info=True,
        )
        return None


async def _read_stored_summary(sim_id: str) -> dict | None:
    """Read the small stored summary of a run (never the mesh payload)."""
    try:
        return await _results_storage().get_run_summary(sim_id)
    except Exception:
        logger.warning(
            "Object storage unavailable while reading the summary for %s",
            sim_id,
            exc_info=True,
        )
        return None


def _stored_status(sim_id: str, record: dict) -> dict:
    """Rebuild a status frame from what object storage kept about a run."""
    from src.simulation.adapters.results_storage import count_run_steps

    total_steps = count_run_steps(record)
    run_status = str(record.get("status") or "completed")
    finished = run_status == "completed"
    step = total_steps if finished else int(record.get("steps_completed", 0) or 0)
    progress = 100.0 if finished else (
        round(step / total_steps * 100, 1) if total_steps else 0.0
    )
    return {
        "simulation_id": sim_id,
        "status": run_status,
        "step": step,
        "total_steps": total_steps,
        "progress": progress,
        "solver_type": record.get("solver_type", "fenicsx_biot"),
        "element_type": record.get("element_type", ""),
        "elapsed": record.get("elapsed_seconds", record.get("elapsed", 0)),
        "created_at": _run_created_at(sim_id, record),
        # Says plainly that this frame was rebuilt after the live record
        # expired, so a client never mistakes it for a running poll.
        "source": "object_storage",
    }


async def _list_stored_runs() -> list[dict]:
    """Return the stored summary of every run kept in object storage."""
    try:
        return await _results_storage().list_run_summaries()
    except Exception:
        logger.warning("Object storage unavailable while listing runs", exc_info=True)
        return []


@router.get("/results/{sim_id}")
async def solver_results(sim_id: str, current_user: User = Depends(get_current_user)):
    """Get full solver results: the Redis copy, or the stored one once it expired."""
    try:
        results = _read_json(f"solver:{sim_id}:results")
        if results:
            return results
        progress = _read_json(f"solver:{sim_id}:progress")
    except RedisUnavailableError:
        raise _redis_unavailable() from None
    stored = await _read_stored_results(sim_id)
    if stored:
        return stored
    if not progress:
        raise _unknown_run(sim_id)
    # The run exists but has not produced results yet: this is a state, not a
    # missing resource, so the client can keep polling.
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=(
            f"Results for '{sim_id}' are not ready yet (run status: "
            f"{progress.get('status', 'unknown')}). Poll "
            f"GET /api/v1/solver/status/{sim_id} until it reports 'completed'."
        ),
    )


def _run_entry(sim_id: str, record: dict) -> dict:
    """Shape one listing entry from a progress or stored-summary record.

    The step count is resolved through ``count_run_steps`` because the two
    writers spell it differently: the Redis progress record has
    ``total_steps``, while the persisted payload keeps ``num_steps`` inside
    ``parameters``. Reading only ``total_steps`` reported 0 steps for every
    run served from object storage.
    """
    from src.simulation.adapters.results_storage import count_run_steps

    entry = {
        "id": sim_id,
        "name": f"FEniCSx {record.get('element_type', 'tet4').upper()} — {record.get('solver_type', 'fenicsx_biot')}",
        "status": "completed",
        "solver_type": record.get("solver_type", "fenicsx_biot"),
        "element_type": record.get("element_type", "tet4"),
        "total_steps": count_run_steps(record),
        "elapsed_seconds": record.get("elapsed", record.get("elapsed_seconds", 0)),
        "created_at": _run_created_at(sim_id, record),
    }
    # When the record carries them, the physical inputs travel with the listing:
    # a client can then describe a finished run (material, dimensions, applied
    # load) without a second request. Absent means "this record does not have
    # them" -- never an invented default.
    parameters = record.get("parameters")
    if isinstance(parameters, dict) and parameters:
        entry["parameters"] = parameters
    return entry


@router.get("/list")
async def list_solver_runs(current_user: User = Depends(get_current_user)):
    """List completed solver runs: the Redis records plus the stored ones.

    Redis records expire an hour after a run finishes; the runs persisted in
    object storage keep the listing complete after that.
    """
    runs: dict[str, dict] = {}
    try:
        r = _redis_client()
        keys = cast("list[str]", r.keys("solver:fem-*:progress"))
        r.close()
        for key in keys:
            sim_id = key.replace("solver:", "").replace(":progress", "")
            progress = _read_progress(sim_id)
            if progress and progress.get("status") == "completed":
                runs[sim_id] = _run_entry(sim_id, progress)
    except Exception:
        logger.warning("Could not list solver runs from Redis", exc_info=True)

    for summary in await _list_stored_runs():
        sim_id = str(summary.get("simulation_id", ""))
        if sim_id and sim_id not in runs and summary.get("status") == "completed":
            runs[sim_id] = _run_entry(sim_id, summary)

    return sorted(
        runs.values(), key=lambda run: run["created_at"] or "", reverse=True
    )


@router.get("/results/{sim_id}/parameters")
async def solver_run_parameters(
    sim_id: str, current_user: User = Depends(get_current_user)
):
    """Return only the physical inputs one run solved with.

    ``GET /solver/results/{sim_id}`` answers with the whole visualization
    payload -- mesh vertices, cells and every field of every time step, several
    megabytes. A client that just needs to describe the run (material,
    dimensions, applied load, time discretisation) had no other way to ask, so
    the case-specific sensitivity of a real FEniCSx run had nothing to read and
    refused with "The selected simulation has no material properties".

    The answer is looked up cheapest-first: the small stored summary, then the
    Redis copy of the results, then the durable payload. A run that exists but
    kept no parameters is a 404 saying exactly that, so the client can tell it
    apart from an unknown identifier.
    """
    summary = await _read_stored_summary(sim_id)
    parameters = _parameters_of(summary)
    source = "object_storage_summary"

    if parameters is None:
        parameters = _parameters_of(_read_results(sim_id))
        source = "redis"

    if parameters is None:
        parameters = _parameters_of(await _read_stored_results(sim_id))
        source = "object_storage"

    if parameters is None:
        known = bool(summary) or bool(_read_progress(sim_id))
        if not known:
            raise _unknown_run(sim_id)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=(
                f"Run '{sim_id}' is registered but kept no solver parameters: it "
                "finished before they were stored with the results. Re-run it to "
                "record its material, dimensions and applied load."
            ),
        )

    return {"simulation_id": sim_id, "parameters": parameters, "source": source}


def _parameters_of(record: dict | None) -> dict | None:
    """The non-empty ``parameters`` block of a stored record, or ``None``."""
    if not isinstance(record, dict):
        return None
    parameters = record.get("parameters")
    return parameters if isinstance(parameters, dict) and parameters else None


@router.post(
    "/stop",
    dependencies=[Depends(require_any_role([Role.ENGINEER, Role.ADMIN]))],
)
async def stop_solver(
    sim_id: str = Query(
        "",
        description="Identifier of the run to stop; may also be sent in the JSON body.",
    ),
    payload: SolverStopRequest | None = Body(default=None),
):
    """Request solver stop.

    The identifier is accepted either as the ``sim_id`` query parameter or in a
    JSON body (``sim_id`` or ``simulation_id``); both clients exist. Writes a
    ``solver:{sim_id}:stop`` flag to Redis; both the Celery FEniCSx task and the
    inline analytical fallback check it between timesteps and finish gracefully
    with status ``stopped``.
    """
    resolved = (sim_id or "").strip()
    if not resolved and payload is not None and payload.sim_id:
        resolved = payload.sim_id.strip()
    if not resolved:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Provide the simulation identifier as the 'sim_id' query "
                "parameter or in the JSON body, e.g. "
                "POST /api/v1/solver/stop?sim_id=fem-1790097076514."
            ),
        )
    try:
        r = _redis_client()
        try:
            known = bool(r.exists(f"solver:{resolved}:progress"))
            if known:
                r.set(f"solver:{resolved}:stop", "1", ex=3600)
        finally:
            r.close()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "The solver run registry (Redis) is unavailable, so the stop "
                "request could not be recorded. The run may still be executing."
            ),
        ) from None
    if not known:
        raise _unknown_run(resolved)
    return {"simulation_id": resolved, "status": "stop_requested"}
