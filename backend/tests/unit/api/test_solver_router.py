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
