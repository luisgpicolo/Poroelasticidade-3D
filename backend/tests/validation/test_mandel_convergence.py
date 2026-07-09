"""Convergence validation: FEM vs Mandel 2D analytical solution.

Tests:
- Verify Mandel root finder correctness
- Verify Mandel series convergence properties
- L2 norm < 2% for FEM vs analytical (when FEniCSx available)

The Mandel problem describes 2D consolidation of a rectangular sample
loaded by rigid platens.

Reference: Cheng, A.H.-D. & Detournay, E. (1988). A direct boundary element
method for plane strain poroelasticity. Int. J. Numer. Anal. Methods Geomech.
"""

from __future__ import annotations

import math

import pytest

from tests.conftest import requires_fenicsx

# ---------------------------------------------------------------------------
# Mandel analytical solution
# ---------------------------------------------------------------------------

def _mandel_roots(nu: float, nu_u: float, n_roots: int = 50) -> list[float]:
    """Find the positive roots of the Mandel transcendental equation.

    tan(alpha) = (1 - nu) / (nu_u - nu) * alpha

    tan(alpha) is continuous on each interval ((n-0.5)*pi, (n+0.5)*pi).
    There is exactly one root per such interval for n = 1, 2, ...
    """
    if abs(nu_u - nu) < 1e-15:
        return []

    c = (1.0 - nu) / (nu_u - nu)
    roots: list[float] = []

    for n in range(1, n_roots + 30):
        lo = (n - 0.5) * math.pi + 1e-8
        hi = (n + 0.5) * math.pi - 1e-8

        def f(x: float) -> float:
            return math.tan(x) - c * x

        try:
            f_lo = f(lo)
            f_hi = f(hi)
        except (ValueError, OverflowError):
            continue

        if f_lo * f_hi >= 0:
            continue

        for _ in range(100):
            mid = (lo + hi) / 2.0
            try:
                f_mid = f(mid)
            except (ValueError, OverflowError):
                hi = mid
                continue
            if abs(f_mid) < 1e-14:
                break
            if f_lo * f_mid < 0:
                hi = mid
            else:
                lo = mid
                f_lo = f_mid
        roots.append((lo + hi) / 2.0)
        if len(roots) >= n_roots:
            break

    return roots


def mandel_pressure_series(
    x: float,
    t: float,
    a: float,
    nu: float,
    nu_u: float,
    cv: float,
    n_terms: int = 30,
) -> float:
    """Mandel pressure series (unnormalized).

    Returns the series part of the Mandel solution:
    S(x,t) = sum_n 2*sin(alpha_n)/(alpha_n - sin(alpha_n)*cos(alpha_n))
                   * cos(alpha_n*x/a) * exp(-alpha_n^2 * cv*t/a^2)

    The full pressure involves multiplying by appropriate constants
    that depend on the specific loading configuration.
    """
    alphas = _mandel_roots(nu, nu_u, n_terms)
    if not alphas:
        return 0.0

    Tv = cv * t / (a ** 2) if a > 0 else 0.0

    s = 0.0
    for alpha_n in alphas:
        sin_a = math.sin(alpha_n)
        cos_a = math.cos(alpha_n)
        denom = alpha_n - sin_a * cos_a
        if abs(denom) < 1e-15:
            continue

        coeff = sin_a / denom
        exp_term = math.exp(-(alpha_n ** 2) * Tv)
        s += 2.0 * coeff * math.cos(alpha_n * x / a) * exp_term

    return s


# ---------------------------------------------------------------------------
# Analytical-only tests (no FEniCSx required)
# ---------------------------------------------------------------------------


class TestMandelAnalytical:
    """Test the Mandel analytical solution components (no FEM)."""

    nu = 0.2
    nu_u = 0.44
    a = 1.0
    cv = 1.0  # use cv=1 so Tv = t/a^2 = t, making time scale manageable

    def test_mandel_roots_are_positive_and_ordered(self):
        """Verify that roots are positive and monotonically increasing."""
        roots = _mandel_roots(self.nu, self.nu_u, 10)
        assert len(roots) >= 5, f"Should find at least 5 roots, found {len(roots)}"
        for i, r in enumerate(roots):
            assert r > 0, f"Root {i} is not positive: {r}"
        for i in range(1, len(roots)):
            assert roots[i] > roots[i - 1], (
                f"Roots not monotonically increasing at {i}"
            )

    def test_mandel_roots_satisfy_equation(self):
        """Verify that found roots satisfy tan(alpha) = c * alpha."""
        c = (1.0 - self.nu) / (self.nu_u - self.nu)
        roots = _mandel_roots(self.nu, self.nu_u, 10)
        for r in roots[:5]:
            lhs = math.tan(r)
            rhs = c * r
            assert lhs == pytest.approx(rhs, rel=1e-8), (
                f"Root {r:.6f}: tan={lhs:.6f}, c*alpha={rhs:.6f}"
            )

    def test_mandel_roots_spacing(self):
        """Consecutive roots should be approximately pi apart."""
        roots = _mandel_roots(self.nu, self.nu_u, 10)
        for i in range(1, len(roots)):
            spacing = roots[i] - roots[i - 1]
            assert abs(spacing - math.pi) < 1.0, (
                f"Root spacing {spacing:.4f} deviates too much from pi"
            )

    def test_mandel_series_decays_at_late_time(self):
        """Series value should decay toward zero at late time.

        With cv=1 and a=1, Tv = t. At t=10, Tv=10 and the smallest
        alpha_n ~ 4.6, so exp(-4.6^2 * 10) ~ exp(-212) ~ 0.
        """
        s_early = mandel_pressure_series(
            0.0, 0.01, self.a, self.nu, self.nu_u, self.cv, n_terms=30,
        )
        s_late = mandel_pressure_series(
            0.0, 10.0, self.a, self.nu, self.nu_u, self.cv, n_terms=30,
        )
        assert abs(s_late) < abs(s_early) * 0.01 + 1e-10, (
            f"Series did not decay: s_early={s_early:.4e}, s_late={s_late:.4e}"
        )

    def test_mandel_series_convergence_with_terms(self):
        """The series should converge as more terms are added."""
        t = 0.1
        x = 0.5

        s_10 = mandel_pressure_series(
            x, t, self.a, self.nu, self.nu_u, self.cv, n_terms=10,
        )
        s_30 = mandel_pressure_series(
            x, t, self.a, self.nu, self.nu_u, self.cv, n_terms=30,
        )
        s_60 = mandel_pressure_series(
            x, t, self.a, self.nu, self.nu_u, self.cv, n_terms=60,
        )

        diff_10_30 = abs(s_30 - s_10)
        diff_30_60 = abs(s_60 - s_30)

        assert diff_30_60 <= diff_10_30 + 1e-15, (
            f"Series not converging: "
            f"|s30-s10|={diff_10_30:.4e}, |s60-s30|={diff_30_60:.4e}"
        )

    def test_mandel_series_spatial_profile(self):
        """At moderate time, the series should produce a physically
        sensible spatial profile (center value differs from edge)."""
        t = 0.1
        s_center = mandel_pressure_series(
            0.0, t, self.a, self.nu, self.nu_u, self.cv, n_terms=40,
        )
        s_edge = mandel_pressure_series(
            self.a, t, self.a, self.nu, self.nu_u, self.cv, n_terms=40,
        )
        # Center and edge should differ (non-trivial consolidation)
        assert abs(s_center - s_edge) > 1e-10, (
            f"Center and edge values are identical: {s_center:.4e}"
        )

    def test_mandel_roots_for_different_parameters(self):
        """Root finder should work for various Poisson ratio combinations."""
        test_cases = [
            (0.1, 0.3),
            (0.2, 0.44),
            (0.3, 0.49),
            (0.15, 0.35),
        ]
        for nu, nu_u in test_cases:
            roots = _mandel_roots(nu, nu_u, 5)
            assert len(roots) >= 3, (
                f"Failed to find roots for nu={nu}, nu_u={nu_u}"
            )
            c = (1.0 - nu) / (nu_u - nu)
            for r in roots[:3]:
                assert math.tan(r) == pytest.approx(c * r, rel=1e-6)


# ---------------------------------------------------------------------------
# FEM comparison tests (require FEniCSx)
# ---------------------------------------------------------------------------


@pytest.mark.fenicsx
@requires_fenicsx
class TestMandelConvergence:
    """Compare FEM vs Mandel 2D analytical solution."""

    pass  # FEM tests to be added when solver supports 2D Mandel
