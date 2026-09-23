"""MinIO adapter implementing the ResultsStoragePort.

Stores per-step simulation results (displacement and pressure fields)
as serialized numpy arrays in MinIO object storage.

Two object families share one key scheme, so writers and readers agree:

``results/{simulation_id}/step_{index:06d}/``
    Per-step ``metadata.json`` (time-step metadata **plus** the min/max/mean
    field summaries the REST results endpoints return) and the raw
    ``displacement.pkl`` / ``pressure.pkl`` arrays.

``results/{simulation_id}/payload.json``
    The whole-run visualization payload (mesh vertices/cells and the field
    arrays per time step) produced by ``solver.fem_payload.build_fem_payload``.
    Both worker entry points write it — ``simulation.run`` (UUID ids) and
    ``solver.run_fenicsx`` (``fem-*`` ids) — and the visualization endpoints
    read it, so a result survives the Redis TTL.
"""

from __future__ import annotations

import io
import json
import logging
import pickle
import uuid
from typing import Any

import numpy as np
from minio import Minio
from minio.error import S3Error

from src.simulation.domain.ports import ResultsStoragePort
from src.simulation.domain.value_objects import TimeStep

logger = logging.getLogger(__name__)

_BUCKET_NAME = "simulation-results"


def summarise_field(name: str, values: Any) -> dict[str, Any] | None:
    """Reduce a field array to the ``FieldSnapshot`` summary the API returns.

    Args:
        name: Field name (``displacement``, ``pressure``, ...).
        values: Array-like of floats, or ``None``.

    Returns:
        ``{"field_name", "min_value", "max_value", "mean_value"}``, or ``None``
        when there is nothing to summarise (absent, empty or non-numeric data).
    """
    if values is None:
        return None
    try:
        arr = np.asarray(values, dtype=np.float64).ravel()
    except (TypeError, ValueError):
        logger.warning("Field %s is not numeric; no summary stored", name)
        return None
    if arr.size == 0 or not np.isfinite(arr).all():
        return None
    return {
        "field_name": name,
        "min_value": float(arr.min()),
        "max_value": float(arr.max()),
        "mean_value": float(arr.mean()),
    }


def count_run_steps(record: Any) -> int:
    """Return how many time steps a stored run performed.

    Looks at the spellings the two worker entry points write: ``total_steps``
    at the top level, ``parameters.num_steps`` (the FEM solver task) and the
    length of ``mesh.time_steps`` (the exported payload).

    Args:
        record: A stored run payload or run summary.

    Returns:
        The step count, or ``0`` when the record carries none.
    """
    if not isinstance(record, dict):
        return 0
    for value in (record.get("total_steps"), record.get("num_steps")):
        if isinstance(value, (int, float)) and value > 0:
            return int(value)
    parameters = record.get("parameters")
    if isinstance(parameters, dict):
        value = parameters.get("num_steps")
        if isinstance(value, (int, float)) and value > 0:
            return int(value)
    mesh = record.get("mesh")
    if isinstance(mesh, dict) and isinstance(mesh.get("time_steps"), list):
        return len(mesh["time_steps"])
    return 0


class MinIOResultsStorage(ResultsStoragePort):
    """MinIO-backed storage for per-step simulation results.

    Implements ResultsStoragePort. Each time step's displacement and
    pressure fields are serialized with pickle and stored as separate
    objects. Step metadata is stored as JSON.

    Args:
        client: Pre-configured Minio client instance.
        bucket_name: Name of the S3 bucket for results storage.
    """

    def __init__(
        self,
        client: Minio,
        bucket_name: str = _BUCKET_NAME,
        *,
        ensure_bucket: bool = True,
    ) -> None:
        self._client = client
        self._bucket = bucket_name
        if ensure_bucket:
            self._ensure_bucket()

    def _ensure_bucket(self) -> None:
        """Create the bucket if it does not already exist."""
        if not self._client.bucket_exists(self._bucket):
            self._client.make_bucket(self._bucket)
            logger.info("Created MinIO bucket: %s", self._bucket)

    def _run_payload_key(self, simulation_id: uuid.UUID | str) -> str:
        """Object key for the whole-run visualization payload."""
        return f"results/{simulation_id}/payload.json"

    def _run_summary_key(self, simulation_id: uuid.UUID | str) -> str:
        """Object key for the small, listable summary of a run."""
        return f"results/{simulation_id}/summary.json"

    def _step_prefix(self, simulation_id: uuid.UUID | str, step_index: int) -> str:
        """Derive the object key prefix for a specific time step."""
        return f"results/{simulation_id}/step_{step_index:06d}"

    def _meta_key(self, simulation_id: uuid.UUID | str, step_index: int) -> str:
        """Object key for step metadata JSON."""
        return f"{self._step_prefix(simulation_id, step_index)}/metadata.json"

    def _displacement_key(self, simulation_id: uuid.UUID | str, step_index: int) -> str:
        """Object key for displacement field data."""
        return f"{self._step_prefix(simulation_id, step_index)}/displacement.pkl"

    def _pressure_key(self, simulation_id: uuid.UUID | str, step_index: int) -> str:
        """Object key for pressure field data."""
        return f"{self._step_prefix(simulation_id, step_index)}/pressure.pkl"

    def _put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        """Upload raw bytes to MinIO."""
        stream = io.BytesIO(data)
        self._client.put_object(
            bucket_name=self._bucket,
            object_name=key,
            data=stream,
            length=len(data),
            content_type=content_type,
        )

    def _get_bytes(self, key: str) -> bytes:
        """Download raw bytes from MinIO."""
        response = self._client.get_object(
            bucket_name=self._bucket,
            object_name=key,
        )
        data = response.read()
        response.close()
        response.release_conn()
        return data

    async def save_step(
        self,
        simulation_id: uuid.UUID,
        step: TimeStep,
        displacement: Any,
        pressure: Any,
    ) -> None:
        """Persist the displacement and pressure fields for a single time step.

        The metadata object carries the field *summaries* (min/max/mean) so
        ``GET /simulations/{id}/results`` can list them without downloading
        every array; the arrays themselves are stored beside it.

        Args:
            simulation_id: UUID of the simulation.
            step: TimeStep metadata for this result.
            displacement: Displacement field data (numpy array or similar).
            pressure: Pressure field data (numpy array or similar).
        """
        # Store metadata as JSON, including the per-field summaries.
        metadata = step.model_dump()
        metadata["fields"] = [
            summary
            for summary in (
                summarise_field("displacement", displacement),
                summarise_field("pressure", pressure),
            )
            if summary is not None
        ]
        meta_bytes = json.dumps(metadata, default=str).encode("utf-8")
        self._put_bytes(
            self._meta_key(simulation_id, step.index),
            meta_bytes,
            content_type="application/json",
        )

        # Store displacement field as pickle
        if displacement is not None:
            disp_bytes = pickle.dumps(displacement)
            self._put_bytes(
                self._displacement_key(simulation_id, step.index),
                disp_bytes,
            )

        # Store pressure field as pickle
        if pressure is not None:
            pres_bytes = pickle.dumps(pressure)
            self._put_bytes(
                self._pressure_key(simulation_id, step.index),
                pres_bytes,
            )

        logger.debug(
            "Saved results for simulation %s, step %d", simulation_id, step.index
        )

    async def save_run_payload(
        self, simulation_id: uuid.UUID | str, payload: dict[str, Any]
    ) -> None:
        """Persist the whole-run visualization payload (mesh + field arrays).

        This is the durable copy of what the solver task also caches in Redis
        under ``solver:{id}:results``; the visualization endpoints fall back to
        it once the Redis key expires.

        Args:
            simulation_id: Simulation identifier (UUID or ``fem-*`` run id).
            payload: JSON-serialisable payload (``mesh``, ``probes``, ...).
        """
        data = json.dumps(payload, default=str).encode("utf-8")
        self._put_bytes(
            self._run_payload_key(simulation_id),
            data,
            content_type="application/json",
        )

        # A small companion object so runs can be listed without downloading
        # the mesh (payloads reach several MB).
        summary = {
            key: value
            for key, value in payload.items()
            if key not in ("mesh", "probes") and not isinstance(value, (list, dict))
        }
        summary["simulation_id"] = str(payload.get("simulation_id", simulation_id))
        # The step count lives inside ``parameters`` (a dict, so the filter
        # above drops it) or is implied by the exported time steps. Copying it
        # up is what lets ``GET /solver/list`` report a finished run's length
        # instead of 0 once the Redis progress record expired.
        total_steps = count_run_steps(payload)
        if total_steps:
            summary["total_steps"] = total_steps
        # The physical inputs the run solved with (``E``, ``nu``, ``k``,
        # ``alpha``, ``phi``, ``mu_f``, ``P0``, ``H``, ...) are a small dict, so
        # the scalar filter above dropped them. They belong in the summary: the
        # interface needs a finished run's material and dimensions to offer a
        # case-specific sensitivity, and reading them should not mean
        # downloading the several-megabyte mesh payload.
        parameters = payload.get("parameters")
        if isinstance(parameters, dict) and parameters:
            summary["parameters"] = parameters
        self._put_bytes(
            self._run_summary_key(simulation_id),
            json.dumps(summary, default=str).encode("utf-8"),
            content_type="application/json",
        )

        logger.info(
            "Saved run payload for simulation %s (%d bytes)",
            simulation_id,
            len(data),
        )

    async def list_run_summaries(self) -> list[dict[str, Any]]:
        """Return the stored summary of every run, newest key last.

        Used to list finished runs after their Redis records expired. Reads
        only the small ``summary.json`` objects, never the mesh payloads.
        """
        summaries: list[dict[str, Any]] = []
        try:
            objects = self._client.list_objects(
                bucket_name=self._bucket, prefix="results/", recursive=True
            )
            keys = [
                obj.object_name
                for obj in objects
                if obj.object_name and obj.object_name.endswith("/summary.json")
            ]
        except S3Error as exc:
            if exc.code == "NoSuchBucket":
                return []
            raise

        for key in sorted(keys):
            try:
                summary = json.loads(self._get_bytes(key).decode("utf-8"))
            except (S3Error, UnicodeDecodeError, json.JSONDecodeError):
                logger.warning("Skipping unreadable run summary %s", key)
                continue
            summary.setdefault("simulation_id", key.split("/")[1])
            summaries.append(summary)
        return summaries

    async def get_run_summary(
        self, simulation_id: uuid.UUID | str
    ) -> dict[str, Any] | None:
        """Return the small stored summary of one run, or ``None``.

        Reads ``summary.json`` only, never the multi-megabyte payload, so a
        status poll after the Redis record expired stays cheap.

        Args:
            simulation_id: Simulation identifier (UUID or ``fem-*`` run id).
        """
        try:
            raw = self._get_bytes(self._run_summary_key(simulation_id))
        except S3Error as exc:
            if exc.code in ("NoSuchKey", "NoSuchBucket"):
                return None
            raise
        try:
            summary: dict[str, Any] = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            logger.warning(
                "Stored run summary for %s is not valid JSON", simulation_id
            )
            return None
        summary.setdefault("simulation_id", str(simulation_id))
        return summary

    async def get_run_payload(
        self, simulation_id: uuid.UUID | str
    ) -> dict[str, Any] | None:
        """Return the stored run payload, or ``None`` when none was written.

        Args:
            simulation_id: Simulation identifier (UUID or ``fem-*`` run id).
        """
        try:
            raw = self._get_bytes(self._run_payload_key(simulation_id))
        except S3Error as exc:
            if exc.code in ("NoSuchKey", "NoSuchBucket"):
                return None
            raise
        try:
            payload: dict[str, Any] = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            logger.exception(
                "Stored run payload for %s is not valid JSON", simulation_id
            )
            return None
        return payload

    async def get_results(self, simulation_id: uuid.UUID) -> list[dict[str, Any]]:
        """Retrieve all stored results for a simulation.

        Scans the results prefix for all step metadata files and returns
        them sorted by step index.

        Args:
            simulation_id: UUID of the simulation.

        Returns:
            List of result dictionaries, one per time step.
        """
        prefix = f"results/{simulation_id}/"
        results: list[dict[str, Any]] = []

        objects = self._client.list_objects(
            bucket_name=self._bucket,
            prefix=prefix,
            recursive=True,
        )

        meta_keys: list[str] = []
        for obj in objects:
            if obj.object_name and obj.object_name.endswith("/metadata.json"):
                meta_keys.append(obj.object_name)

        meta_keys.sort()

        for key in meta_keys:
            meta_bytes = self._get_bytes(key)
            metadata = json.loads(meta_bytes.decode("utf-8"))
            results.append(metadata)

        logger.info(
            "Retrieved %d step results for simulation %s",
            len(results),
            simulation_id,
        )
        return results

    async def get_step(
        self, simulation_id: uuid.UUID, step_index: int
    ) -> dict[str, Any]:
        """Retrieve results for a specific time step.

        Args:
            simulation_id: UUID of the simulation.
            step_index: Zero-based time step index.

        Returns:
            Dictionary with metadata, displacement, and pressure data.

        Raises:
            KeyError: If the step does not exist.
        """
        meta_key = self._meta_key(simulation_id, step_index)

        try:
            meta_bytes = self._get_bytes(meta_key)
        except S3Error as exc:
            if exc.code == "NoSuchKey":
                raise KeyError(
                    f"Step {step_index} not found for simulation {simulation_id}"
                ) from exc
            raise

        metadata = json.loads(meta_bytes.decode("utf-8"))
        result: dict[str, Any] = {"metadata": metadata}

        # Load displacement if available
        try:
            disp_bytes = self._get_bytes(
                self._displacement_key(simulation_id, step_index)
            )
            result["displacement"] = pickle.loads(disp_bytes)  # noqa: S301
        except S3Error:
            result["displacement"] = None

        # Load pressure if available
        try:
            pres_bytes = self._get_bytes(
                self._pressure_key(simulation_id, step_index)
            )
            result["pressure"] = pickle.loads(pres_bytes)  # noqa: S301
        except S3Error:
            result["pressure"] = None

        logger.debug(
            "Retrieved step %d results for simulation %s",
            step_index,
            simulation_id,
        )
        return result
