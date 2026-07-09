"""Convergence validation: FEM vs Cryer 3D sphere analytical.

Tests:
- Verify Cryer root finder correctness
- Verify series convergence properties
- FEM comparison tests (when FEniCSx available)

The Cryer problem models 3D consolidation of a sphere under uniform
external load, exhibiting the Mandel-Cryer effect.

Reference: Cryer, C.W. (1963). A comparison of the three-dimensional
consolidation theories of Biot and Terzaghi.
"""

from __future__ import annotations

import math

import pytest

from tests.conftest import requires_fenicsx

# ---------------------------------------------------------------------------
# Cryer transcendental equation root finder
# ---------------------------------------------------------------------------

def _cryer_roots(
    nu: float,
    nu_u: float,
    n_roots: int = 50,
) -> list[float]:
    """Find positive roots of the Cryer transcendental equation.

    tan(zeta) = zeta / (1 - zeta^2 / eta)

    where eta = 2*(1-2*nu)*(1+nu_u) / (3*(1-nu)*(nu_u-nu))

    tan is continuous on each interval ((n-0.5)*pi, (n+0.5)*pi).
    We skip any root that coincides with the RHS singularity at
    zeta = sqrt(eta).
    """
    if abs(nu_u - nu) < 1e-15:
        return []

    eta = 2.0 * (1.0 - 2.0 * nu) * (1.0 + nu_u) / (
        3.0 * (1.0 - nu) * (nu_u - nu)
    )

    sqrt_eta = math.sqrt(abs(eta)) if eta > 0 else 0.0

    def f(z: float) -> float:
        denom = 1.0 - z * z / eta
        if abs(denom) < 1e-12:
            return 1e15
        return math.tan(z) - z / denom

    roots: list[float] = []
    for n in range(1, n_roots + 30):
        lo = (n - 0.5) * math.pi + 1e-8
        hi = (n + 0.5) * math.pi - 1e-8

        try:
            f_lo = f(lo)
            f_hi = f(hi)
        except (ValueError, ZeroDivisionError, OverflowError):
            continue

        if f_lo * f_hi >= 0:
            continue

        for _ in range(100):
            mid = (lo + hi) / 2.0
            try:
                f_mid = f(mid)
            except (ValueError, ZeroDivisionError, OverflowError):
                hi = mid
                continue
            if abs(f_mid) < 1e-14:
                break
            if f_lo * f_mid < 0:
                hi = mid
            else:
                lo = mid
                f_lo = f_mid
        root = (lo + hi) / 2.0

        # Skip roots that coincide with the RHS singularity at sqrt(eta)
        if abs(root - sqrt_eta) < 0.1:
            continue

        roots.append(root)
        if len(roots) >= n_roots:
            break

    return roots


def cryer_pressure_series(
    t: float,
    a: float,
    cv: float,
    nu: float,
    nu_u: float,
    n_terms: int = 50,
) -> float:
    """Cryer center pressure series (unnormalized).

    Returns the sum:
    S(t) = sum_n exp(-zeta_n^2 * cv * t / a^2)

    where zeta_n are roots of the Cryer transcendental equation.
    The actual pressure involves multiplying by appropriate coefficients
    that depend on the loading configuration.

    This simple exponential decay series is used to verify that the
    root finder works correctly and produces decaying solutions.
    """
    roots = _cryer_roots(nu, nu_u, n_terms)
    if not roots:
        return 0.0

    Tv = cv * t / (a ** 2) if a > 0 else 0.0

    s = 0.0
    for zeta_n in roots:
        s += math.exp(-(zeta_n ** 2) * Tv)

    return s


# ---------------------------------------------------------------------------
# Analytical-only tests (no FEniCSx required)
# ---------------------------------------------------------------------------


class TestCryerAnalytical:
    """Validate Cryer analytical solution components (no FEM)."""

    a = 1.0
    nu = 0.2
    nu_u = 0.44
    cv = 1.0  # use cv=1 so Tv = t for manageable time scale

    def test_cryer_roots_are_positive_and_ordered(self):
        """Verify that roots are positive and monotonically increasing."""
        roots = _cryer_roots(self.nu, self.nu_u, 10)
        assert len(roots) >= 5, f"Should find at least 5 roots, found {len(roots)}"
        for i, r in enumerate(roots):
            assert r > 0, f"Root {i} is not positive: {r}"
        for i in range(1, len(roots)):
            assert roots[i] > roots[i - 1]

    def test_cryer_roots_satisfy_equation(self):
        """Verify that found roots satisfy the transcendental equation."""
        eta = 2.0 * (1.0 - 2.0 * self.nu) * (1.0 + self.nu_u) / (
            3.0 * (1.0 - self.nu) * (self.nu_u - self.nu)
        )
        roots = _cryer_roots(self.nu, self.nu_u, 10)
        for r in roots[:5]:
            lhs = math.tan(r)
            denom = 1.0 - r * r / eta
            if abs(denom) > 1e-10:
                rhs = r / denom
                assert lhs == pytest.approx(rhs, rel=1e-6), (
                    f"Root {r:.6f}: tan={lhs:.6f}, rhs={rhs:.6f}"
                )

    def test_cryer_roots_spacing(self):
        """Consecutive roots should be approximately pi apart."""
        roots = _cryer_roots(self.nu, self.nu_u, 10)
        for i in range(1, len(roots)):
            spacing = roots[i] - roots[i - 1]
            assert abs(spacing - math.pi) < 1.5, (
                f"Root spacing {spacing:.4f} deviates too much from pi"
            )

    def test_cryer_series_decays_at_late_time(self):
        """The exponential series should decay toward zero at late time.

        With cv=1 and a=1, Tv=t. The smallest root zeta_1 has
        zeta_1^2 > 25, so at t=1, exp(-25) ~ 1e-11.
        """
        s_early = cryer_pressure_series(
            0.001, self.a, self.cv, self.nu, self.nu_u, n_terms=30,
        )
        s_late = cryer_pressure_series(
            1.0, self.a, self.cv, self.nu, self.nu_u, n_terms=30,
        )

        assert s_early > 0, "Early series should be positive"
        assert s_late < s_early, (
            f"Series did not decay: s_early={s_early:.4e}, s_late={s_late:.4e}"
        )

    def test_cryer_series_convergence_with_terms(self):
        """The series should converge as more terms are added."""
        t = 0.001  # use small time so terms are not all ~0

        s_10 = cryer_pressure_series(
            t, self.a, self.cv, self.nu, self.nu_u, n_terms=10,
        )
        s_30 = cryer_pressure_series(
            t, self.a, self.cv, self.nu, self.nu_u, n_terms=30,
        )
        s_60 = cryer_pressure_series(
            t, self.a, self.cv, self.nu, self.nu_u, n_terms=60,
        )

        # More terms should produce larger values (all positive terms)
        assert s_30 >= s_10
        assert s_60 >= s_30

        # But the difference should decrease (convergence)
        diff_10_30 = abs(s_30 - s_10)
        diff_30_60 = abs(s_60 - s_30)
        assert diff_30_60 <= diff_10_30 + 1e-15, (
            f"Series not converging: "
            f"|s30-s10|={diff_10_30:.4e}, |s60-s30|={diff_30_60:.4e}"
        )

    def test_cryer_roots_for_different_parameters(self):
        """Root finder should work for various Poisson ratio combinations."""
        test_cases = [
            (0.1, 0.3),
            (0.2, 0.44),
            (0.3, 0.49),
            (0.15, 0.35),
        ]
        for nu, nu_u in test_cases:
            roots = _cryer_roots(nu, nu_u, 5)
            assert len(roots) >= 3, (
                f"Failed to find roots for nu={nu}, nu_u={nu_u}: found {len(roots)}"
            )
            eta = 2.0 * (1.0 - 2.0 * nu) * (1.0 + nu_u) / (
                3.0 * (1.0 - nu) * (nu_u - nu)
            )
            for r in roots[:3]:
                denom = 1.0 - r * r / eta
                if abs(denom) > 1e-10:
                    assert math.tan(r) == pytest.approx(r / denom, rel=1e-6)


# ---------------------------------------------------------------------------
# FEM comparison tests (require FEniCSx)
# ---------------------------------------------------------------------------


@pytest.mark.fenicsx
@requires_fenicsx
class TestCryerConvergence:
    """Compare FEM vs Cryer 3D spherical analytical solution."""

    pass  # FEM tests to be added when solver supports spherical geometry
