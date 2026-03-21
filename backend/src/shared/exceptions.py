"""Domain exception hierarchy for the Poroelasticidade-3D system."""

from __future__ import annotations


class DomainError(Exception):
    """Base class for all domain-level errors."""

    def __init__(self, message: str = "A domain error occurred.") -> None:
        self.message = message
        super().__init__(self.message)


# ---------------------------------------------------------------------------
# Simulation context
# ---------------------------------------------------------------------------

class SimulationNotFoundError(DomainError):
    """Raised when a requested simulation does not exist."""

    def __init__(self, simulation_id: str | None = None) -> None:
        detail = f"Simulation '{simulation_id}' not found." if simulation_id else "Simulation not found."
        super().__init__(detail)


class MeshGenerationError(DomainError):
    """Raised when mesh generation fails."""

    def __init__(self, reason: str = "Mesh generation failed.") -> None:
        super().__init__(reason)


class SolverError(DomainError):
    """Raised when the numerical solver encounters an unrecoverable error."""

    def __init__(self, reason: str = "Solver error.") -> None:
        super().__init__(reason)


# ---------------------------------------------------------------------------
# Auth context
# ---------------------------------------------------------------------------

class AuthenticationError(DomainError):
    """Raised when authentication fails (bad credentials, expired token, etc.)."""

    def __init__(self, reason: str = "Authentication failed.") -> None:
        super().__init__(reason)


class AuthorizationError(DomainError):
    """Raised when an authenticated user lacks the required permissions."""

    def __init__(self, reason: str = "Insufficient permissions.") -> None:
        super().__init__(reason)
