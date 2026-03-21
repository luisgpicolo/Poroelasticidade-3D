"""Query DTOs for the Simulation application layer.

Queries represent read-only requests for data. They carry the
parameters needed to locate and filter the requested information.
"""

from __future__ import annotations

import uuid
from typing import Optional

from pydantic import BaseModel, Field

from backend.src.simulation.domain.entities import SimulationStatus


class GetSimulationQuery(BaseModel):
    """Query to retrieve a single simulation by ID.

    Attributes:
        simulation_id: UUID of the simulation to retrieve.
    """

    simulation_id: uuid.UUID


class ListSimulationsQuery(BaseModel):
    """Query to list simulations with optional filtering.

    Attributes:
        status: Optional status filter.
        limit: Maximum number of results to return.
        offset: Number of results to skip (for pagination).
    """

    status: Optional[SimulationStatus] = None
    limit: int = Field(ge=1, le=100, default=50)
    offset: int = Field(ge=0, default=0)


class GetSimulationResultsQuery(BaseModel):
    """Query to retrieve simulation results.

    Attributes:
        simulation_id: UUID of the simulation.
        step_index: If provided, return only this specific time step.
                    If None, return all available steps.
    """

    simulation_id: uuid.UUID
    step_index: Optional[int] = Field(ge=0, default=None)
