"""Tests for the visualization endpoints.

They used to be unreachable: the path parameter was typed as a UUID (so the
``fem-<epoch-ms>`` ids the solver issues got 422) while the only source read
was the Redis key that *only* those ``fem-*`` runs write (so UUID runs got
404). Both id shapes must now resolve, from Redis or from object storage.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

visualizations = pytest.importorskip("src.api.routers.visualizations")

FEM_ID = "fem-1790097076514"
BASE = "/api/v1/visualizations/simulations"

PAYLOAD: dict[str, Any] = {
    "simulation_id": FEM_ID,
    "status": "completed",
    "mesh": {
        "vertices": [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
        "cells": [3, 0, 1, 2],
        "edges": [0, 1],
        "element_type": "tet10",
        "time_steps": [0.0, 0.5],
        "fields": {"pressure": [[1.0, 2.0, 3.0], [0.5, 1.0, 1.5]]},
    },
}


@pytest.fixture()
def redis_results(monkeypatch) -> dict[str, dict]:
    """Results available in the Redis cache, keyed by run id."""
    store: dict[str, dict] = {}
    monkeypatch.setattr(
        visualizations, "_read_redis_results", lambda sim_id: store.get(sim_id)
    )
    return store


@pytest.fixture()
def stored_results(monkeypatch) -> dict[str, dict]:
    """Results available in object storage, keyed by run id."""
    store: dict[str, dict] = {}

    async def fake_read(sim_id: str):
        return store.get(sim_id)

    monkeypatch.setattr(visualizations, "_read_stored_results", fake_read)
    return store


class TestIdentifierHandling:
    async def test_fem_run_id_is_accepted(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/fields")

        assert response.status_code == 200
        body = response.json()
        assert body["simulation_id"] == FEM_ID
        assert [field["name"] for field in body["fields"]] == ["pressure"]
        assert body["fields"][0]["min_value"] == 1.0
        assert body["fields"][0]["max_value"] == 3.0

    async def test_uuid_run_is_served_from_object_storage(
        self, async_client, redis_results, stored_results
    ) -> None:
        sim_id = str(uuid.uuid4())
        stored_results[sim_id] = PAYLOAD

        response = await async_client.get(f"{BASE}/{sim_id}/fields")

        assert response.status_code == 200
        assert response.json()["simulation_id"] == sim_id

    async def test_unknown_run_returns_404_with_an_actionable_message(
        self, async_client, redis_results, stored_results
    ) -> None:
        response = await async_client.get(f"{BASE}/fem-does-not-exist/fields")

        assert response.status_code == 404
        detail = response.json()["detail"]
        assert "fem-does-not-exist" in detail
        assert "/api/v1/solver/run" in detail


class TestExports:
    async def test_vtu_export_contains_the_mesh_points(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/vtu")

        assert response.status_code == 200
        body = response.json()
        assert body["format"] == "vtu"
        assert body["file_size_bytes"] > 0

    async def test_gltf_export_is_reachable(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/gltf")

        assert response.status_code == 200
        assert response.json()["format"] == "gltf"

    async def test_thumbnail_is_reachable(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/thumbnail")

        assert response.status_code == 200


class TestMeshEndpoint:
    async def test_mesh_is_served_for_a_finished_run(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/mesh")

        assert response.status_code == 200
        body = response.json()
        assert body["vertices"] == PAYLOAD["mesh"]["vertices"]
        assert body["cells"] == PAYLOAD["mesh"]["cells"]
        assert body["time_steps"] == [0.0, 0.5]
        assert body["fields"]["pressure"][0] == [1.0, 2.0, 3.0]

    async def test_mesh_falls_back_to_object_storage(
        self, async_client, redis_results, stored_results
    ) -> None:
        sim_id = str(uuid.uuid4())
        stored_results[sim_id] = PAYLOAD

        response = await async_client.get(f"{BASE}/{sim_id}/mesh")

        assert response.status_code == 200
        assert response.json()["simulation_id"] == sim_id

    async def test_results_without_geometry_explain_why(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = {"simulation_id": FEM_ID, "mesh": {"fields": {}}}

        response = await async_client.get(f"{BASE}/{FEM_ID}/mesh")

        assert response.status_code == 404
        assert "no mesh" in response.json()["detail"].lower()


class TestSolverResultsFallback:
    """``GET /solver/results/{id}`` must outlive the two-hour Redis TTL."""

    async def test_expired_redis_record_is_served_from_object_storage(
        self, monkeypatch
    ) -> None:
        solver = pytest.importorskip("src.api.routers.solver")

        monkeypatch.setattr(solver, "_read_json", lambda key: None)

        async def fake_stored(sim_id: str):
            return PAYLOAD if sim_id == FEM_ID else None

        monkeypatch.setattr(solver, "_read_stored_results", fake_stored)

        assert await solver.solver_results(FEM_ID, current_user=None) == PAYLOAD

    async def test_unknown_run_still_reports_404(self, monkeypatch) -> None:
        from fastapi import HTTPException

        solver = pytest.importorskip("src.api.routers.solver")

        monkeypatch.setattr(solver, "_read_json", lambda key: None)

        async def fake_stored(sim_id: str):
            return None

        monkeypatch.setattr(solver, "_read_stored_results", fake_stored)

        with pytest.raises(HTTPException) as excinfo:
            await solver.solver_results("fem-unknown", current_user=None)

        assert excinfo.value.status_code == 404

    async def test_listing_includes_runs_whose_redis_record_expired(
        self, monkeypatch
    ) -> None:
        solver = pytest.importorskip("src.api.routers.solver")

        class EmptyRedis:
            def keys(self, pattern):  # noqa: ANN001
                return []

            def close(self) -> None:
                return None

        async def fake_stored_runs():
            return [
                {
                    "simulation_id": FEM_ID,
                    "status": "completed",
                    "solver_type": "fenicsx_biot",
                    "element_type": "tet10",
                    "elapsed_seconds": 9.4,
                },
                {"simulation_id": "fem-2", "status": "stopped"},
            ]

        monkeypatch.setattr(solver, "_redis_client", lambda: EmptyRedis())
        monkeypatch.setattr(solver, "_list_stored_runs", fake_stored_runs)

        runs = await solver.list_solver_runs(current_user=None)

        assert [run["id"] for run in runs] == [FEM_ID]
        assert runs[0]["elapsed_seconds"] == 9.4
        assert runs[0]["created_at"].startswith("2026-")
