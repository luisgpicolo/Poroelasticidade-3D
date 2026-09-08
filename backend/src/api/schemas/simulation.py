"""Pydantic v2 schemas for simulation endpoints."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------

class SimulationStatus(str, Enum):
    """Lifecycle states of a simulation."""

    DRAFT = "draft"
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class MeshType(str, Enum):
    """Supported mesh element types."""

    HEXAHEDRAL = "hexahedral"
    TETRAHEDRAL = "tetrahedral"


# ---------------------------------------------------------------------------
# Sub-models
# ---------------------------------------------------------------------------

class MaterialProperties(BaseModel):
    """Poroelastic material parameters."""

    model_config = ConfigDict(frozen=True)

    youngs_modulus: float = Field(..., gt=0, description="Young's modulus (Pa)")
    poisson_ratio: float = Field(..., gt=-1, lt=0.5, description="Poisson's ratio")
    permeability: float = Field(..., gt=0, description="Intrinsic permeability (m^2)")
    biot_coefficient: float = Field(1.0, ge=0, le=1, description="Biot coefficient")
    porosity: float = Field(..., gt=0, lt=1, description="Porosity")
    fluid_viscosity: float = Field(1e-3, gt=0, description="Fluid dynamic viscosity (Pa.s)")
    fluid_compressibility: float = Field(0.0, ge=0, description="Fluid compressibility (1/Pa)")
    solid_density: float = Field(2700.0, gt=0, description="Solid grain density (kg/m^3)")
    fluid_density: float = Field(1000.0, gt=0, description="Fluid density (kg/m^3)")


class MeshConfig(BaseModel):
    """Mesh configuration."""

    model_config = ConfigDict(frozen=True)

    mesh_type: MeshType = MeshType.HEXAHEDRAL
    dimensions: list[float] = Field(..., min_length=3, max_length=3, description="Domain dimensions [Lx, Ly, Lz] (m)")
    divisions: list[int] = Field(..., min_length=3, max_length=3, description="Element count [nx, ny, nz]")


class TimeConfig(BaseModel):
    """Time-stepping configuration."""

    model_config = ConfigDict(frozen=True)

    total_time: float = Field(..., gt=0, description="Total simulation time (s)")
    time_step: float = Field(..., gt=0, description="Time step size (s)")
    output_interval: int = Field(1, ge=1, description="Steps between output saves")


class BoundaryCondition(BaseModel):
    """A single boundary condition specification."""

    model_config = ConfigDict(frozen=True)

    face: str = Field(..., description="Boundary face identifier (e.g. 'x_min', 'z_max')")
    field: Literal["displacement", "pressure"] = Field(
        ..., description="Field name"
    )
    bc_type: Literal["dirichlet", "neumann"] = Field(
        ..., description="Boundary-condition type"
    )
    # The current domain and both shipped solver adapters represent one scalar
    # value per condition.  Rejecting a vector here turns an otherwise late
    # mapping failure into FastAPI's normal 422 response.
    value: float = Field(..., description="Prescribed scalar value")


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class SimulationCreate(BaseModel):
    """Request body to create a new simulation."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=256, description="Simulation name")
    description: str = Field("", max_length=2048, description="Optional description")
    material: MaterialProperties
    mesh: MeshConfig
    time: TimeConfig
    boundary_conditions: list[BoundaryCondition] = Field(default_factory=list)
    solver_options: dict[str, Any] = Field(default_factory=dict, description="Solver-specific overrides")


class SimulationListParams(BaseModel):
    """Query parameters for listing simulations."""

    model_config = ConfigDict(str_strip_whitespace=True)

    status: SimulationStatus | None = None
    offset: int = Field(0, ge=0)
    limit: int = Field(20, ge=1, le=100)
    sort_by: str = Field("created_at", description="Sort field")
    ascending: bool = False


# ---------------------------------------------------------------------------
# Response schemas
# ---------------------------------------------------------------------------

class SimulationSummary(BaseModel):
    """Compact representation used in list endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    status: SimulationStatus
    progress: float = Field(0.0, ge=0, le=100, description="Completion percentage")
    created_at: datetime
    updated_at: datetime


class SimulationDetail(SimulationSummary):
    """Full simulation representation."""

    description: str
    material: MaterialProperties
    mesh: MeshConfig
    time: TimeConfig
    boundary_conditions: list[BoundaryCondition]
    solver_options: dict[str, Any]
    error_message: str | None = None


class SimulationListResponse(BaseModel):
    """Paginated list of simulations."""

    items: list[SimulationSummary]
    total: int
    offset: int
    limit: int


class SimulationRunResponse(BaseModel):
    """Response after enqueueing a simulation run."""

    id: UUID
    status: SimulationStatus
    task_id: str = Field(..., description="Celery / background task ID")


class SimulationCancelResponse(BaseModel):
    """Response after cancelling a running simulation."""

    id: UUID
    status: SimulationStatus
    message: str


# ---------------------------------------------------------------------------
# Results schemas
# ---------------------------------------------------------------------------

class FieldSnapshot(BaseModel):
    """Values of a single field at a given time step."""

    model_config = ConfigDict(from_attributes=True)

    field_name: str
    min_value: float
    max_value: float
    mean_value: float


class TimeStepResult(BaseModel):
    """Result data for one time step."""

    model_config = ConfigDict(from_attributes=True)

    step: int
    time: float
    fields: list[FieldSnapshot]
    convergence_iterations: int | None = None


class SimulationResults(BaseModel):
    """Aggregated simulation results."""

    simulation_id: UUID
    status: SimulationStatus
    total_steps: int
    completed_steps: int
    steps: list[TimeStepResult]


# ---------------------------------------------------------------------------
# WebSocket schemas
# ---------------------------------------------------------------------------

class ProgressMessage(BaseModel):
    """Real-time progress update sent over WebSocket."""

    simulation_id: UUID
    step: int
    total_steps: int
    progress: float
    elapsed_seconds: float
    message: str = ""
