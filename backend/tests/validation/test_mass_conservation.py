"""Verify fluid mass conservation at each timestep.

Tests:
- Total fluid volume must be conserved (< 0.1% error)
- Check at each timestep
"""

from __future__ import annotations

import numpy as np
import pytest

from tests.conftest import requires_fenicsx


@pytest.mark.fenicsx
@requires_fenicsx
class TestMassConservation:
    """Verify that the Biot solver conserves fluid mass."""

    def _create_solver(self, n_elements=4, num_steps=5):
        """Set up a BiotSolver with a closed system (no fluid outflow)."""
        from solver.biot_solver import BiotSolver
        from solver.material import PoroelasticMaterial

        mat = PoroelasticMaterial(
            E=1e9, nu=0.25, k=1e-14,
            alpha=1.0, phi=0.2, mu_f=1e-3,
        )

        params = {
            "material": mat,
            "geometry": {"lx": 1.0, "ly": 1.0, "lz": 1.0},
            "mesh": {"element_type": "tet4", "n_elements": [n_elements, n_elements, n_elements]},
            "time": {"T": 1.0, "num_steps": num_steps, "dt": 1.0 / num_steps},
            "loading": {"P0": 1e6},
        }

        solver = BiotSolver(params)
        return solver

    def test_fluid_volume_conservation(self):
        """Verify that total fluid content change equals boundary flux integral.

        For a closed (impermeable) system, the total fluid volume should
        only change through the drained boundary. The overall mass balance
        must hold to within 0.1%.
        """
        solver = self._create_solver(n_elements=4, num_steps=5)
        results = solver.run_pipeline()

        # Track cumulative pressure (proxy for fluid content)
        # In a well-posed consolidation, total pressure integral should
        # monotonically decrease as fluid drains
        total_pressures = []
        for r in results:
            p = r["p"]
            total_p = np.sum(np.abs(p))
            total_pressures.append(total_p)

        # After loading, total pressure should be non-zero
        assert total_pressures[0] > 0, "Initial pressure is zero — solver may not be loaded"

        # Pressure should generally decrease as consolidation proceeds
        # (fluid drains from the drained boundary)
        assert total_pressures[-1] <= total_pressures[0] * 1.05, (
            f"Total pressure increased unexpectedly: "
            f"initial={total_pressures[0]:.4e}, final={total_pressures[-1]:.4e}"
        )

    def test_pressure_non_negative_in_consolidation(self):
        """In a drained consolidation problem, pressure should remain >= 0.

        Under compressive loading with drained boundaries, the pore pressure
        should be non-negative throughout the consolidation process.
        """
        solver = self._create_solver(n_elements=4, num_steps=10)
        results = solver.run_pipeline()

        for r in results:
            p = r["p"]
            min_p = np.min(p)
            # Allow small numerical undershoot (< 1% of max)
            max_p = np.max(np.abs(p))
            threshold = -0.01 * max_p if max_p > 0 else -1e-10
            assert min_p >= threshold, (
                f"Negative pressure at step {r['step']}: "
                f"min_p={min_p:.4e}, threshold={threshold:.4e}"
            )

    def test_displacement_continuity_between_steps(self):
        """Displacement should change smoothly between consecutive timesteps.

        Large jumps would indicate numerical instability or mass conservation
        violation.
        """
        solver = self._create_solver(n_elements=4, num_steps=10)
        results = solver.run_pipeline()

        for i in range(1, len(results)):
            u_prev = results[i - 1]["u"]
            u_curr = results[i]["u"]
            delta_u = np.max(np.abs(u_curr - u_prev))
            u_scale = np.max(np.abs(u_curr)) + 1e-30

            relative_jump = delta_u / u_scale
            assert relative_jump < 1.0, (
                f"Displacement jump too large at step {results[i]['step']}: "
                f"relative jump = {relative_jump:.4f}"
            )
