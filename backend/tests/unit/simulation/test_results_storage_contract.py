"""Contract tests for the MinIO results storage.

Two guarantees are pinned here, because the REST and visualization endpoints
depend on them:

- a step's ``metadata.json`` carries the min/max/mean summary of each field it
  was given (``GET /simulations/{id}/results`` returned ``fields: []`` for
  every run before this);
- a finished run's visualization payload is written to, and read back from,
  ``results/{id}/payload.json`` under the same key for UUID and ``fem-*`` ids.

A fake MinIO client keeps the test hermetic (no container, no network).
"""

from __future__ import annotations

import json
import pickle
import uuid

import pytest

pytest.importorskip("minio", reason="minio client not installed")

from minio.error import S3Error  # noqa: E402

from src.simulation.adapters.results_storage import (  # noqa: E402
    MinIOResultsStorage,
    summarise_field,
)
from src.simulation.domain.value_objects import TimeStep  # noqa: E402


class _FakeResponse:
    def __init__(self, data: bytes) -> None:
        self._data = data

    def read(self) -> bytes:
        return self._data

    def close(self) -> None:
        return None

    def release_conn(self) -> None:
        return None


class FakeMinio:
    """Minimal in-memory stand-in for the MinIO client."""

    def __init__(self, *, has_bucket: bool = True) -> None:
        self.objects: dict[str, bytes] = {}
        self.created_buckets: list[str] = []
        self._has_bucket = has_bucket

    def bucket_exists(self, bucket_name: str) -> bool:
        return self._has_bucket

    def make_bucket(self, bucket_name: str) -> None:
        self.created_buckets.append(bucket_name)
        self._has_bucket = True

    def put_object(self, bucket_name, object_name, data, length, content_type=None) -> None:  # noqa: ANN001
        self.objects[object_name] = data.read()

    def get_object(self, bucket_name: str, object_name: str) -> _FakeResponse:
        if object_name not in self.objects:
            raise S3Error(
                code="NoSuchKey",
                message="missing",
                resource=object_name,
                request_id="1",
                host_id="1",
                response=None,  # type: ignore[arg-type]
            )
        return _FakeResponse(self.objects[object_name])

    def list_objects(self, bucket_name, prefix, recursive=False):  # noqa: ANN001
        for name in sorted(self.objects):
            if name.startswith(prefix):
                yield type("Obj", (), {"object_name": name})()


@pytest.fixture()
def client() -> FakeMinio:
    return FakeMinio()


@pytest.fixture()
def storage(client: FakeMinio) -> MinIOResultsStorage:
    return MinIOResultsStorage(client=client)  # type: ignore[arg-type]


class TestSummariseField:
    def test_returns_min_max_mean(self) -> None:
        assert summarise_field("pressure", [1.0, 2.0, 3.0]) == {
            "field_name": "pressure",
            "min_value": 1.0,
            "max_value": 3.0,
            "mean_value": 2.0,
        }

    @pytest.mark.parametrize("values", [None, [], [float("nan")], ["not-a-number"]])
    def test_returns_none_when_there_is_nothing_to_summarise(self, values) -> None:
        assert summarise_field("displacement", values) is None


class TestSaveStep:
    async def test_metadata_contains_the_field_summaries(self, storage, client) -> None:
        sim_id = uuid.uuid4()
        step = TimeStep(index=3, time=1.5, dt=0.5, iterations=2)

        await storage.save_step(
            simulation_id=sim_id,
            step=step,
            displacement=[0.0, 2.0],
            pressure=[5.0, 15.0],
        )

        key = f"results/{sim_id}/step_000003/metadata.json"
        metadata = json.loads(client.objects[key])
        assert metadata["index"] == 3
        assert metadata["fields"] == [
            {
                "field_name": "displacement",
                "min_value": 0.0,
                "max_value": 2.0,
                "mean_value": 1.0,
            },
            {
                "field_name": "pressure",
                "min_value": 5.0,
                "max_value": 15.0,
                "mean_value": 10.0,
            },
        ]

    async def test_arrays_are_stored_next_to_the_metadata(self, storage, client) -> None:
        sim_id = uuid.uuid4()
        await storage.save_step(
            simulation_id=sim_id,
            step=TimeStep(index=0, time=1.0, dt=1.0),
            displacement=[1.0],
            pressure=[2.0],
        )

        prefix = f"results/{sim_id}/step_000000"
        assert pickle.loads(client.objects[f"{prefix}/displacement.pkl"]) == [1.0]  # noqa: S301
        assert pickle.loads(client.objects[f"{prefix}/pressure.pkl"]) == [2.0]  # noqa: S301

    async def test_backend_without_fields_stores_an_empty_summary_list(
        self, storage, client
    ) -> None:
        sim_id = uuid.uuid4()
        await storage.save_step(
            simulation_id=sim_id,
            step=TimeStep(index=0, time=1.0, dt=1.0),
            displacement=None,
            pressure=None,
        )

        metadata = json.loads(client.objects[f"results/{sim_id}/step_000000/metadata.json"])
        assert metadata["fields"] == []

    async def test_results_listing_returns_the_summaries(self, storage) -> None:
        sim_id = uuid.uuid4()
        await storage.save_step(
            simulation_id=sim_id,
            step=TimeStep(index=0, time=1.0, dt=1.0),
            displacement=[1.0, 3.0],
            pressure=None,
        )

        results = await storage.get_results(sim_id)

        assert len(results) == 1
        assert results[0]["fields"][0]["field_name"] == "displacement"


class TestRunPayload:
    @pytest.mark.parametrize("sim_id", ["fem-1790097076514", str(uuid.uuid4())])
    async def test_payload_round_trips_under_one_key_scheme(
        self, storage, client, sim_id
    ) -> None:
        payload = {"mesh": {"vertices": [0.0, 1.0, 2.0], "fields": {"pressure": [[1.0]]}}}

        await storage.save_run_payload(sim_id, payload)

        assert f"results/{sim_id}/payload.json" in client.objects
        assert await storage.get_run_payload(sim_id) == payload

    async def test_a_small_summary_is_written_beside_the_payload(
        self, storage, client
    ) -> None:
        await storage.save_run_payload(
            "fem-1",
            {
                "simulation_id": "fem-1",
                "status": "completed",
                "element_type": "tet10",
                "elapsed_seconds": 9.4,
                "mesh": {"vertices": [0.0] * 1000},
            },
        )

        summary = json.loads(client.objects["results/fem-1/summary.json"])
        assert summary == {
            "simulation_id": "fem-1",
            "status": "completed",
            "element_type": "tet10",
            "elapsed_seconds": 9.4,
        }

    async def test_the_summary_keeps_the_solver_parameters(
        self, storage, client
    ) -> None:
        """What the run solved with must survive without the mesh.

        The scalar filter dropped ``parameters`` because it is a dict, so a
        finished run could only be described by downloading the several-megabyte
        payload -- and the case-specific sensitivity of a real FEniCSx run had
        nothing to read.
        """
        parameters = {"E": 14.4e9, "nu": 0.2, "P0": 1e6, "H": 10.0, "num_steps": 20}

        await storage.save_run_payload(
            "fem-1",
            {
                "simulation_id": "fem-1",
                "status": "completed",
                "parameters": parameters,
                "mesh": {"vertices": [0.0] * 1000},
                "probes": {"probe_lines": [{"positions": [0.0]}]},
            },
        )

        summary = json.loads(client.objects["results/fem-1/summary.json"])

        assert summary["parameters"] == parameters
        # ...and still without the two heavy blocks.
        assert "mesh" not in summary
        assert "probes" not in summary

    async def test_a_run_without_parameters_gets_no_empty_block(
        self, storage, client
    ) -> None:
        await storage.save_run_payload(
            "fem-1", {"simulation_id": "fem-1", "status": "completed", "parameters": {}}
        )

        assert "parameters" not in json.loads(client.objects["results/fem-1/summary.json"])

    async def test_runs_can_be_listed_without_reading_the_mesh(
        self, storage
    ) -> None:
        await storage.save_run_payload(
            "fem-1", {"simulation_id": "fem-1", "status": "completed", "mesh": {}}
        )
        await storage.save_run_payload(
            "fem-2", {"simulation_id": "fem-2", "status": "stopped", "mesh": {}}
        )

        summaries = await storage.list_run_summaries()

        assert [s["simulation_id"] for s in summaries] == ["fem-1", "fem-2"]
        assert [s["status"] for s in summaries] == ["completed", "stopped"]

    async def test_missing_payload_returns_none(self, storage) -> None:
        assert await storage.get_run_payload("fem-does-not-exist") is None

    async def test_payload_does_not_appear_as_a_step_result(self, storage) -> None:
        sim_id = uuid.uuid4()
        await storage.save_run_payload(sim_id, {"mesh": {}})

        assert await storage.get_results(sim_id) == []

    def test_read_only_client_never_creates_the_bucket(self) -> None:
        client = FakeMinio(has_bucket=False)

        MinIOResultsStorage(client=client, ensure_bucket=False)  # type: ignore[arg-type]

        assert client.created_buckets == []
