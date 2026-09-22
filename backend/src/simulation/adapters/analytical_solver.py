"""Analytical adapter implementing the SolverPort.

Solves the 1-D Terzaghi consolidation problem in closed form (Fourier
series solution of Biot's equations reduced to one dimension). It is the
analytical strategy selected explicitly through the SolverFactory.

The adapter produces the same TimeStep stream as the FEM pipeline expects,
so the service/Celery layers work unchanged. Pore-pressure profiles are
computed from the exact analytical series (never fabricated data).
"""

from __future__ import annotations

import logging
import math
from collections.abc import AsyncIterator

from solver.consolidation import normalized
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


def extract_loading_pressure(config: SimulationConfig) -> float:
    """Read mechanical traction, never reinterpret a hydraulic flux as load."""
    loads = [
        bc
        for bc in config.boundary_conditions
        if bc.bc_type == BCType.NEUMANN and bc.field == BCField.DISPLACEMENT
    ]
    if len(loads) != 1 or loads[0].region.lower() not in ("bottom", "base", "z0"):
        raise ValueError("Confined consolidation requires one mechanical traction at the bottom")
    for bc in config.boundary_conditions:
        if bc.field == BCField.PRESSURE:
            if bc.bc_type == BCType.DIRICHLET and (bc.region.lower() not in ("bottom", "base", "z0") or bc.value != 0):
                raise ValueError("Only a zero-pressure drained base is supported")
            if bc.bc_type == BCType.NEUMANN and bc.value != 0:
                raise ValueError("Hydraulic flux loading is not implemented")
    if any(w.flow_rate != 0 for w in config.geometry.wells):
        raise ValueError("Well sources are not implemented")
    return abs(loads[0].value)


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
    m_v = 1.0 / M + alpha**2 / (lam + 2.0 * mu)
    return material.k_perm / (WATER_VISCOSITY * m_v)


class AnalyticalSolverAdapter(SolverPort):
    """Closed-form Terzaghi consolidation solver.

    Implements the SolverPort interface with the 1-D analytical solution:
    the degree-of-consolidation series drives the TimeStep stream, and
    ``pressure_profile`` evaluates the exact pore-pressure distribution
    p(z, t) for a layer drained at z = 0.
    """

    def __init__(self) -> None:
        # Pore-pressure profile of the step currently being yielded, exposed
        # through ``step_fields`` so the service can persist real field data.
        self._latest_fields: dict[str, list[float]] | None = None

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
        extract_loading_pressure(config)
        if any(w.flow_rate != 0 for w in config.geometry.wells):
            raise ValueError("Well sources are not implemented by the analytical column model")
        # This adapter streams metadata only; it has no assembled linear system.
        # No equation residual or iteration count can be inferred from consolidation.
        steps = math.ceil(config.t_end / config.dt)
        for i in range(steps):
            end = min((i + 1) * config.dt, config.t_end)
            # The exact pore-pressure profile at this instant; no displacement
            # field exists in the 1-D closed form, so none is reported.
            self._latest_fields = {
                "pressure": [
                    point["pressure"] for point in self.pressure_profile(config, end)
                ]
            }
            yield TimeStep(
                index=i,
                time=end,
                dt=end - i * config.dt,
                converged=True,
                iterations=0,
                residual=None,
            )
        self._latest_fields = None

    # ----- Optional capabilities -------------------------------------------

    def step_fields(self) -> dict[str, list[float]] | None:
        """Return the analytical pore-pressure profile of the current step."""
        return self._latest_fields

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
        load = extract_loading_pressure(config)
        Kv = mat.E * (1 - mat.nu) / ((1 + mat.nu) * (1 - 2 * mat.nu))
        gamma = mat.biot_coefficient / (Kv / mat.biot_modulus + mat.biot_coefficient**2)
        p0 = gamma * load
        c_v = consolidation_coefficient(mat)
        T_v = c_v * time / (H**2) if H > 0 else 1.0

        profile: list[dict[str, float]] = []
        for i in range(num_points):
            z = H * i / (num_points - 1) if num_points > 1 else 0.0
            p = p0 * normalized(z / H, T_v)[0]
            profile.append({"z": z, "pressure": p})

        return profile
