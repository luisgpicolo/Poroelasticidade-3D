"""Tests for the worker's progress streaming and failure reporting.

Before this, a ``simulation.run`` job published only ``STARTED`` and
``COMPLETED`` on the progress channel — a 20-step run showed nothing in
between — and every failed job logged an extra Celery pool error because
``update_state("FAILURE", meta=...)`` lacked ``exc_type``/``exc_message``.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator

import pytest

from src.simulation.adapters import celery_tasks
from src.simulation.adapters.celery_tasks import SnapshotStreamingSolver
from src.simulation.domain.ports import SolverPort
from src.simulation.domain.value_objects import TimeStep
from tests.conftest import make_simulation_config

TOTAL_STEPS = 4


class _Solver(SolverPort):
    """Solver with field data, used to check publication and delegation."""

    def __init__(self) -> None:
        self.fields = {"pressure": [1.0, 3.0]}
        self.payload = {"mesh": {"vertices": [0.0]}}

    async def solve(self, config) -> AsyncIterator[TimeStep]:  # noqa: ANN001
        for index in range(TOTAL_STEPS):
            yield TimeStep(index=index, time=float(index + 1), dt=1.0)

    async def validate_mesh(self, config) -> bool:  # noqa: ANN001
        return True

    def step_fields(self):
        return self.fields

    def export_payload(self):
        return self.payload


@pytest.fixture()
def published(monkeypatch) -> list[tuple[str, str]]:
    """Capture everything published through the pub/sub helpers."""
    frames: list[tuple[str, str]] = []

    def fake_publish_sync(url: str, channel: str, message: str) -> int:
        frames.append((channel, message))
        return 1

    class FakeRedis:
        def publish(self, channel: str, message: str) -> int:
            return 1

        def close(self) -> None:
            return None

    monkeypatch.setattr(celery_tasks, "publish_sync", fake_publish_sync)
    monkeypatch.setattr(
        celery_tasks.redis.Redis, "from_url", classmethod(lambda cls, url: FakeRedis())
    )
    return frames


def _streaming_solver(sim_id: str, *, min_interval: float = 0.0) -> SnapshotStreamingSolver:
    """Decorated solver whose progress throttle is disabled by default."""
    return SnapshotStreamingSolver(
        _Solver(), sim_id, progress_min_interval_seconds=min_interval
    )


async def _drain(solver: SnapshotStreamingSolver, config) -> list[TimeStep]:  # noqa: ANN001
    return [step async for step in solver.solve(config)]


def _frames(published, channel: str) -> list[dict]:
    return [json.loads(message) for chan, message in published if chan == channel]


class TestPerStepProgress:
    async def test_every_step_publishes_a_progress_frame(self, published) -> None:
        sim_id = str(uuid.uuid4())
        config = make_simulation_config(dt=1.0, t_end=float(TOTAL_STEPS))

        steps = await _drain(_streaming_solver(sim_id), config)

        progress_frames = _frames(published, f"sim:{sim_id}:progress")
        assert len(steps) == TOTAL_STEPS
        assert len(progress_frames) == TOTAL_STEPS
        assert {frame["type"] for frame in progress_frames} == {"progress"}
        assert [frame["payload"]["step"] for frame in progress_frames] == [1, 2, 3, 4]

    async def test_progress_frame_carries_the_progress_message_fields(
        self, published
    ) -> None:
        sim_id = str(uuid.uuid4())
        config = make_simulation_config(dt=1.0, t_end=float(TOTAL_STEPS))

        await _drain(_streaming_solver(sim_id), config)

        first = _frames(published, f"sim:{sim_id}:progress")[0]["payload"]
        assert first["step"] == 1
        assert first["total_steps"] == TOTAL_STEPS
        assert first["progress"] == pytest.approx(1 / TOTAL_STEPS)
        assert first["status"] == "RUNNING"
        assert first["elapsed_seconds"] >= 0

    async def test_throttle_keeps_the_first_and_final_step(self, published) -> None:
        """A very fast solve is rate-limited, never silent about its end."""
        sim_id = str(uuid.uuid4())
        config = make_simulation_config(dt=1.0, t_end=float(TOTAL_STEPS))

        await _drain(_streaming_solver(sim_id, min_interval=60.0), config)

        progress_frames = _frames(published, f"sim:{sim_id}:progress")
        steps = [frame["payload"]["step"] for frame in progress_frames]
        assert steps[0] == 1
        assert steps[-1] == TOTAL_STEPS
        assert progress_frames[-1]["payload"]["progress"] == pytest.approx(1.0)

    async def test_field_snapshots_use_the_solver_field_data(self, published) -> None:
        sim_id = str(uuid.uuid4())
        config = make_simulation_config(dt=1.0, t_end=float(TOTAL_STEPS))

        await _drain(_streaming_solver(sim_id), config)

        field_frames = _frames(published, f"sim:{sim_id}:fields")
        assert field_frames, "no field snapshot was published"
        pressure = field_frames[0]["payload"]["fields"]["pressure"]
        assert pressure == {"min": 1.0, "max": 3.0, "mean": 2.0}


class TestCapabilityDelegation:
    def test_decorator_forwards_the_optional_capabilities(self) -> None:
        inner = _Solver()
        decorated = SnapshotStreamingSolver(inner, "fem-1")

        assert decorated.step_fields() == inner.fields
        assert decorated.export_payload() == inner.payload


class TestFailureReporting:
    def test_failed_run_publishes_failed_and_reraises_without_failure_state(
        self, monkeypatch
    ) -> None:
        """The task must not call ``update_state('FAILURE', ...)``.

        Celery's result backend rejects that meta without exc_type/exc_message
        ('Pool callback raised exception: ValueError(...)'); re-raising already
        records a proper FAILURE with the traceback.
        """
        frames: list[dict] = []
        states: list[str] = []

        def fake_publish_progress(client, sim_id, data, *, msg_type=None) -> None:  # noqa: ANN001
            frames.append(data)

        class FakeRedis:
            def close(self) -> None:
                return None

        class ExplodingMinio:
            def __init__(self, **kwargs) -> None:
                raise RuntimeError("object storage unreachable")

        monkeypatch.setattr(celery_tasks, "_publish_progress", fake_publish_progress)
        monkeypatch.setattr(
            celery_tasks, "_publish_notification_sync", lambda *a, **k: None
        )
        monkeypatch.setattr(
            celery_tasks.redis.Redis, "from_url", classmethod(lambda cls, url: FakeRedis())
        )
        monkeypatch.setattr("minio.Minio", ExplodingMinio)
        monkeypatch.setattr(
            celery_tasks.run_simulation_task,
            "update_state",
            lambda **kwargs: states.append(kwargs.get("state", "")),
        )

        with pytest.raises(RuntimeError, match="object storage unreachable"):
            celery_tasks.run_simulation_task.run(str(uuid.uuid4()))

        assert states == ["STARTED"]
        assert [frame["status"] for frame in frames] == ["STARTED", "FAILED"]
        assert "object storage unreachable" in frames[-1]["error"]
