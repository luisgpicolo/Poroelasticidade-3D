"""Factory for SolverPort implementations (Factory + Strategy pattern).

Centralises the choice between the FEniCSx FEM solver and the analytical
Terzaghi solver. Selection happens either explicitly (parameter) or via
configuration (``AppSettings.solver_backend``); the import-availability
check for FEniCSx is encapsulated here instead of being spread across
the codebase.
"""

from __future__ import annotations

import logging

from src.shared.config import get_settings
from src.simulation.adapters.analytical_solver import AnalyticalSolverAdapter
from src.simulation.adapters.fenicsx_solver import (
    FEniCSxSolverAdapter,
    is_fenicsx_available,
)
from src.simulation.domain.ports import SolverPort

logger = logging.getLogger(__name__)

SOLVER_AUTO = "auto"
SOLVER_FENICSX = "fenicsx"
SOLVER_ANALYTICAL = "analytical"


class SolverFactory:
    """Creates the SolverPort strategy configured for this deployment."""

    @staticmethod
    def create(solver_type: str | None = None) -> SolverPort:
        """Instantiate a solver adapter.

        Args:
            solver_type: Explicit backend name ("fenicsx", "analytical" or
                "auto"). When None, ``AppSettings.solver_backend`` is used.

        Returns:
            A SolverPort implementation.

        Raises:
            ValueError: If the backend name is unknown.
            RuntimeError: If "fenicsx" is requested explicitly but the
                FEniCSx/DOLFINx stack is not installed.
        """
        backend = (solver_type or get_settings().solver_backend).lower()

        if backend == SOLVER_AUTO:
            backend = SOLVER_FENICSX if is_fenicsx_available() else SOLVER_ANALYTICAL
            logger.info("Solver backend 'auto' resolved to '%s'", backend)

        if backend == SOLVER_FENICSX:
            if not is_fenicsx_available():
                raise RuntimeError(
                    "Solver backend 'fenicsx' requested but FEniCSx/DOLFINx "
                    "is not installed"
                )
            return FEniCSxSolverAdapter()

        if backend == SOLVER_ANALYTICAL:
            return AnalyticalSolverAdapter()

        raise ValueError(f"Unknown solver backend: {backend!r}")
