"""Analytical adapter implementing the SolverPort.

Solves the 1-D Terzaghi consolidation problem in closed form (Fourier
series solution of Biot's equations reduced to one dimension). It is the
fallback strategy when the FEniCSx/DOLFINx stack is not installed, and can
also be selected explicitly through the SolverFactory.

The adapter produces the same TimeStep stream as the FEM pipeline expects,
so the service/Celery layers work unchanged. Pore-pressure profiles are
computed from the exact analytical series (never fabricated data).
"""

from __future__ import annotations

import logging
import math
from collections.abc import AsyncIterator

from src.simulation.domain.entities import (
    BCField,
    BCType,
    Material,
    SimulationConfig,
)
from src.simulation.domain.ports import SolverPort
from src.simulation.domain.value_objects import TimeStep

logger = logging.getLogger(__name__)

# Dynamic viscosity of water at ~20 C [Pa.s]; the domain Material entity
# does not carry fluid viscosity, so the adapter assumes water.
WATER_VISCOSITY = 1.0e-3

# Number of Fourier terms retained in the Terzaghi series.
SERIES_TERMS = 50


def extract_loading_pressure(config: SimulationConfig) -> float:
    """Derive the applied compressive load P0 from boundary conditions.

    Scans the BCs for a Neumann pressure condition on the "bottom" region.
    Falls back to a default of 1000 Pa if not found.
    """
    for bc in config.boundary_conditions:
        if (
            bc.bc_type == BCType.NEUMANN
            and bc.field == BCField.PRESSURE
            and bc.region.lower() in ("bottom", "base", "z0")
        ):
            return abs(bc.value)

    # Also accept a generic Neumann traction BC
    for bc in config.boundary_conditions:
        if bc.bc_type == BCType.NEUMANN:
            return abs(bc.value)

    logger.info(
        "No Neumann BC found in config; defaulting P0 = 1000.0 Pa"
    )
    return 1000.0


def consolidation_coefficient(material: Material) -> float:
    """Compute the Terzaghi consolidation coefficient c_v = k / (mu_f * m_v).

    The constrained storage coefficient is
    m_v = 1/M + alpha^2 / (lambda + 2*mu), derived from the material's
    elastic and Biot parameters.
    """
    E, nu = material.E, material.nu
    lam = E * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))
    mu = E / (2.0 * (1.0 + nu))
    M = material.biot_modulus
    alpha = material.biot_coefficient
    m_v = 1.0 / M + alpha ** 2 / (lam + 2.0 * mu)
    return material.k_perm / (WATER_VISCOSITY * m_v) if m_v > 0 else 1.0


class AnalyticalSolverAdapter(SolverPort):
    """Closed-form Terzaghi consolidation solver.

    Implements the SolverPort interface with the 1-D analytical solution:
    the degree-of-consolidation series drives the TimeStep stream, and
    ``pressure_profile`` evaluates the exact pore-pressure distribution
    p(z, t) for a layer drained at z = 0.
    """

    # ----- SolverPort.solve ------------------------------------------------

    async def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        """Yield TimeStep objects using the 1-D Terzaghi analytical solution.

        Only produces metadata (no field arrays), but exercises the full
        adapter contract so that the service/Celery pipeline can be run
        end-to-end without a FEM environment.

        Args:
            config: Full simulation configuration.

        Yields:
            TimeStep for each completed step.
        """
        mat = config.material
        geo = config.geometry

        c_v = consolidation_coefficient(mat)

        H = geo.height
        num_steps = max(1, int(round(config.t_end / config.dt)))
        dt = config.t_end / num_steps

        logger.info(
            "Analytical Terzaghi solve: c_v=%.4e, H=%.3f, %d steps",
            c_v, H, num_steps,
        )

        t = 0.0
        for step_idx in range(num_steps):
            t += dt

            # Degree of consolidation U(t) ~ 1 - sum 8/((2n+1)^2 pi^2) exp(...)
            T_v = c_v * t / (H ** 2) if H > 0 else 1.0
            U = 0.0
            for n in range(SERIES_TERMS):
                factor = (2 * n + 1) ** 2 * math.pi ** 2
                U += (8.0 / factor) * math.exp(-factor * T_v / 4.0)
            U = 1.0 - U

            yield TimeStep(
                index=step_idx,
                time=t,
                dt=dt,
                converged=True,
                iterations=1,
                residual=abs(1.0 - U),  # approximate residual
            )

    # ----- SolverPort.validate_mesh ----------------------------------------

    async def validate_mesh(self, config: SimulationConfig) -> bool:
        """Check the configuration geometry for the analytical solution.

        No mesh is generated; the analytical solution only requires a
        geometrically sane domain with wells inside it.

        Args:
            config: Simulation configuration to validate.

        Returns:
            True if the geometry is valid, False otherwise.
        """
        geo = config.geometry

        if geo.length <= 0 or geo.width <= 0 or geo.height <= 0:
            logger.warning("Invalid geometry dimensions: %s", geo)
            return False

        for well in geo.wells:
            if not (0 <= well.x <= geo.length):
                logger.warning("Well %s x=%.2f outside domain", well.name, well.x)
                return False
            if not (0 <= well.y <= geo.width):
                logger.warning("Well %s y=%.2f outside domain", well.name, well.y)
                return False
            if not (0 <= well.z <= geo.height):
                logger.warning("Well %s z=%.2f outside domain", well.name, well.z)
                return False

        return True

    # ----- Analytical pore pressure -----------------------------------------

    def pressure_profile(
        self,
        config: SimulationConfig,
        time: float,
        num_points: int = 21,
    ) -> list[dict[str, float]]:
        """Evaluate the exact Terzaghi pore-pressure profile p(z, t).

        The layer of thickness H (= geometry.height) is drained at z = 0
        and impermeable at z = H:

            p(z, t) = sum_m (2 P0 / M_m) sin(M_m z / H) exp(-M_m^2 T_v)

        with M_m = pi (2m + 1) / 2 and T_v = c_v t / H^2.

        Args:
            config: Full simulation configuration.
            time: Physical time [s] at which to evaluate the profile.
            num_points: Number of equally spaced sample points along z.

        Returns:
            List of ``{"z": ..., "pressure": ...}`` samples from z = 0
            (drained boundary) to z = H.
        """
        mat = config.material
        H = config.geometry.height
        p0 = extract_loading_pressure(config)
        c_v = consolidation_coefficient(mat)
        T_v = c_v * time / (H ** 2) if H > 0 else 1.0

        profile: list[dict[str, float]] = []
        for i in range(num_points):
            z = H * i / (num_points - 1) if num_points > 1 else 0.0
            p = 0.0
            for m in range(SERIES_TERMS):
                M_m = math.pi * (2 * m + 1) / 2.0
                p += (2.0 * p0 / M_m) * math.sin(M_m * z / H) * math.exp(-M_m ** 2 * T_v)
            profile.append({"z": z, "pressure": p})

        return profile
