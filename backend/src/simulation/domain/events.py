"""Domain events for the Simulation bounded context.

Events are emitted by the Simulation aggregate when meaningful state
transitions occur. They are consumed by application services, event
handlers, and potentially published to external message brokers for
cross-context integration.

All events are frozen dataclasses with a ``to_dict`` / ``from_dict``
round-trip to support JSON serialisation in the Event Store.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

# ---------------------------------------------------------------------------
# Base event (shared kernel)
# ---------------------------------------------------------------------------
# The ``DomainEvent`` base class now lives in ``src.shared.events`` so that
# the other bounded contexts (analytics, visualization, user_management) no
# longer depend on the Simulation context internals. The import below is a
# deliberate backwards-compatible re-export: existing consumers and persisted
# Event Store rows that reference ``src.simulation.domain.events.DomainEvent``
# keep working unchanged.
from src.shared.events import DomainEvent

__all__ = [
    "DomainEvent",  # re-exported from src.shared.events (backwards compat)
    "SimulationCreated",
    "SimulationStarted",
    "SimulationProgressUpdated",
    "SimulationCompleted",
    "SimulationFailed",
    "SimulationCancelled",
    "MeshGenerated",
    "BoundaryConditionsApplied",
    "SolverStepCompleted",
    "TimeStepCompleted",
    "SIMULATION_EVENT_REGISTRY",
]


# ---------------------------------------------------------------------------
# Simulation lifecycle events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class SimulationCreated(DomainEvent):
    """Emitted when a new simulation is created and persisted.

    Attributes:
        simulation_id: UUID of the newly created simulation.
        config: Serialised simulation configuration dictionary.
        user_id: UUID of the user who created the simulation.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    config: dict[str, Any] = field(default_factory=dict)
    user_id: uuid.UUID | None = None


@dataclass(frozen=True)
class SimulationStarted(DomainEvent):
    """Emitted when the simulation solver begins execution.

    Attributes:
        simulation_id: UUID of the simulation.
        solver_type: Identifier of the solver strategy (e.g. "fenicsx", "analytical").
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    solver_type: str = "fenicsx"


@dataclass(frozen=True)
class SimulationProgressUpdated(DomainEvent):
    """Emitted periodically during simulation execution to report progress.

    Attributes:
        simulation_id: UUID of the simulation.
        step: Current step index (0-based).
        total_steps: Total number of time steps.
        convergence_info: Dictionary with convergence details (residual, iterations).
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    step: int = 0
    total_steps: int = 0
    convergence_info: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class SimulationCompleted(DomainEvent):
    """Emitted when all time steps finish successfully.

    Attributes:
        simulation_id: UUID of the simulation.
        elapsed_seconds: Wall-clock time for the entire simulation run [s].
        result_summary: Summary statistics of the final results.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    elapsed_seconds: float = 0.0
    result_summary: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class SimulationFailed(DomainEvent):
    """Emitted when the simulation terminates due to an error.

    Attributes:
        simulation_id: UUID of the simulation.
        error_message: Human-readable description of the failure.
        step: Step index at which the failure occurred (-1 if before solving).
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    error_message: str = ""
    step: int = -1


@dataclass(frozen=True)
class SimulationCancelled(DomainEvent):
    """Emitted when a user cancels a running or pending simulation.

    Attributes:
        simulation_id: UUID of the simulation.
        user_id: UUID of the user who requested cancellation.
        reason: Optional human-readable reason for cancellation.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    user_id: uuid.UUID | None = None
    reason: str = ""


# ---------------------------------------------------------------------------
# Mesh & solver detail events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class MeshGenerated(DomainEvent):
    """Emitted after the computational mesh has been successfully generated.

    Attributes:
        simulation_id: UUID of the simulation.
        element_type: Mesh element type (e.g. "tetrahedron", "hexahedron").
        num_elements: Total number of elements in the mesh.
        num_nodes: Total number of mesh nodes (vertices).
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    element_type: str = "tetrahedron"
    num_elements: int = 0
    num_nodes: int = 0


@dataclass(frozen=True)
class BoundaryConditionsApplied(DomainEvent):
    """Emitted after boundary conditions have been applied to the mesh.

    Attributes:
        simulation_id: UUID of the simulation.
        conditions: List of boundary condition specifications applied.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    conditions: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class SolverStepCompleted(DomainEvent):
    """Emitted after each individual solver time step converges.

    Used for fine-grained progress tracking and live result streaming.

    Attributes:
        simulation_id: UUID of the simulation.
        step: Zero-based index of the completed step.
        time: Physical time at the end of the step [s].
        residual_norm: Final residual norm after convergence.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    step: int = 0
    time: float = 0.0
    residual_norm: float | None = None


# Backwards-compatible alias
TimeStepCompleted = SolverStepCompleted


# ---------------------------------------------------------------------------
# Event registry — maps event type names to classes for deserialisation
# ---------------------------------------------------------------------------

SIMULATION_EVENT_REGISTRY: dict[str, type[DomainEvent]] = {
    cls.__name__: cls
    for cls in [
        SimulationCreated,
        SimulationStarted,
        SimulationProgressUpdated,
        SimulationCompleted,
        SimulationFailed,
        SimulationCancelled,
        MeshGenerated,
        BoundaryConditionsApplied,
        SolverStepCompleted,
    ]
}
