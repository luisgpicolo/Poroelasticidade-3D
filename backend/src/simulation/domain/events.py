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
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any


# ---------------------------------------------------------------------------
# Base event
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class DomainEvent:
    """Base class for all domain events.

    Provides a common structure with ``event_id``, ``timestamp``, and
    serialisation helpers used by the Event Store.
    """

    event_id: uuid.UUID = field(default_factory=uuid.uuid4)
    timestamp: datetime = field(default_factory=lambda: datetime.now(timezone.utc))

    def to_dict(self) -> dict[str, Any]:
        """Serialise the event to a JSON-compatible dictionary."""
        data = asdict(self)
        # Convert non-serialisable types
        for key, value in data.items():
            if isinstance(value, uuid.UUID):
                data[key] = str(value)
            elif isinstance(value, datetime):
                data[key] = value.isoformat()
        return data

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DomainEvent:
        """Reconstruct an event from a dictionary.

        Sub-classes should override this if they contain complex nested types.
        """
        converted = dict(data)
        # Attempt UUID conversion for fields ending with ``_id``
        for key in list(converted.keys()):
            if key.endswith("_id") and isinstance(converted[key], str):
                try:
                    converted[key] = uuid.UUID(converted[key])
                except ValueError:
                    pass
            if key == "timestamp" and isinstance(converted[key], str):
                converted[key] = datetime.fromisoformat(converted[key])
        return cls(**converted)

    @property
    def event_type(self) -> str:
        """Return the fully-qualified event type name."""
        return self.__class__.__name__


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
    residual_norm: float = 0.0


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
