"""Unit tests for material property calculations (solver.material)."""

from __future__ import annotations

import math

import pytest

# Guard against import failures
try:
    from solver.material import PoroelasticMaterial
    _HAS_MATERIAL = True
except (ImportError, SystemExit):
    _HAS_MATERIAL = False

pytestmark = pytest.mark.skipif(
    not _HAS_MATERIAL,
    reason="solver.material not importable",
)


class TestPoroelasticMaterial:
    """Test derived elastic and poroelastic properties."""

    def _make(self, **overrides):
        defaults = dict(
            E=14.4e9, nu=0.20, k=1.9e-13,
            alpha=0.79, phi=0.19, mu_f=1e-3,
        )
        defaults.update(overrides)
        return PoroelasticMaterial(**defaults)

    # -- Lame parameters --

    def test_lame_lambda_positive(self):
        mat = self._make()
        assert mat.lame_lambda > 0

    def test_lame_mu_equals_shear_modulus(self):
        mat = self._make()
        expected_mu = mat.E / (2.0 * (1.0 + mat.nu))
        assert mat.lame_mu == pytest.approx(expected_mu, rel=1e-10)

    def test_lame_lambda_formula(self):
        mat = self._make()
        expected = mat.E * mat.nu / ((1 + mat.nu) * (1 - 2 * mat.nu))
        assert mat.lame_lambda == pytest.approx(expected, rel=1e-10)

    # -- Bulk modulus --

    def test_bulk_modulus_positive(self):
        mat = self._make()
        assert mat.bulk_modulus > 0

    def test_bulk_modulus_formula(self):
        mat = self._make()
        expected = mat.E / (3.0 * (1.0 - 2.0 * mat.nu))
        assert mat.bulk_modulus == pytest.approx(expected, rel=1e-10)

    def test_bulk_modulus_relation_to_lame(self):
        """K = lambda + 2*mu/3."""
        mat = self._make()
        k_from_lame = mat.lame_lambda + 2.0 * mat.lame_mu / 3.0
        assert mat.bulk_modulus == pytest.approx(k_from_lame, rel=1e-10)

    # -- Biot modulus --

    def test_biot_modulus_positive(self):
        mat = self._make()
        assert mat.biot_modulus > 0

    def test_biot_modulus_formula(self):
        mat = self._make()
        expected = 1.0 / (mat.phi / mat.K_f + (mat.alpha - mat.phi) / mat.K_s)
        assert mat.biot_modulus == pytest.approx(expected, rel=1e-10)

    def test_biot_modulus_increases_with_fluid_stiffness(self):
        """Higher K_f => higher M."""
        mat_soft = self._make(K_f=1e9)
        mat_stiff = self._make(K_f=5e9)
        assert mat_stiff.biot_modulus > mat_soft.biot_modulus

    # -- Hydraulic conductivity --

    def test_hydraulic_conductivity_positive(self):
        mat = self._make()
        assert mat.hydraulic_conductivity > 0

    def test_hydraulic_conductivity_formula(self):
        mat = self._make()
        expected = mat.k / mat.mu_f
        assert mat.hydraulic_conductivity == pytest.approx(expected, rel=1e-10)

    def test_hydraulic_conductivity_increases_with_permeability(self):
        mat_low = self._make(k=1e-15)
        mat_high = self._make(k=1e-12)
        assert mat_high.hydraulic_conductivity > mat_low.hydraulic_conductivity

    def test_hydraulic_conductivity_decreases_with_viscosity(self):
        mat_thin = self._make(mu_f=1e-4)
        mat_thick = self._make(mu_f=1e-2)
        assert mat_thin.hydraulic_conductivity > mat_thick.hydraulic_conductivity

    # -- Terzaghi-derived parameters --

    def test_consolidation_coefficient_positive(self):
        """cv = k / (mu_f * S_e) should be positive."""
        mat = self._make(alpha=1.0)
        S_e = mat.alpha ** 2 / mat.bulk_modulus + 1.0 / mat.biot_modulus
        cv = mat.k / (mat.mu_f * S_e)
        assert cv > 0

    def test_oedometric_modulus_positive(self):
        """mv = 1 / (K + 4G/3) should be positive."""
        mat = self._make()
        mv = 1.0 / (mat.bulk_modulus + 4.0 * mat.lame_mu / 3.0)
        assert mv > 0

    # -- Edge cases --

    def test_high_poisson_ratio_large_lambda(self):
        """As nu -> 0.5, lambda should become very large (incompressible)."""
        mat = self._make(nu=0.499)
        assert mat.lame_lambda > 1e12

    def test_near_zero_poisson_ratio(self):
        """When nu ~ 0, lambda ~ 0."""
        mat = self._make(nu=0.001)
        assert mat.lame_lambda < mat.lame_mu

    # -- Summary --

    def test_summary_contains_all_properties(self):
        mat = self._make()
        summary = mat.summary()
        assert "Young's modulus" in summary
        assert "Poisson's ratio" in summary
        assert "Lame lambda" in summary
        assert "Shear modulus" in summary
        assert "Bulk modulus" in summary
        assert "Permeability" in summary
        assert "Biot coefficient" in summary
        assert "Porosity" in summary
        assert "Fluid viscosity" in summary
        assert "Biot modulus" in summary
        assert "Hydraulic cond." in summary
