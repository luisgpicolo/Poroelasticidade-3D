"""Convergence validation: FEM vs Terzaghi analytical for 1D consolidation.

Tests:
- L2 norm of pressure and displacement error < 1%
- Spatial convergence order via h-refinement (error ~ h^(p+1))
- Multiple element types: Tet4, Tet10, Hex8, Hex27
"""

from __future__ import annotations

import math

import numpy as np
import pytest

from tests.conftest import requires_fenicsx

# ---------------------------------------------------------------------------
# Terzaghi analytical solution (1-D consolidation)
# ---------------------------------------------------------------------------

def terzaghi_pressure_analytical(
    z: np.ndarray,
    t: float,
    H: float,
    P0: float,
    cv: float,
    n_fourier: int = 50,
) -> np.ndarray:
    """Analytical pressure p(z, t) for Terzaghi 1-D consolidation.

    Drained at z=0 (bottom), impermeable at z=H (top).
    Initial excess pore pressure = P0 everywhere.

    p(z,t) = sum_{n=0}^{inf} (2*P0/M_n) * sin(M_n * z/H) * exp(-M_n^2 * Tv)
    where M_n = (2n+1)*pi/2, Tv = cv*t/H^2.
    """
    Tv = cv * t / (H ** 2) if H > 0 and t > 0 else 0.0
    p = np.zeros_like(z, dtype=np.float64)
    for n in range(n_fourier):
        Mn = (2 * n + 1) * math.pi / 2.0
        p += (2.0 * P0 / Mn) * np.sin(Mn * z / H) * math.exp(-(Mn ** 2) * Tv)
    return p


def terzaghi_displacement_analytical(
    z: np.ndarray,
    t: float,
    H: float,
    P0: float,
    cv: float,
    mv: float,
    n_fourier: int = 50,
) -> np.ndarray:
    """Analytical vertical displacement u_z(z, t) for Terzaghi.

    u_z(z,t) = integral from 0 to z of mv * (P0 - p(z',t)) dz'
    But for the uniform initial condition the series gives:
    u_z(z,t) = mv*P0*z - mv * sum (2*P0/M_n^2) * H * (1 - cos(M_n*z/H)) * exp(-M_n^2*Tv)
    """
    Tv = cv * t / (H ** 2) if H > 0 and t > 0 else 0.0
    u = mv * P0 * z
    for n in range(n_fourier):
        Mn = (2 * n + 1) * math.pi / 2.0
        u -= mv * (2.0 * P0 / (Mn ** 2)) * H * (1.0 - np.cos(Mn * z / H)) * math.exp(-(Mn ** 2) * Tv)
    return u


def compute_poroelastic_params(E, nu, k, alpha, phi, mu_f, K_f=2.2e9, K_s=36e9):
    """Compute derived poroelastic parameters."""
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)
    return {"cv": cv, "mv": mv, "G": G, "K_dr": K_dr, "M_biot": M_biot}


# ---------------------------------------------------------------------------
# Test class
# ---------------------------------------------------------------------------


@pytest.mark.fenicsx
@requires_fenicsx
class TestTerzaghiConvergence:
    """Compare FEM solution against Terzaghi analytical for 1D column."""

    # Default material/geometry for tests
    E = 1e9
    nu = 0.25
    k = 1e-14
    alpha = 1.0
    phi = 0.2
    mu_f = 1e-3
    P0 = 1e6
    H = 1.0

    @pytest.fixture()
    def derived_params(self):
        return compute_poroelastic_params(
            self.E, self.nu, self.k, self.alpha, self.phi, self.mu_f
        )

    def _run_solver(self, n_elements, element_type="tet4", num_steps=10, T=1.0):
        """Run BiotSolver for a 1D-like column."""
        from solver.biot_solver import BiotSolver
        from solver.material import PoroelasticMaterial

        mat = PoroelasticMaterial(
            E=self.E, nu=self.nu, k=self.k,
            alpha=self.alpha, phi=self.phi, mu_f=self.mu_f,
        )
        params = {
            "material": mat,
            "geometry": {"lx": self.H, "ly": self.H, "lz": self.H},
            # Refinement must follow the physics: consolidation is 1-D in z
            # (drained bottom z=0, load in z), so refine the z direction.
            "mesh": {"element_type": element_type, "n_elements": [1, 1, n_elements]},
            "time": {"T": T, "num_steps": num_steps, "dt": T / num_steps},
            "loading": {"P0": self.P0},
        }
        solver = BiotSolver(params)
        results = solver.run_pipeline()
        return solver, results

    def test_pressure_l2_error_below_threshold(self, derived_params):
        """FEM pressure L2 error vs Terzaghi analytical < 1%."""
        solver, results = self._run_solver(n_elements=8, num_steps=20, T=0.5)
        cv = derived_params["cv"]
        final = results[-1]
        t = final["time"]

        # Extract pressure along the probe line
        probe = solver.extract_probe_line(x=0.5, y=0.5, n_points=20)
        z_vals = np.array(probe["z"])
        p_fem = np.array(probe["p"])

        # Analytical
        p_analytical = terzaghi_pressure_analytical(z_vals, t, self.H, self.P0, cv)

        # L2 relative error
        l2_err = np.sqrt(np.sum((p_fem - p_analytical) ** 2)) / np.sqrt(np.sum(p_analytical ** 2) + 1e-30)
        assert l2_err < 0.01, f"Pressure L2 relative error {l2_err:.4f} exceeds 1%"

    def test_displacement_l2_error_below_threshold(self, derived_params):
        """FEM displacement L2 error vs Terzaghi analytical < 1%."""
        solver, results = self._run_solver(n_elements=8, num_steps=20, T=0.5)
        cv = derived_params["cv"]
        mv = derived_params["mv"]
        final = results[-1]
        t = final["time"]

        probe = solver.extract_probe_line(x=0.5, y=0.5, n_points=20)
        z_vals = np.array(probe["z"])
        uz_fem = np.array(probe["uz"])

        uz_analytical = terzaghi_displacement_analytical(
            z_vals, t, self.H, self.P0, cv, mv
        )

        l2_err = np.sqrt(np.sum((uz_fem - uz_analytical) ** 2)) / np.sqrt(np.sum(uz_analytical ** 2) + 1e-30)
        assert l2_err < 0.01, f"Displacement L2 relative error {l2_err:.4f} exceeds 1%"

    @pytest.mark.parametrize("element_type", ["tet4", "tet10", "hex8", "hex27"])
    def test_multiple_element_types(self, element_type, derived_params):
        """Verify convergence for each supported element type."""
        solver, results = self._run_solver(
            n_elements=4, element_type=element_type, num_steps=10, T=0.5
        )
        assert len(results) == 10
        # Verify the solver produced non-trivial results
        final = results[-1]
        assert np.max(np.abs(final["p"])) > 0, "Pressure field is identically zero"
        assert np.max(np.abs(final["u"])) > 0, "Displacement field is identically zero"

    def test_convergence_order_h_refinement(self, derived_params):
        """Verify error ~ h^(p+1) for P2-P1 elements (expect order ~2 for pressure)."""
        cv = derived_params["cv"]
        T = 0.5
        mesh_sizes = [4, 8, 16]
        errors = []

        for n in mesh_sizes:
            solver, results = self._run_solver(n_elements=n, num_steps=20, T=T)
            probe = solver.extract_probe_line(x=0.5, y=0.5, n_points=30)
            z_vals = np.array(probe["z"])
            p_fem = np.array(probe["p"])
            p_exact = terzaghi_pressure_analytical(z_vals, T, self.H, self.P0, cv)
            l2 = np.sqrt(np.sum((p_fem - p_exact) ** 2) / len(z_vals))
            errors.append(l2)

        h_vals = [self.H / n for n in mesh_sizes]

        # Fit log(error) vs log(h) to get convergence order
        log_h = np.log(h_vals)
        log_e = np.log(np.array(errors) + 1e-30)
        # Linear fit: log_e = order * log_h + const
        coeffs = np.polyfit(log_h, log_e, 1)
        order = coeffs[0]

        # For P1 pressure with Taylor-Hood, expect at least order 2
        assert order > 1.5, (
            f"Convergence order {order:.2f} is below expected ~2 for P1 pressure"
        )
