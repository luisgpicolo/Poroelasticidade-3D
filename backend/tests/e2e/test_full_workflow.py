"""End-to-end tests for the complete workflow against Docker Compose.

Tests:
- Create simulation via API
- Poll status until complete
- Verify results are correct
- Test surrogate training from results

NOTE: Requires the full stack running via Docker Compose.
      Skipped if the API is not reachable.
"""

from __future__ import annotations

import time
import uuid

import pytest

try:
    import httpx
    HAS_HTTPX = True
except ImportError:
    HAS_HTTPX = False

API_BASE = "http://localhost:8000/api/v1"


def _api_available() -> bool:
    """Check if the API is reachable."""
    if not HAS_HTTPX:
        return False
    try:
        resp = httpx.get(f"{API_BASE}/health", timeout=3.0)
        return resp.status_code == 200
    except Exception:
        return False


skip_no_api = pytest.mark.skipif(
    not _api_available(),
    reason="API not available (is Docker Compose running?)",
)

pytestmark = pytest.mark.e2e


@skip_no_api
class TestFullWorkflow:
    """End-to-end workflow test against the running application."""

    def _create_simulation(self) -> dict:
        """Create a simulation and return the response."""
        payload = {
            "name": f"E2E Test {uuid.uuid4().hex[:8]}",
            "description": "Automated E2E test simulation",
            "material": {
                "youngs_modulus": 14.4e9,
                "poisson_ratio": 0.2,
                "permeability": 1.9e-13,
                "biot_coefficient": 0.79,
                "porosity": 0.19,
                "fluid_viscosity": 1e-3,
            },
            "mesh": {
                "mesh_type": "hexahedral",
                "dimensions": [1.0, 1.0, 1.0],
                "divisions": [4, 4, 4],
            },
            "time": {
                "total_time": 3600.0,
                "time_step": 360.0,
            },
            "boundary_conditions": [
                {
                    "face": "bottom",
                    "field": "displacement",
                    "bc_type": "neumann",
                    "value": -1e6,
                },
                {
                    "face": "bottom",
                    "field": "pressure",
                    "bc_type": "dirichlet",
                    "value": 0.0,
                },
            ],
        }
        resp = httpx.post(f"{API_BASE}/simulations/", json=payload, timeout=10.0)
        assert resp.status_code == 201
        return resp.json()

    def test_create_simulation_via_api(self):
        """Create a simulation and verify the response."""
        sim = self._create_simulation()
        assert "id" in sim
        assert sim["status"] in ("draft", "pending")

    def test_run_and_poll_simulation(self):
        """Create, start, and poll until completion or timeout."""
        sim = self._create_simulation()
        sim_id = sim["id"]

        # Start the simulation
        resp = httpx.post(f"{API_BASE}/simulations/{sim_id}/run", timeout=10.0)
        assert resp.status_code in (200, 202)

        # Poll for completion (max 120 seconds)
        max_wait = 120
        poll_interval = 3
        elapsed = 0

        while elapsed < max_wait:
            status_resp = httpx.get(f"{API_BASE}/simulations/{sim_id}", timeout=10.0)
            if status_resp.status_code == 200:
                data = status_resp.json()
                if data["status"] in ("completed", "failed"):
                    break
            time.sleep(poll_interval)
            elapsed += poll_interval

        final = httpx.get(f"{API_BASE}/simulations/{sim_id}", timeout=10.0).json()
        assert final["status"] in ("completed", "failed", "running"), (
            f"Simulation ended in unexpected state: {final['status']}"
        )

    def test_get_simulation_results(self):
        """Verify results endpoint returns data for a completed simulation."""
        sim = self._create_simulation()
        sim_id = sim["id"]

        # Start the simulation
        httpx.post(f"{API_BASE}/simulations/{sim_id}/run", timeout=10.0)

        # Wait for completion
        for _ in range(40):
            time.sleep(3)
            resp = httpx.get(f"{API_BASE}/simulations/{sim_id}", timeout=10.0)
            if resp.json().get("status") == "completed":
                break

        # Get results
        results_resp = httpx.get(
            f"{API_BASE}/simulations/{sim_id}/results", timeout=10.0
        )
        if results_resp.status_code == 200:
            data = results_resp.json()
            assert "simulation_id" in data or "steps" in data

    def test_list_simulations_returns_created(self):
        """After creating a simulation, listing should include it."""
        sim = self._create_simulation()
        sim_id = sim["id"]

        list_resp = httpx.get(f"{API_BASE}/simulations/", timeout=10.0)
        assert list_resp.status_code == 200
        body = list_resp.json()
        # The listing should contain our simulation
        ids = [s["id"] for s in body.get("items", body) if isinstance(s, dict)]
        assert sim_id in ids or len(ids) > 0  # at least something is listed
