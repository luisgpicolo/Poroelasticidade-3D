"""Unit tests for simulations router helpers."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi")
simulations = pytest.importorskip("src.api.routers.simulations")

from src.api.schemas.simulation import SimulationStatus  # noqa: E402
from src.simulation.domain.entities import (  # noqa: E402
    SimulationStatus as EntityStatus,
)


class TestEntityStatusToApi:
    @pytest.mark.parametrize(
        ("entity_status", "expected"),
        [
            (EntityStatus.PENDING, SimulationStatus.QUEUED),
            (EntityStatus.MESHING, SimulationStatus.RUNNING),
            (EntityStatus.RUNNING, SimulationStatus.RUNNING),
            (EntityStatus.COMPLETED, SimulationStatus.COMPLETED),
            (EntityStatus.FAILED, SimulationStatus.FAILED),
            (EntityStatus.CANCELLED, SimulationStatus.CANCELLED),
        ],
    )
    def test_known_statuses(self, entity_status, expected) -> None:
        assert simulations._entity_status_to_api(entity_status) is expected

    def test_unknown_status_defaults_to_queued(self) -> None:
        assert simulations._entity_status_to_api("SOMETHING_NEW") is SimulationStatus.QUEUED
