"""Domain events for the Simulation bounded context.

Events are emitted by the Simulation aggregate when meaningful state
transitions occur. They are consumed by application services, event
handlers, and potentially published to external message brokers for
cross-context integration.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone


@dataclass(frozen=True)
class SimulationCreated:
    """Emitted when a new simulation is created and persisted.

    Attributes:
        simulation_id: UUID of the newly created simulation.
        timestamp: UTC timestamp of the event.
    """

    simulation_id: uuid.UUID
    timestamp: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass(frozen=True)
class MeshGenerated:
    """Emitted after the computational mesh has been successfully generated.

    Attributes:
        simulation_id: UUID of the simulation.
        num_elements: Total number of tetrahedral elements in the mesh.
        num_nodes: Total number of mesh nodes (vertices).
    """

    simulation_id: uuid.UUID
    num_elements: int
    num_nodes: int


@dataclass(frozen=True)
class TimeStepCompleted:
    """Emitted after each time step converges successfully.

    Used for progress tracking and live result streaming.

    Attributes:
        simulation_id: UUID of the simulation.
        step_index: Zero-based index of the completed step.
        time: Physical time at the end of the step [s].
        residual: Final residual norm after convergence.
    """

    simulation_id: uuid.UUID
    step_index: int
    time: float
    residual: float


@dataclass(frozen=True)
class SimulationCompleted:
    """Emitted when all time steps finish successfully.

    Attributes:
        simulation_id: UUID of the simulation.
        total_steps: Number of time steps completed.
        elapsed_seconds: Wall-clock time for the entire simulation run [s].
    """

    simulation_id: uuid.UUID
    total_steps: int
    elapsed_seconds: float


@dataclass(frozen=True)
class SimulationFailed:
    """Emitted when the simulation terminates due to an error.

    Attributes:
        simulation_id: UUID of the simulation.
        error_message: Human-readable description of the failure.
    """

    simulation_id: uuid.UUID
    error_message: str
