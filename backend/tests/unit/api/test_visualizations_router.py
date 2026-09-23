"""Tests for the visualization endpoints.

They used to be unreachable: the path parameter was typed as a UUID (so the
``fem-<epoch-ms>`` ids the solver issues got 422) while the only source read
was the Redis key that *only* those ``fem-*`` runs write (so UUID runs got
404). Both id shapes must now resolve, from Redis or from object storage.
"""

from __future__ import annotations

import json
import struct
import uuid
from base64 import b64decode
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

#: A run shaped like the real ones: the t=0 frame is the unloaded state, so a
#: reader that only looks at it reports min = max = 0 for every field.
LOADED_PAYLOAD: dict[str, Any] = {
    "simulation_id": FEM_ID,
    "status": "completed",
    "mesh": {
        "vertices": [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 1.0],
        "cells": [3, 0, 1, 2, 3, 1, 2, 3],
        "edges": [0, 1],
        "element_type": "tet10",
        "time_steps": [0.0, 0.5, 1.0],
        "fields": {
            "pressure": [
                [0.0, 0.0, 0.0, 0.0],
                [2.9e5, 1.4e5, 0.0, 1.0e5],
                [1.1e5, 5.0e4, 0.0, 2.0e4],
            ],
            "displacement": [
                [0.0, 0.0, 0.0, 0.0],
                [-1e-4, -2e-4, 0.0, -3e-4],
                [-2e-4, -4e-4, 0.0, -6e-4],
            ],
        },
    },
}


@pytest.fixture(autouse=True)
def no_thumbnail_cache(monkeypatch):
    """Keep the rendered-image cache out of the way unless a test wants it."""
    monkeypatch.setattr(visualizations, "_cache_get", lambda key: None)
    monkeypatch.setattr(visualizations, "_cache_set", lambda key, value, ttl=0: None)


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
        # The extent spans every stored step, not the t=0 frame alone.
        assert body["fields"][0]["min_value"] == 0.5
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


class TestFieldExtent:
    """``/fields`` used to read the t=0 frame only, reporting min = max = 0."""

    async def test_extent_spans_every_step(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/fields")

        assert response.status_code == 200
        fields = {field["name"]: field for field in response.json()["fields"]}
        assert fields["pressure"]["min_value"] == 0.0
        assert fields["pressure"]["max_value"] == 2.9e5
        assert fields["displacement"]["min_value"] == -6e-4
        assert fields["displacement"]["max_value"] == 0.0

    async def test_extent_can_be_restricted_to_one_step(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/fields?step=2")

        fields = {field["name"]: field for field in response.json()["fields"]}
        assert fields["pressure"]["max_value"] == 1.1e5

    async def test_fields_report_their_unit(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/fields")

        units = {field["name"]: field["unit"] for field in response.json()["fields"]}
        assert units == {"pressure": "Pa", "displacement": "m"}

    async def test_a_step_past_the_end_is_a_422(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/fields?step=9")

        assert response.status_code == 422
        assert "3 time steps" in response.json()["detail"]


class TestThumbnailRendering:
    """``/thumbnail`` used to answer a 1x1 transparent PNG after ~52 s."""

    async def test_renders_the_run_instead_of_a_1x1_placeholder(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/thumbnail")

        assert response.status_code == 200
        body = response.json()
        assert body["width"] > 1 and body["height"] > 1
        assert body["image_url"].startswith("data:image/png;base64,")
        png = b64decode(body["image_url"].split(",", 1)[1])
        assert png[:8] == b"\x89PNG\r\n\x1a\n"
        width, height = struct.unpack(">II", png[16:24])
        assert (width, height) == (body["width"], body["height"])

    async def test_size_is_configurable(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(
            f"{BASE}/{FEM_ID}/thumbnail?width=64&height=64"
        )

        assert response.status_code == 200
        png = b64decode(response.json()["image_url"].split(",", 1)[1])
        assert struct.unpack(">II", png[16:24]) == (64, 64)

    async def test_an_unknown_field_is_a_422(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/thumbnail?field=salinity")

        assert response.status_code == 422
        assert "salinity" in response.json()["detail"]

    async def test_a_cached_image_is_served_without_reading_the_results(
        self, async_client, monkeypatch
    ) -> None:
        """The stored payload reaches several MB; a repeat view must not refetch it."""
        cache: dict[str, str] = {}
        monkeypatch.setattr(
            visualizations, "_cache_get", lambda key: cache.get("image")
        )
        monkeypatch.setattr(
            visualizations,
            "_cache_set",
            lambda key, value, ttl=0: cache.__setitem__("image", value),
        )

        reads = {"count": 0}

        def counting_read(sim_id: str):
            reads["count"] += 1
            return LOADED_PAYLOAD

        monkeypatch.setattr(visualizations, "_read_redis_results", counting_read)

        first = await async_client.get(f"{BASE}/{FEM_ID}/thumbnail")
        second = await async_client.get(f"{BASE}/{FEM_ID}/thumbnail")

        assert first.json()["image_url"] == second.json()["image_url"]
        assert reads["count"] == 1

    async def test_a_run_without_geometry_explains_why(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = {"simulation_id": FEM_ID, "mesh": {"fields": {}}}

        response = await async_client.get(f"{BASE}/{FEM_ID}/thumbnail")

        assert response.status_code == 404
        assert "no mesh" in response.json()["detail"].lower()


class TestGltfExport:
    """``/export/gltf`` used to answer a 57-byte 'poro3d-stub' asset."""

    async def test_carries_the_real_geometry(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/gltf")

        assert response.status_code == 200
        body = response.json()
        document = json.loads(
            b64decode(body["download_url"].split(",", 1)[1]).decode()
        )
        assert document["asset"]["generator"] != "poro3d-stub"
        assert document["accessors"][0]["count"] == 4  # four nodes
        assert document["meshes"][0]["primitives"][0]["attributes"]["COLOR_0"] == 1
        assert body["file_size_bytes"] > 1000

    async def test_the_colour_field_can_be_chosen(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(
            f"{BASE}/{FEM_ID}/export/gltf?fields=displacement"
        )

        document = json.loads(
            b64decode(response.json()["download_url"].split(",", 1)[1]).decode()
        )
        assert document["asset"]["extras"]["field"] == "displacement"

    async def test_an_oversized_run_answers_413_instead_of_a_stub(
        self, async_client, redis_results, stored_results, monkeypatch
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD
        monkeypatch.setattr("src.api.rendering.MAX_GLTF_VERTICES", 1)

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/gltf")

        assert response.status_code == 413
        assert "export/vtu" in response.json()["detail"].lower()

    async def test_a_run_without_geometry_explains_why(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = {"simulation_id": FEM_ID, "mesh": {"fields": {}}}

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/gltf")

        assert response.status_code == 404
        assert "no mesh" in response.json()["detail"].lower()


class TestVtuStepSelection:
    """The VTU export used to write the unloaded t = 0 frame."""

    async def test_defaults_to_the_last_step(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/vtu")

        xml = b64decode(response.json()["download_url"].split(",", 1)[1]).decode()
        assert "110000.0" in xml  # the final pressure frame
        assert "290000.0" not in xml

    async def test_an_explicit_step_is_honoured(
        self, async_client, redis_results, stored_results
    ) -> None:
        redis_results[FEM_ID] = LOADED_PAYLOAD

        response = await async_client.get(f"{BASE}/{FEM_ID}/export/vtu?step=1")

        xml = b64decode(response.json()["download_url"].split(",", 1)[1]).decode()
        assert "290000.0" in xml
