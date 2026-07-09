"""Property-based tests: material parameters always produce valid derived values.

Uses Hypothesis to generate arbitrary valid material parameters and verify
that all derived constants (Lame, bulk modulus, Biot modulus, etc.) are
physically valid.
"""

from __future__ import annotations

import math

import pytest

try:
    from hypothesis import assume, given, settings
    from hypothesis import strategies as st
    HAS_HYPOTHESIS = True
except ImportError:
    HAS_HYPOTHESIS = False

if not HAS_HYPOTHESIS:
    pytest.skip("hypothesis not installed", allow_module_level=True)

pytestmark = pytest.mark.hypothesis

# -- Strategies for valid material parameter ranges --

# Poisson ratio: (0, 0.5) exclusive
nu_strategy = st.floats(min_value=0.01, max_value=0.499, allow_nan=False, allow_infinity=False)
# Young's modulus: positive
E_strategy = st.floats(min_value=1e6, max_value=1e12, allow_nan=False, allow_infinity=False)
# Permeability: positive
k_strategy = st.floats(min_value=1e-20, max_value=1e-8, allow_nan=False, allow_infinity=False)
# Biot coefficient: (0, 1]
alpha_strategy = st.floats(min_value=0.01, max_value=1.0, allow_nan=False, allow_infinity=False)
# Porosity: (0, 1)
phi_strategy = st.floats(min_value=0.01, max_value=0.99, allow_nan=False, allow_infinity=False)
# Fluid viscosity: positive
mu_f_strategy = st.floats(min_value=1e-6, max_value=1e0, allow_nan=False, allow_infinity=False)


class TestMaterialPropertyInvariants:
    """Verify that any valid material parameters produce valid derived values."""

    @given(E=E_strategy, nu=nu_strategy)
    @settings(max_examples=200)
    def test_lame_lambda_is_finite_positive(self, E, nu):
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=1e-14, alpha=0.8, phi=0.2, mu_f=1e-3)
        lam = mat.lame_lambda
        assert math.isfinite(lam), f"lambda not finite for E={E}, nu={nu}"
        assert lam > 0, f"lambda not positive for E={E}, nu={nu}"

    @given(E=E_strategy, nu=nu_strategy)
    @settings(max_examples=200)
    def test_shear_modulus_is_positive(self, E, nu):
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=1e-14, alpha=0.8, phi=0.2, mu_f=1e-3)
        assert mat.lame_mu > 0

    @given(E=E_strategy, nu=nu_strategy)
    @settings(max_examples=200)
    def test_bulk_modulus_is_positive(self, E, nu):
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=1e-14, alpha=0.8, phi=0.2, mu_f=1e-3)
        assert mat.bulk_modulus > 0

    @given(E=E_strategy, nu=nu_strategy)
    @settings(max_examples=100)
    def test_lame_relation_holds(self, E, nu):
        """K = lambda + 2*mu/3 must always hold."""
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=1e-14, alpha=0.8, phi=0.2, mu_f=1e-3)
        K_from_lame = mat.lame_lambda + 2.0 * mat.lame_mu / 3.0
        assert math.isclose(mat.bulk_modulus, K_from_lame, rel_tol=1e-10)

    @given(alpha=alpha_strategy, phi=phi_strategy)
    @settings(max_examples=200)
    def test_biot_modulus_is_positive(self, alpha, phi):
        assume(alpha >= phi)  # Physical requirement: alpha >= phi
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=1e9, nu=0.25, k=1e-14, alpha=alpha, phi=phi, mu_f=1e-3)
        M = mat.biot_modulus
        assert math.isfinite(M), f"M not finite for alpha={alpha}, phi={phi}"
        assert M > 0, f"M not positive for alpha={alpha}, phi={phi}"

    @given(k=k_strategy, mu_f=mu_f_strategy)
    @settings(max_examples=200)
    def test_hydraulic_conductivity_is_positive(self, k, mu_f):
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=1e9, nu=0.25, k=k, alpha=0.8, phi=0.2, mu_f=mu_f)
        kappa = mat.hydraulic_conductivity
        assert kappa > 0
        assert math.isfinite(kappa)

    @given(
        E=E_strategy,
        nu=nu_strategy,
        k=k_strategy,
        alpha=alpha_strategy,
        phi=phi_strategy,
        mu_f=mu_f_strategy,
    )
    @settings(max_examples=100)
    def test_consolidation_coefficient_is_positive(self, E, nu, k, alpha, phi, mu_f):
        assume(alpha >= phi)
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=k, alpha=alpha, phi=phi, mu_f=mu_f)

        S_e = alpha ** 2 / mat.bulk_modulus + 1.0 / mat.biot_modulus
        cv = k / (mu_f * S_e)
        assert cv > 0
        assert math.isfinite(cv)

    @given(E=E_strategy, nu=nu_strategy)
    @settings(max_examples=100)
    def test_shear_modulus_less_than_youngs(self, E, nu):
        """G = E / (2(1+nu)) < E for nu > 0."""
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=1e-14, alpha=0.8, phi=0.2, mu_f=1e-3)
        assert mat.lame_mu < E

    @given(E=E_strategy, nu=nu_strategy)
    @settings(max_examples=50)
    def test_summary_does_not_raise(self, E, nu):
        """summary() should never crash for valid inputs."""
        from solver.material import PoroelasticMaterial
        mat = PoroelasticMaterial(E=E, nu=nu, k=1e-14, alpha=0.8, phi=0.2, mu_f=1e-3)
        s = mat.summary()
        assert isinstance(s, str)
        assert len(s) > 0
