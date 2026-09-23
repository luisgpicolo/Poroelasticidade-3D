"""Unit tests for the solver router contract (stop, status, results, list)."""

from __future__ import annotations

import asyncio

import pytest
from fastapi import HTTPException

pytest.importorskip("fastapi")
solver = pytest.importorskip("src.api.routers.solver")


class _FakeRedis:
    """Minimal stand-in for the redis client used by the solver router."""

    def __init__(self, store: dict[str, str] | None = None, *, broken: bool = False):
        self.store = store if store is not None else {}
        self.broken = broken

    def _check(self) -> None:
        if self.broken:
            raise ConnectionError("Redis is down")

    def get(self, key):
        self._check()
        return self.store.get(key)

    def exists(self, key):
        self._check()
        return 1 if key in self.store else 0

    def set(self, key, value, ex=None):
        self._check()
        self.store[key] = value

    def keys(self, _pattern):
        self._check()
        return [k for k in self.store if k.endswith(":progress")]

    def close(self):
        return None


@pytest.fixture()
def fake_redis(monkeypatch):
    def _install(store=None, *, broken=False):
        client = _FakeRedis(store, broken=broken)
        monkeypatch.setattr(solver, "_redis_client", lambda: client)
        return client

    return _install


class TestStopSolver:
    def test_accepts_sim_id_from_query(self, fake_redis) -> None:
        client = fake_redis({"solver:fem-1:progress": '{"status": "running"}'})
        result = asyncio.run(solver.stop_solver(sim_id="fem-1", payload=None))
        assert result == {"simulation_id": "fem-1", "status": "stop_requested"}
        assert client.store["solver:fem-1:stop"] == "1"

    @pytest.mark.parametrize("alias", ["sim_id", "simulation_id"])
    def test_accepts_sim_id_from_json_body(self, fake_redis, alias: str) -> None:
        """Backwards compatible with clients that post the id in the body."""
        client = fake_redis({"solver:fem-2:progress": '{"status": "running"}'})
        payload = solver.SolverStopRequest.model_validate({alias: "fem-2"})
        result = asyncio.run(solver.stop_solver(sim_id="", payload=payload))
        assert result["simulation_id"] == "fem-2"
        assert client.store["solver:fem-2:stop"] == "1"

    def test_missing_identifier_returns_400_with_instructions(self, fake_redis) -> None:
        fake_redis({})
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.stop_solver(sim_id="", payload=None))
        assert excinfo.value.status_code == 400
        assert "sim_id" in excinfo.value.detail

    def test_unknown_run_returns_404_and_records_nothing(self, fake_redis) -> None:
        client = fake_redis({})
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.stop_solver(sim_id="fem-000", payload=None))
        assert excinfo.value.status_code == 404
        assert "fem-000" in excinfo.value.detail
        assert client.store == {}

    def test_redis_down_returns_503(self, fake_redis) -> None:
        fake_redis({}, broken=True)
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.stop_solver(sim_id="fem-1", payload=None))
        assert excinfo.value.status_code == 503


class TestStatusAndResults:
    def test_status_returns_progress(self, fake_redis) -> None:
        fake_redis({"solver:fem-3:progress": '{"status": "running", "progress": 42}'})
        result = asyncio.run(solver.solver_status("fem-3", current_user=None))
        assert result["status"] == "running"
        assert result["simulation_id"] == "fem-3"

    def test_unknown_status_returns_404(self, fake_redis) -> None:
        fake_redis({})
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_status("fem-000", current_user=None))
        assert excinfo.value.status_code == 404

    def test_status_reports_503_when_redis_is_down(self, fake_redis) -> None:
        fake_redis({}, broken=True)
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_status("fem-3", current_user=None))
        assert excinfo.value.status_code == 503

    def test_unknown_results_return_404(self, fake_redis) -> None:
        fake_redis({})
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_results("fem-000", current_user=None))
        assert excinfo.value.status_code == 404

    def test_running_run_without_results_returns_409(self, fake_redis) -> None:
        fake_redis({"solver:fem-4:progress": '{"status": "running"}'})
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_results("fem-4", current_user=None))
        assert excinfo.value.status_code == 409
        assert "solver/status/fem-4" in excinfo.value.detail

    def test_completed_run_returns_results(self, fake_redis) -> None:
        fake_redis({"solver:fem-5:results": '{"solver_type": "fenicsx_biot"}'})
        result = asyncio.run(solver.solver_results("fem-5", current_user=None))
        assert result["solver_type"] == "fenicsx_biot"


@pytest.fixture()
def no_object_storage(monkeypatch):
    """The listing also merges the runs kept in MinIO (BE-R-13).

    Without this, the test talks to whatever object storage the environment
    happens to expose: a single real run stored by the local stack made four of
    these assertions fail, because the listing legitimately contained it.
    """
    async def _empty() -> list[dict]:
        return []

    monkeypatch.setattr(solver, "_list_stored_runs", _empty)


@pytest.mark.usefixtures("no_object_storage")
class TestRunListing:
    def test_created_at_comes_from_the_run_identifier(self, fake_redis) -> None:
        """Regression: every run used to report a hard-coded 2026-03-30 date."""
        fake_redis({
            "solver:fem-1790097076514:progress": '{"status": "completed", "elapsed": 3}',
        })
        runs = asyncio.run(solver.list_solver_runs(current_user=None))
        assert len(runs) == 1
        assert runs[0]["created_at"] == "2026-09-22T17:11:16Z"

    def test_started_at_is_preferred_when_present(self, fake_redis) -> None:
        fake_redis({
            "solver:fem-1790097076514:progress":
                '{"status": "completed", "started_at": "2026-09-22T10:00:00Z"}',
        })
        runs = asyncio.run(solver.list_solver_runs(current_user=None))
        assert runs[0]["created_at"] == "2026-09-22T10:00:00Z"

    def test_unparsable_identifier_reports_unknown_instead_of_a_fake_date(
        self, fake_redis
    ) -> None:
        fake_redis({"solver:fem-abc:progress": '{"status": "completed"}'})
        runs = asyncio.run(solver.list_solver_runs(current_user=None))
        assert runs[0]["created_at"] is None

    def test_runs_are_listed_newest_first(self, fake_redis) -> None:
        fake_redis({
            "solver:fem-1000000000000:progress": '{"status": "completed"}',
            "solver:fem-2000000000000:progress": '{"status": "completed"}',
        })
        runs = asyncio.run(solver.list_solver_runs(current_user=None))
        assert [run["id"] for run in runs] == [
            "fem-2000000000000",
            "fem-1000000000000",
        ]


class TestStatusFallsBackToObjectStorage:
    """``/status`` answered 404 an hour after a run that ``/results`` still served."""

    @staticmethod
    def _no_progress(monkeypatch) -> None:
        monkeypatch.setattr(solver, "_read_json", lambda key: None)

    @staticmethod
    def _stored(monkeypatch, summary=None, payload=None) -> None:
        async def fake_summary(sim_id: str):
            return summary

        async def fake_payload(sim_id: str):
            return payload

        monkeypatch.setattr(solver, "_read_stored_summary", fake_summary)
        monkeypatch.setattr(solver, "_read_stored_results", fake_payload)

    def test_completed_run_is_rebuilt_from_the_stored_summary(self, monkeypatch) -> None:
        self._no_progress(monkeypatch)
        self._stored(
            monkeypatch,
            summary={
                "simulation_id": "fem-1790110179937",
                "status": "completed",
                "solver_type": "fenicsx_biot",
                "element_type": "tet10",
                "elapsed_seconds": 41.2,
                "total_steps": 10,
            },
        )

        result = asyncio.run(
            solver.solver_status("fem-1790110179937", current_user=None)
        )

        assert result["status"] == "completed"
        assert result["total_steps"] == 10
        assert result["step"] == 10
        assert result["progress"] == 100.0
        assert result["elapsed"] == 41.2
        assert result["element_type"] == "tet10"
        # The frame says plainly where it came from.
        assert result["source"] == "object_storage"
        assert result["created_at"].startswith("2026-")

    def test_older_runs_without_a_summary_use_the_payload(self, monkeypatch) -> None:
        """Runs stored before summary.json existed still have payload.json."""
        self._no_progress(monkeypatch)
        self._stored(
            monkeypatch,
            payload={
                "simulation_id": "fem-1790110179937",
                "status": "completed",
                "element_type": "tet4",
                "parameters": {"num_steps": 7},
            },
        )

        result = asyncio.run(
            solver.solver_status("fem-1790110179937", current_user=None)
        )

        assert result["total_steps"] == 7
        assert result["status"] == "completed"

    def test_a_run_nobody_stored_is_still_404(self, monkeypatch) -> None:
        self._no_progress(monkeypatch)
        self._stored(monkeypatch)

        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_status("fem-000", current_user=None))

        assert excinfo.value.status_code == 404

    def test_a_live_progress_record_still_wins(self, fake_redis, monkeypatch) -> None:
        fake_redis({"solver:fem-9:progress": '{"status": "running", "progress": 30}'})
        self._stored(monkeypatch, summary={"status": "completed"})

        result = asyncio.run(solver.solver_status("fem-9", current_user=None))

        assert result["status"] == "running"
        assert "source" not in result


class TestListingStepCount:
    """``/list`` reported total_steps 0 for every completed run it restored."""

    @staticmethod
    def _entry(record: dict) -> dict:
        return solver._run_entry("fem-1790110179937", record)

    def test_reads_the_progress_records_total_steps(self) -> None:
        assert self._entry({"total_steps": 10})["total_steps"] == 10

    def test_reads_num_steps_out_of_the_stored_parameters(self) -> None:
        assert self._entry({"parameters": {"num_steps": 10}})["total_steps"] == 10

    def test_falls_back_to_the_exported_time_steps(self) -> None:
        payload = {"mesh": {"time_steps": [0.0, 0.5, 1.0]}}
        assert self._entry(payload)["total_steps"] == 3

    def test_a_record_without_any_step_count_reports_zero(self) -> None:
        assert self._entry({})["total_steps"] == 0

    def test_listing_a_stored_run_reports_its_length(self, monkeypatch) -> None:
        class EmptyRedis:
            def keys(self, pattern):  # noqa: ANN001
                return []

            def close(self) -> None:
                return None

        async def fake_stored_runs():
            return [
                {
                    "simulation_id": "fem-1790110179937",
                    "status": "completed",
                    "element_type": "tet10",
                    "total_steps": 10,
                }
            ]

        monkeypatch.setattr(solver, "_redis_client", lambda: EmptyRedis())
        monkeypatch.setattr(solver, "_list_stored_runs", fake_stored_runs)

        runs = asyncio.run(solver.list_solver_runs(current_user=None))

        assert [run["total_steps"] for run in runs] == [10]


class TestRunParameters:
    """What a finished run solved with, without downloading its mesh.

    ``GET /solver/results/{id}`` answers with the whole visualization payload
    (several megabytes). A client that only needs the material, the dimensions
    and the applied load had nowhere to ask, so the case-specific sensitivity of
    a real FEniCSx run refused with "The selected simulation has no material
    properties" while the values were sitting in the stored ``parameters``.
    """

    PARAMETERS = {
        "E": 14.4e9,
        "nu": 0.2,
        "k": 1.9e-13,
        "alpha": 0.79,
        "phi": 0.21,
        "mu_f": 1e-3,
        "P0": 1e6,
        "H": 10.0,
        "total_time": 10.0,
        "num_steps": 20,
    }

    @staticmethod
    def _sources(monkeypatch, *, summary=None, payload=None, redis_results=None) -> None:
        async def fake_summary(sim_id: str):
            return summary

        async def fake_payload(sim_id: str):
            return payload

        monkeypatch.setattr(solver, "_read_stored_summary", fake_summary)
        monkeypatch.setattr(solver, "_read_stored_results", fake_payload)
        monkeypatch.setattr(solver, "_read_results", lambda sim_id: redis_results)
        monkeypatch.setattr(solver, "_read_progress", lambda sim_id: None)

    def test_reads_the_cheap_stored_summary_first(self, monkeypatch) -> None:
        self._sources(
            monkeypatch,
            summary={"simulation_id": "fem-1", "parameters": self.PARAMETERS},
            payload={"parameters": {"E": 1.0}},
        )

        answer = asyncio.run(solver.solver_run_parameters("fem-1", current_user=None))

        assert answer["parameters"] == self.PARAMETERS
        assert answer["source"] == "object_storage_summary"
        assert "mesh" not in answer

    def test_falls_back_to_redis_then_to_the_stored_payload(self, monkeypatch) -> None:
        self._sources(monkeypatch, redis_results={"parameters": self.PARAMETERS})
        assert (
            asyncio.run(solver.solver_run_parameters("fem-1", current_user=None))["source"]
            == "redis"
        )

        self._sources(monkeypatch, payload={"parameters": self.PARAMETERS})
        assert (
            asyncio.run(solver.solver_run_parameters("fem-1", current_user=None))["source"]
            == "object_storage"
        )

    def test_an_unknown_run_is_a_404_that_says_so(self, monkeypatch) -> None:
        self._sources(monkeypatch)

        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_run_parameters("fem-1", current_user=None))

        assert excinfo.value.status_code == 404
        assert "no solver run is registered" in str(excinfo.value.detail)

    def test_a_known_run_without_parameters_says_that_instead(self, monkeypatch) -> None:
        self._sources(monkeypatch, summary={"simulation_id": "fem-1", "status": "completed"})

        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(solver.solver_run_parameters("fem-1", current_user=None))

        assert excinfo.value.status_code == 404
        assert "kept no solver parameters" in str(excinfo.value.detail)

    def test_the_listing_carries_the_parameters_when_the_record_has_them(self) -> None:
        entry = solver._run_entry("fem-1", {"total_steps": 20, "parameters": self.PARAMETERS})
        assert entry["parameters"] == self.PARAMETERS

    def test_the_listing_invents_nothing_when_the_record_has_none(self) -> None:
        assert "parameters" not in solver._run_entry("fem-1", {"total_steps": 20})
