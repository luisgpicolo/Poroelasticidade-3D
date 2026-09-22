"""Unit tests for the low-overhead Redis reporting used by the FEM worker."""

from __future__ import annotations

import sys
import types
from unittest.mock import MagicMock

import pytest

from src.simulation.adapters import celery_solver_task
from src.simulation.adapters.celery_solver_task import ProgressUpdateThrottle, StopCheckThrottle


def test_progress_throttle_skips_sub_percent_updates_before_interval() -> None:
    throttle = ProgressUpdateThrottle(min_interval_seconds=0.25, min_percent_delta=1.0)

    assert throttle.should_write(progress=0.0, now=0.0)
    assert not throttle.should_write(progress=0.5, now=0.10)
    assert not throttle.should_write(progress=1.0, now=0.20)


def test_progress_throttle_requires_elapsed_interval_for_a_meaningful_update() -> None:
    throttle = ProgressUpdateThrottle(min_interval_seconds=0.25, min_percent_delta=1.0)

    assert throttle.should_write(progress=0.0, now=0.0)
    assert not throttle.should_write(progress=3.0, now=0.24)
    assert throttle.should_write(progress=3.0, now=0.25)


def test_progress_throttle_keeps_the_terminal_update_mandatory() -> None:
    throttle = ProgressUpdateThrottle(min_interval_seconds=0.25, min_percent_delta=1.0)

    assert throttle.should_write(progress=0.0, now=0.0)
    assert not throttle.should_write(progress=0.5, now=0.1)
    assert throttle.should_write(progress=100.0, now=0.11, terminal=True)


def test_slow_run_reports_a_heartbeat_before_advancing_one_percent() -> None:
    throttle = ProgressUpdateThrottle()
    assert throttle.should_write(progress=0.0, now=0.0)
    assert not throttle.should_write(progress=0.1, now=0.5)
    assert throttle.should_write(progress=0.2, now=1.0)


def test_stop_check_throttle_polls_immediately_then_at_bounded_cadence() -> None:
    throttle = StopCheckThrottle(min_interval_seconds=0.25)

    assert throttle.should_check(now=0.0)
    assert not throttle.should_check(now=0.24)
    assert throttle.should_check(now=0.25)


def test_task_closes_reused_client_when_initial_redis_write_fails(monkeypatch) -> None:
    client = MagicMock()
    client.set.side_effect = ConnectionError("redis unavailable")
    monkeypatch.setattr(celery_solver_task, "_redis_client", lambda: client)

    with pytest.raises(ConnectionError, match="redis unavailable"):
        celery_solver_task.run_fenicsx_task.run({"sim_id": "example", "solver": {"time_steps": 1}})

    client.close.assert_called_once()


def test_completed_status_is_written_after_results_are_available(monkeypatch) -> None:
    class FakeBiot:
        def __init__(self, _params) -> None:
            pass

        def create_mesh(self) -> None:
            pass

        def setup_function_spaces(self) -> None:
            pass

        def apply_boundary_conditions(self) -> None:
            pass

        def assemble_system(self) -> None:
            pass

        def solve(self, callback):
            callback(1, 1.0, None, None, {})
            return {}

    biot_solver = types.ModuleType("solver.biot_solver")
    biot_solver.BiotSolver = FakeBiot
    consolidation = types.ModuleType("solver.consolidation")
    consolidation.constants = lambda *_args: None
    consolidation.validate_fem_payload = lambda _payload: 1
    material = types.ModuleType("solver.material")
    material.PoroelasticMaterial = lambda **_kwargs: object()
    fem_payload = types.ModuleType("solver.fem_payload")
    fem_payload.build_fem_payload = lambda *_args: {"fields": {}}
    for name, module in {
        "solver.biot_solver": biot_solver,
        "solver.consolidation": consolidation,
        "solver.material": material,
        "solver.fem_payload": fem_payload,
    }.items():
        monkeypatch.setitem(sys.modules, name, module)

    client = MagicMock()
    client.get.return_value = None
    client_factory = MagicMock(return_value=client)
    monkeypatch.setattr(celery_solver_task, "_redis_client", client_factory)
    # Object storage is exercised by its own test below; keep this one hermetic.
    monkeypatch.setattr(celery_solver_task, "_persist_run_payload", lambda *_args: None)
    result = celery_solver_task.run_fenicsx_task.run({"sim_id": "example", "solver": {"time_steps": 1}})

    assert result["status"] == "completed"
    written_keys = [call.args[0] for call in client.set.call_args_list]
    assert written_keys == [
        "solver:example:progress",
        "solver:example:results",
        "solver:example:progress",
    ]
    client_factory.assert_called_once()
    client.close.assert_called_once()


def test_synthetic_fast_solve_writes_five_status_updates() -> None:
    """A 1,000-step, one-second callback stream emits five status writes."""
    client = MagicMock()
    throttle = ProgressUpdateThrottle(min_interval_seconds=0.25, min_percent_delta=1.0)

    writes = 1  # The task's explicit initial status write seeds the throttle.
    assert throttle.should_write(progress=0.0, now=0.0)
    for step in range(1, 1001):
        if step < 1000 and throttle.should_write(progress=step / 10, now=step / 1000):
            client.set("solver:example:progress", "{}", ex=3600)
            writes += 1
    client.set("solver:example:progress", '{"status": "completed"}', ex=3600)
    writes += 1
    client.close()

    assert writes == 5  # initial + three 250ms intervals + terminal state
    client.close.assert_called_once()


def test_completed_run_is_also_persisted_to_object_storage(monkeypatch) -> None:
    """The Redis copy expires; the durable copy must be written too."""
    class FakeBiot:
        def __init__(self, _params) -> None:
            pass

        def create_mesh(self) -> None:
            pass

        def setup_function_spaces(self) -> None:
            pass

        def apply_boundary_conditions(self) -> None:
            pass

        def assemble_system(self) -> None:
            pass

        def solve(self, callback):
            callback(1, 1.0, None, None, {})
            return {}

    biot_solver = types.ModuleType("solver.biot_solver")
    biot_solver.BiotSolver = FakeBiot
    consolidation = types.ModuleType("solver.consolidation")
    consolidation.constants = lambda *_args: None
    consolidation.validate_fem_payload = lambda _payload: 1
    material = types.ModuleType("solver.material")
    material.PoroelasticMaterial = lambda **_kwargs: object()
    fem_payload = types.ModuleType("solver.fem_payload")
    fem_payload.build_fem_payload = lambda *_args: {"mesh": {"vertices": [0.0]}}
    for name, module in {
        "solver.biot_solver": biot_solver,
        "solver.consolidation": consolidation,
        "solver.material": material,
        "solver.fem_payload": fem_payload,
    }.items():
        monkeypatch.setitem(sys.modules, name, module)

    client = MagicMock()
    client.get.return_value = None
    monkeypatch.setattr(celery_solver_task, "_redis_client", MagicMock(return_value=client))

    saved: dict[str, dict] = {}

    class FakeStorage:
        async def save_run_payload(self, sim_id, payload) -> None:
            saved[sim_id] = payload

    monkeypatch.setattr(celery_solver_task, "_results_storage", lambda: FakeStorage())

    celery_solver_task.run_fenicsx_task.run({"sim_id": "example", "solver": {"time_steps": 1}})

    assert saved["example"]["mesh"] == {"vertices": [0.0]}
    assert saved["example"]["status"] == "completed"


def test_object_storage_failure_never_fails_the_run(monkeypatch, caplog) -> None:
    def explode() -> None:
        raise RuntimeError("minio unreachable")

    monkeypatch.setattr(celery_solver_task, "_results_storage", explode)

    celery_solver_task._persist_run_payload("example", {"mesh": {}})

    assert "Could not persist run example" in caplog.text
