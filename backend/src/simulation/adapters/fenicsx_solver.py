"""FEniCSx adapter implementing the SolverPort.

This adapter wraps the real BiotSolver (backend.solver.biot_solver) to solve
the fully coupled 3D Biot poroelasticity equations using a monolithic
mixed finite element formulation via FEniCSx/DOLFINx.

When FEniCSx is not installed, the adapter falls back to an analytical
Terzaghi-style 1-D consolidation approximation so that the pipeline can
still be exercised without a full FEM environment.

Integration path:
    API -> SimulationService -> Celery task -> FEniCSxSolver adapter -> BiotSolver -> results
"""

from __future__ import annotations

import logging
import math
from collections.abc import AsyncIterator
from typing import Any

from src.simulation.domain.entities import (
    BCField,
    BCType,
    BoundaryCondition,
    SimulationConfig,
)
from src.simulation.domain.value_objects import TimeStep

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Attempt to import FEniCSx stack; flag availability
# ---------------------------------------------------------------------------

_FENICSX_AVAILABLE = True
try:
    from solver.material import PoroelasticMaterial
    from solver.biot_solver import BiotSolver
except ImportError:
    _FENICSX_AVAILABLE = False
    logger.warning(
        "FEniCSx / DOLFINx not available — FEniCSxSolver will use the "
        "analytical fallback."
    )


# ---------------------------------------------------------------------------
# Conversion helpers
# ---------------------------------------------------------------------------


def _extract_loading_pressure(config: SimulationConfig) -> float:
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


def _mesh_elements_from_refinement(refinement: int) -> list[int]:
    """Map the integer mesh_refinement level (1..10) to [nx, ny, nz].

    Level 1 -> [4, 4, 4]  (coarse)
    Level 10 -> [20, 20, 20] (fine)
    Linear interpolation in between, rounded to ints.
    """
    n = max(1, min(refinement, 10))
    elem_per_dir = 4 + int(round((n - 1) * (20 - 4) / (10 - 1)))
    return [elem_per_dir, elem_per_dir, elem_per_dir]


def _config_to_biot_params(config: SimulationConfig) -> dict:
    """Convert a SimulationConfig (domain entity) into the dict expected by BiotSolver.

    Returns a dictionary with keys: material, geometry, mesh, time, loading.
    """
    mat = config.material

    material = PoroelasticMaterial(
        E=mat.E,
        nu=mat.nu,
        k=mat.k_perm,
        alpha=mat.biot_coefficient,
        phi=mat.porosity,
        # mu_f is not stored in the domain Material entity — derive a
        # sensible default (water at ~20 C) or compute from k_perm and
        # hydraulic conductivity if they were provided.
        mu_f=1.0e-3,
    )

    geometry = {
        "lx": config.geometry.length,
        "ly": config.geometry.width,
        "lz": config.geometry.height,
    }

    mesh_cfg = {
        "element_type": "tet4",
        "n_elements": _mesh_elements_from_refinement(config.mesh_refinement),
    }

    num_steps = max(1, int(round(config.t_end / config.dt)))
    dt = config.t_end / num_steps  # recalculate to avoid rounding drift

    time_cfg = {
        "T": config.t_end,
        "num_steps": num_steps,
        "dt": dt,
    }

    loading = {
        "P0": _extract_loading_pressure(config),
    }

    return {
        "material": material,
        "geometry": geometry,
        "mesh": mesh_cfg,
        "time": time_cfg,
        "loading": loading,
    }


# ---------------------------------------------------------------------------
# Analytical (Terzaghi) fallback
# ---------------------------------------------------------------------------


def _analytical_terzaghi(config: SimulationConfig):
    """Yield TimeStep objects using the 1-D Terzaghi analytical solution.

    This is a simplified fallback when FEniCSx is unavailable.  It only
    produces metadata (no field arrays), but it exercises the full adapter
    contract so that the service/Celery pipeline can be tested end-to-end.
    """
    mat = config.material
    geo = config.geometry

    # Consolidation coefficient c_v = k / (mu_f * m_v)
    # where m_v = 1/M + alpha^2 / (lambda + 2*mu)
    E, nu = mat.E, mat.nu
    lam = E * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))
    mu = E / (2.0 * (1.0 + nu))
    M = mat.biot_modulus
    alpha = mat.biot_coefficient
    m_v = 1.0 / M + alpha ** 2 / (lam + 2.0 * mu)
    mu_f = 1.0e-3  # water viscosity
    c_v = mat.k_perm / (mu_f * m_v) if m_v > 0 else 1.0

    H = geo.height
    num_steps = max(1, int(round(config.t_end / config.dt)))
    dt = config.t_end / num_steps

    logger.info(
        "Analytical Terzaghi fallback: c_v=%.4e, H=%.3f, %d steps",
        c_v, H, num_steps,
    )

    t = 0.0
    for step_idx in range(num_steps):
        t += dt

        # Degree of consolidation U(t) ~ 1 - sum 8/((2n+1)^2 pi^2) exp(...)
        T_v = c_v * t / (H ** 2) if H > 0 else 1.0
        U = 0.0
        for n in range(50):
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


# ---------------------------------------------------------------------------
# FEniCSxSolver adapter
# ---------------------------------------------------------------------------


class FEniCSxSolver:
    """FEniCSx-based solver for 3D Biot poroelasticity.

    Implements the SolverPort interface by delegating to the real
    ``BiotSolver`` (backend/solver/biot_solver.py).  When the FEniCSx
    stack is not importable the solver falls back to an analytical
    Terzaghi consolidation approximation.

    Usage from the service layer::

        solver = FEniCSxSolver()
        async for step in solver.solve(config):
            ...  # process each TimeStep
    """

    def __init__(self) -> None:
        self._biot_solver: Any | None = None

    # ----- SolverPort.solve ------------------------------------------------

    async def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        """Execute the transient poroelastic simulation.

        Converts domain entities into BiotSolver parameters, runs the full
        FEniCSx pipeline (mesh -> function spaces -> BCs -> assembly ->
        time-stepping), and yields a TimeStep for every completed step.

        Falls back to analytical Terzaghi solution when FEniCSx is not
        available.

        Args:
            config: Full simulation configuration.

        Yields:
            TimeStep for each completed step.

        Raises:
            RuntimeError: If the solver fails to converge or encounters a
                fatal error.
        """
        if not _FENICSX_AVAILABLE:
            logger.warning("Using analytical Terzaghi fallback (no FEniCSx)")
            for ts in _analytical_terzaghi(config):
                yield ts
            return

        # --- Convert domain config to BiotSolver params ---
        params = _config_to_biot_params(config)

        logger.info(
            "Creating BiotSolver: geometry=%s, mesh=%s, time=%s, P0=%.2e",
            params["geometry"],
            params["mesh"],
            params["time"],
            params["loading"]["P0"],
        )

        try:
            biot = BiotSolver(params)
            self._biot_solver = biot

            # --- Run the full pipeline up to (but not including) solve ---
            biot.create_mesh()
            logger.info("Mesh created successfully")

            biot.setup_function_spaces()
            logger.info("Function spaces (Taylor-Hood P2-P1) initialised")

            biot.apply_boundary_conditions()
            logger.info("Boundary conditions applied")

            biot.assemble_system()
            logger.info("Variational forms assembled")

            # --- Time-stepping with per-step yield -----------------------
            #
            # BiotSolver.solve() runs the entire loop and returns a list.
            # We collect results via a callback so we can yield each step
            # as it completes (streaming to the service layer).

            completed_steps: list[dict] = []

            def _on_step_complete(
                step: int,
                t: float,
                u_array: Any,
                p_array: Any,
                info: dict,
            ) -> None:
                """Callback invoked by BiotSolver after each converged step."""
                completed_steps.append({
                    "step": step,
                    "time": t,
                    "info": info,
                })

            # Run the solver (blocking — FEniCSx is CPU-bound)
            results = biot.solve(callback=_on_step_complete)

            logger.info(
                "BiotSolver completed: %d steps returned", len(results)
            )

            # Yield TimeStep for each completed step
            dt = params["time"]["dt"]
            for result in results:
                step_idx = result["step"] - 1  # BiotSolver is 1-based
                info = result.get("info", {})

                ts = TimeStep(
                    index=step_idx,
                    time=result["time"],
                    dt=dt,
                    converged=info.get("converged_reason", 1) > 0,
                    iterations=info.get("ksp_iterations", 1),
                    residual=0.0,  # LU direct solver — no iterative residual
                )
                yield ts

        except Exception as exc:
            logger.exception("BiotSolver failed: %s", exc)
            raise RuntimeError(
                f"FEniCSx solver failed: {exc}"
            ) from exc

    # ----- SolverPort.validate_mesh ----------------------------------------

    async def validate_mesh(self, config: SimulationConfig) -> bool:
        """Check whether a valid mesh can be generated for the given config.

        Performs basic geometric sanity checks and, when FEniCSx is
        available, attempts a dry-run mesh creation to verify the geometry
        is feasible.

        Args:
            config: Simulation configuration to validate.

        Returns:
            True if the mesh can be generated, False otherwise.
        """
        geo = config.geometry

        # Basic geometric sanity checks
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

        if not _FENICSX_AVAILABLE:
            logger.info("FEniCSx not available; skipping mesh dry-run")
            return True

        # Attempt a coarse dry-run mesh generation
        try:
            from solver.mesh_generator import create_box_mesh

            test_mesh = create_box_mesh(
                lx=geo.length,
                ly=geo.width,
                lz=geo.height,
                element_type="tet4",
                n_elements=[2, 2, 2],  # very coarse, just for validation
            )
            num_cells = test_mesh.topology.index_map(test_mesh.topology.dim).size_global
            logger.info("Mesh dry-run OK: %d cells", num_cells)
            return num_cells > 0
        except Exception as exc:
            logger.error("Mesh dry-run failed: %s", exc)
            return False
