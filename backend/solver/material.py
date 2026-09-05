"""
Material property definitions for poroelastic simulations.

Provides the PoroelasticMaterial dataclass with derived elastic constants
and poroelastic parameters (Biot modulus, hydraulic conductivity, etc.).
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class PoroelasticMaterial:
    """Poroelastic material properties.

    Parameters
    ----------
    E : float
        Young's modulus (Pa).
    nu : float
        Poisson's ratio (dimensionless, 0 < nu < 0.5).
    k : float
        Intrinsic permeability (m^2).
    alpha : float
        Biot coefficient (dimensionless, 0 < alpha <= 1).
    phi : float
        Porosity (dimensionless, 0 < phi < 1).
    mu_f : float
        Dynamic viscosity of the pore fluid (Pa*s).
    rho_s : float
        Solid grain density (kg/m^3).
    rho_f : float
        Pore-fluid density (kg/m^3).
    K_f : float
        Bulk modulus of the pore fluid (Pa).
    K_s : float
        Bulk modulus of the solid grains (Pa).
    """

    E: float
    nu: float
    k: float
    alpha: float
    phi: float
    mu_f: float
    rho_s: float = 2650.0
    rho_f: float = 1000.0
    K_f: float = 2.2e9
    K_s: float = 36.0e9
    M_override: float | None = None

    # -------------------------------------------------------------------
    # Derived elastic constants
    # -------------------------------------------------------------------

    @property
    def lame_lambda(self) -> float:
        """First Lame parameter lambda (Pa)."""
        return self.E * self.nu / ((1.0 + self.nu) * (1.0 - 2.0 * self.nu))

    @property
    def lame_mu(self) -> float:
        """Second Lame parameter / shear modulus mu (Pa)."""
        return self.E / (2.0 * (1.0 + self.nu))

    @property
    def bulk_modulus(self) -> float:
        """Drained bulk modulus K (Pa)."""
        return self.E / (3.0 * (1.0 - 2.0 * self.nu))

    # -------------------------------------------------------------------
    # Poroelastic constants
    # -------------------------------------------------------------------

    @property
    def biot_modulus(self) -> float:
        """Biot modulus M (Pa).

        M = 1 / (phi / K_f + (alpha - phi) / K_s)
        """
        if self.M_override is not None:
            if self.M_override <= 0:
                raise ValueError("Biot modulus must be positive")
            return self.M_override
        return 1.0 / (self.phi / self.K_f + (self.alpha - self.phi) / self.K_s)

    @property
    def hydraulic_conductivity(self) -> float:
        """Hydraulic conductivity k / mu_f (m^2 / (Pa*s) = m*s/kg)."""
        return self.k / self.mu_f

    # -------------------------------------------------------------------
    # Convenience
    # -------------------------------------------------------------------

    def summary(self) -> str:
        """Return a human-readable summary of all properties."""
        lines = [
            "Poroelastic Material Properties",
            "================================",
            f"  Young's modulus   E     = {self.E:.4e} Pa",
            f"  Poisson's ratio   nu    = {self.nu}",
            f"  Lame lambda             = {self.lame_lambda:.4e} Pa",
            f"  Shear modulus     mu    = {self.lame_mu:.4e} Pa",
            f"  Bulk modulus      K     = {self.bulk_modulus:.4e} Pa",
            f"  Permeability      k     = {self.k:.4e} m^2",
            f"  Biot coefficient  alpha = {self.alpha}",
            f"  Porosity          phi   = {self.phi}",
            f"  Fluid viscosity   mu_f  = {self.mu_f:.4e} Pa*s",
            f"  Biot modulus      M     = {self.biot_modulus:.4e} Pa",
            f"  Hydraulic cond.   k/mu  = {self.hydraulic_conductivity:.4e} m*s/kg",
        ]
        return "\n".join(lines)
