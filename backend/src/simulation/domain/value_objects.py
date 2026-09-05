"""Value objects for the Simulation bounded context.

Immutable domain primitives representing physical quantities used
in 3D poroelastic analysis — stress tensors, coupled poroelastic
parameters, and time-stepping metadata.
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class StressTensor(BaseModel, frozen=True):
    """Symmetric 3D stress tensor in Voigt notation.

    Components follow the convention:
        [sigma_xx, sigma_yy, sigma_zz, sigma_xy, sigma_xz, sigma_yz]

    All values in Pa.

    Attributes:
        xx: Normal stress in the X direction.
        yy: Normal stress in the Y direction.
        zz: Normal stress in the Z direction.
        xy: Shear stress in the XY plane.
        xz: Shear stress in the XZ plane.
        yz: Shear stress in the YZ plane.
    """

    xx: float = 0.0
    yy: float = 0.0
    zz: float = 0.0
    xy: float = 0.0
    xz: float = 0.0
    yz: float = 0.0

    def to_voigt(self) -> list[float]:
        """Return the six independent components in Voigt order."""
        return [self.xx, self.yy, self.zz, self.xy, self.xz, self.yz]

    @property
    def mean_stress(self) -> float:
        """Compute the mean (hydrostatic) stress sigma_m = (xx + yy + zz) / 3."""
        return (self.xx + self.yy + self.zz) / 3.0

    @property
    def von_mises(self) -> float:
        """Compute the von Mises equivalent stress."""
        s1 = (self.xx - self.yy) ** 2
        s2 = (self.yy - self.zz) ** 2
        s3 = (self.zz - self.xx) ** 2
        s4 = 6.0 * (self.xy**2 + self.xz**2 + self.yz**2)
        return ((s1 + s2 + s3 + s4) / 2.0) ** 0.5


class PoroelasticParams(BaseModel, frozen=True):
    """Coupled poroelastic parameters derived from material properties.

    These parameters feed directly into Biot's consolidation equations:

        - Equilibrium:  div(sigma') - alpha * grad(p) = f
        - Continuity:   (1/M) dp/dt + alpha * div(du/dt) + div(q) = s

    where sigma' is the effective stress tensor, alpha is the Biot coefficient,
    M is the Biot modulus, and q = -(k/mu) grad(p) (Darcy's law).

    Attributes:
        biot_coefficient: Biot-Willis coefficient alpha [-].
        biot_modulus: Biot modulus M [Pa].
        permeability_tensor: Symmetric 3x3 intrinsic permeability tensor [m^2].
        young_modulus: Young's modulus E [Pa].
        poisson_ratio: Poisson's ratio nu [-].
    """

    biot_coefficient: float = Field(ge=0, le=1)
    biot_modulus: float = Field(gt=0)
    permeability_tensor: list[list[float]] = Field(
        description="3x3 symmetric permeability tensor [m^2]"
    )
    young_modulus: float = Field(gt=0)
    poisson_ratio: float = Field(gt=0, lt=0.5)

    @property
    def bulk_modulus(self) -> float:
        """Drained bulk modulus K = E / (3 * (1 - 2*nu))."""
        return self.young_modulus / (3.0 * (1.0 - 2.0 * self.poisson_ratio))

    @property
    def shear_modulus(self) -> float:
        """Shear modulus G = E / (2 * (1 + nu))."""
        return self.young_modulus / (2.0 * (1.0 + self.poisson_ratio))

    @property
    def lame_lambda(self) -> float:
        """First Lame parameter lambda = E*nu / ((1+nu)(1-2nu))."""
        nu = self.poisson_ratio
        return self.young_modulus * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))


class TimeStep(BaseModel, frozen=True):
    """Metadata for a single completed time step in the transient solver.

    Attributes:
        index: Zero-based time step index.
        time: Physical time at the end of this step [s].
        dt: Time increment used for this step [s].
        converged: Whether the nonlinear solver converged.
        iterations: Number of Newton (or Picard) iterations required.
        residual: Final residual norm after convergence.
    """

    index: int = Field(ge=0)
    time: float = Field(ge=0)
    dt: float = Field(gt=0)
    converged: bool = True
    iterations: int = Field(ge=0, default=0)
    residual: float | None = Field(ge=0, default=None)
