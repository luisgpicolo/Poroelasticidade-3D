"""Domain entities for the Simulation bounded context.

Defines the core domain models for 3D poroelastic reservoir simulation,
including simulation configuration, material properties, boundary conditions,
well definitions, and the simulation aggregate root.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import StrEnum
from typing import Self

from pydantic import BaseModel, Field, field_validator, model_validator


class SimulationStatus(StrEnum):
    """Lifecycle status of a simulation run."""

    PENDING = "PENDING"
    MESHING = "MESHING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class BCType(StrEnum):
    """Type of boundary condition."""

    DIRICHLET = "DIRICHLET"
    NEUMANN = "NEUMANN"


class BCField(StrEnum):
    """Physical field the boundary condition applies to."""

    DISPLACEMENT = "DISPLACEMENT"
    PRESSURE = "PRESSURE"


class Material(BaseModel):
    """Poroelastic material properties for the reservoir rock.

    Attributes:
        name: Human-readable identifier (e.g. "sandstone", "shale").
        E: Young's modulus in Pa.
        nu: Poisson's ratio (dimensionless, 0 < nu < 0.5).
        k_perm: Intrinsic permeability in m^2.
        porosity: Rock porosity (dimensionless, 0 < porosity < 1).
        biot_coefficient: Biot-Willis coefficient alpha (0 <= alpha <= 1).
        biot_modulus: Biot modulus M in Pa.
    """

    name: str
    E: float = Field(gt=0, description="Young's modulus [Pa]")
    nu: float = Field(gt=0, lt=0.5, description="Poisson's ratio [-]")
    k_perm: float = Field(gt=0, description="Intrinsic permeability [m^2]")
    porosity: float = Field(gt=0, lt=1, description="Porosity [-]")
    biot_coefficient: float = Field(
        ge=0, le=1, description="Biot-Willis coefficient [-]"
    )
    biot_modulus: float = Field(gt=0, description="Biot modulus M [Pa]")


class BoundaryCondition(BaseModel):
    """A boundary condition applied to a region of the reservoir domain.

    Attributes:
        bc_type: Whether this is a Dirichlet (essential) or Neumann (natural) BC.
        field: The physical field this BC constrains.
        region: Identifier for the geometric region (e.g. "top", "bottom", "well_1").
        value: Prescribed value — displacement [m] or pressure [Pa] for Dirichlet,
               traction [Pa] or flux [m/s] for Neumann.
    """

    bc_type: BCType
    field: BCField
    region: str
    value: float


class Well(BaseModel):
    """An injection or production well in the reservoir.

    Attributes:
        name: Unique well identifier.
        x: X-coordinate of well center [m].
        y: Y-coordinate of well center [m].
        z: Z-coordinate of well center [m].
        radius: Wellbore radius [m].
        flow_rate: Volumetric flow rate [m^3/s]. Positive = injection, negative = production.
    """

    name: str
    x: float
    y: float
    z: float
    radius: float = Field(gt=0, description="Wellbore radius [m]")
    flow_rate: float = Field(description="Flow rate [m^3/s]")


class ReservoirGeometry(BaseModel):
    """Geometric description of the 3D reservoir domain.

    Attributes:
        length: Domain extent in the X direction [m].
        width: Domain extent in the Y direction [m].
        height: Domain extent in the Z direction [m].
        wells: List of wells embedded in the reservoir.
    """

    length: float = Field(gt=0, description="X-extent [m]")
    width: float = Field(gt=0, description="Y-extent [m]")
    height: float = Field(gt=0, description="Z-extent [m]")
    wells: list[Well] = Field(default_factory=list)


class SimulationConfig(BaseModel):
    """Complete configuration for a poroelastic simulation run.

    Attributes:
        geometry: Reservoir domain geometry and wells.
        material: Material properties.
        boundary_conditions: List of BCs applied to the domain.
        dt: Time step size [s].
        t_end: End time of the simulation [s].
        mesh_refinement: Refinement level (1 = coarse, higher = finer).
    """

    geometry: ReservoirGeometry
    material: Material
    boundary_conditions: list[BoundaryCondition] = Field(default_factory=list)
    dt: float = Field(gt=0, description="Time step size [s]")
    t_end: float = Field(gt=0, description="End time [s]")
    mesh_refinement: int = Field(ge=1, le=10, default=1)

    @model_validator(mode="after")
    def validate_time_range(self) -> Self:
        """Ensure dt does not exceed t_end."""
        if self.dt > self.t_end:
            raise ValueError(f"dt ({self.dt}) must be <= t_end ({self.t_end})")
        return self


class Simulation(BaseModel):
    """Aggregate root for a simulation run.

    Tracks the full lifecycle of a poroelastic simulation from creation
    through meshing, execution, and completion or failure.

    Attributes:
        id: Unique simulation identifier.
        name: Human-readable simulation name.
        config: Full simulation configuration.
        status: Current lifecycle status.
        created_at: UTC timestamp when the simulation was created.
        updated_at: UTC timestamp of the last status change.
        progress: Completion percentage (0.0 to 1.0).
        current_step: Index of the current time step being computed.
        total_steps: Total number of time steps in the simulation.
    """

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str
    config: SimulationConfig
    status: SimulationStatus = SimulationStatus.PENDING
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    progress: float = Field(ge=0.0, le=1.0, default=0.0)
    current_step: int = Field(ge=0, default=0)
    total_steps: int = Field(ge=0, default=0)

    @field_validator("name")
    @classmethod
    def name_must_not_be_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Simulation name must not be empty")
        return v.strip()

    def advance_step(self, step_index: int) -> None:
        """Update progress after a time step completes."""
        self.current_step = step_index
        if self.total_steps > 0:
            self.progress = step_index / self.total_steps
        self.updated_at = datetime.now(timezone.utc)

    def mark_running(self, total_steps: int) -> None:
        """Transition to RUNNING status."""
        self.status = SimulationStatus.RUNNING
        self.total_steps = total_steps
        self.updated_at = datetime.now(timezone.utc)

    def mark_completed(self) -> None:
        """Transition to COMPLETED status."""
        self.status = SimulationStatus.COMPLETED
        self.progress = 1.0
        self.updated_at = datetime.now(timezone.utc)

    def mark_failed(self) -> None:
        """Transition to FAILED status."""
        self.status = SimulationStatus.FAILED
        self.updated_at = datetime.now(timezone.utc)

    def mark_cancelled(self) -> None:
        """Transition to CANCELLED status."""
        self.status = SimulationStatus.CANCELLED
        self.updated_at = datetime.now(timezone.utc)

    def mark_meshing(self) -> None:
        """Transition to MESHING status."""
        self.status = SimulationStatus.MESHING
        self.updated_at = datetime.now(timezone.utc)
