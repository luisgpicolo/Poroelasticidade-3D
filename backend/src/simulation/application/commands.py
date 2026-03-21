"""Command DTOs for the Simulation application layer.

Commands represent intent to change system state. They are validated
at the boundary and dispatched to the SimulationService.
"""

from __future__ import annotations

import uuid

from pydantic import BaseModel, Field

from backend.src.simulation.domain.entities import SimulationConfig


class CreateSimulationCommand(BaseModel):
    """Command to create a new simulation.

    Attributes:
        name: Human-readable name for the simulation.
        config: Full simulation configuration.
    """

    name: str = Field(min_length=1, max_length=255)
    config: SimulationConfig


class RunSimulationCommand(BaseModel):
    """Command to start executing a previously created simulation.

    Attributes:
        simulation_id: UUID of the simulation to run.
    """

    simulation_id: uuid.UUID


class CancelSimulationCommand(BaseModel):
    """Command to cancel a running or pending simulation.

    Attributes:
        simulation_id: UUID of the simulation to cancel.
    """

    simulation_id: uuid.UUID
