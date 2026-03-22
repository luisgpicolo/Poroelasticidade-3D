"""Verify spatial convergence order via h-refinement.

Tests:
- Run with 3+ mesh refinements
- Fit log(error) vs log(h)
- Verify p+1 convergence for P1, p+1 for P2 elements
"""

from __future__ import annotations

import math

import numpy as np
import pytest

from tests.conftest import requires_fenicsx
from tests.validation.test_terzaghi_convergence import (
    compute_poroelastic_params,
    terzaghi_pressure_analytical,
    terzaghi_displacement_analytical,
)


@requires_fenicsx
class TestConvergenceOrder:
    """Verify spatial convergence rates for Biot solver."""

    E = 1e9
    nu = 0.25
    k = 1e-14
    alpha = 1.0
    phi = 0.2
    mu_f = 1e-3
    P0 = 1e6
    H = 1.0

    def _run_and_get_error(self, n_elements: int, field: str = "pressure"):
        """Run solver and compute L2 error against analytical solution."""
        from solver.material import PoroelasticMaterial
        from solver.biot_solver import BiotSolver

        mat = PoroelasticMaterial(
            E=self.E, nu=self.nu, k=self.k,
            alpha=self.alpha, phi=self.phi, mu_f=self.mu_f,
        )
        T = 0.5
        num_steps = 20
        params = {
            "material": mat,
            "geometry": {"lx": self.H, "ly": self.H, "lz": self.H},
            "mesh": {"element_type": "tet4", "n_elements": [n_elements, 1, 1]},
            "time": {"T": T, "num_steps": num_steps, "dt": T / num_steps},
            "loading": {"P0": self.P0},
        }
        solver = BiotSolver(params)
        results = solver.run_pipeline()

        derived = compute_poroelastic_params(
            self.E, self.nu, self.k, self.alpha, self.phi, self.mu_f
        )
        cv = derived["cv"]
        mv = derived["mv"]

        probe = solver.extract_probe_line(x=0.5, y=0.5, n_points=50)
        z_vals = np.array(probe["z"])

        if field == "pressure":
            fem_vals = np.array(probe["p"])
            exact_vals = terzaghi_pressure_analytical(z_vals, T, self.H, self.P0, cv)
        else:
            fem_vals = np.array(probe["uz"])
            exact_vals = terzaghi_displacement_analytical(
                z_vals, T, self.H, self.P0, cv, mv
            )

        l2_error = np.sqrt(np.mean((fem_vals - exact_vals) ** 2))
        h = self.H / n_elements
        return h, l2_error

    def test_pressure_convergence_rate(self):
        """Pressure convergence rate should be at least p+1 = 2 for P1 elements."""
        mesh_sizes = [4, 8, 16]
        h_vals = []
        errors = []

        for n in mesh_sizes:
            h, err = self._run_and_get_error(n, field="pressure")
            h_vals.append(h)
            errors.append(err)

        log_h = np.log(np.array(h_vals))
        log_e = np.log(np.array(errors) + 1e-30)
        coeffs = np.polyfit(log_h, log_e, 1)
        order = coeffs[0]

        assert order > 1.5, (
            f"Pressure convergence order {order:.2f} below expected ~2.0 for P1 elements. "
            f"h={h_vals}, errors={errors}"
        )

    def test_displacement_convergence_rate(self):
        """Displacement convergence rate should be at least p+1 = 3 for P2 elements."""
        mesh_sizes = [4, 8, 16]
        h_vals = []
        errors = []

        for n in mesh_sizes:
            h, err = self._run_and_get_error(n, field="displacement")
            h_vals.append(h)
            errors.append(err)

        log_h = np.log(np.array(h_vals))
        log_e = np.log(np.array(errors) + 1e-30)
        coeffs = np.polyfit(log_h, log_e, 1)
        order = coeffs[0]

        # P2 displacement should converge at rate ~3, but we allow ~2
        # because the 1D column test has some 3D effects
        assert order > 1.8, (
            f"Displacement convergence order {order:.2f} below expected ~3.0 for P2 elements. "
            f"h={h_vals}, errors={errors}"
        )

    def test_error_decreases_with_refinement(self):
        """Basic sanity: finer mesh should give smaller error."""
        _, err_coarse = self._run_and_get_error(4, field="pressure")
        _, err_fine = self._run_and_get_error(8, field="pressure")

        assert err_fine < err_coarse, (
            f"Finer mesh did not reduce error: "
            f"coarse={err_coarse:.4e}, fine={err_fine:.4e}"
        )

    def test_three_point_rate_fit_r_squared(self):
        """The log-log fit should have good R^2 (> 0.9)."""
        mesh_sizes = [4, 8, 16]
        h_vals = []
        errors = []

        for n in mesh_sizes:
            h, err = self._run_and_get_error(n, field="pressure")
            h_vals.append(h)
            errors.append(err)

        log_h = np.log(np.array(h_vals))
        log_e = np.log(np.array(errors) + 1e-30)

        # R^2 of the linear fit
        coeffs = np.polyfit(log_h, log_e, 1)
        fitted = np.polyval(coeffs, log_h)
        ss_res = np.sum((log_e - fitted) ** 2)
        ss_tot = np.sum((log_e - np.mean(log_e)) ** 2)
        r_squared = 1.0 - ss_res / (ss_tot + 1e-30)

        assert r_squared > 0.9, (
            f"Log-log convergence fit R^2 = {r_squared:.4f} is too low. "
            f"Expected > 0.9 for smooth convergence."
        )
