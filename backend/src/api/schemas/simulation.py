"""Pydantic v2 schemas for simulation endpoints."""

from __future__ import annotations

import math
from datetime import datetime
from enum import Enum
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# ---------------------------------------------------------------------------
# Execution budgets
#
# The public create endpoint must reject configurations that the Celery/
# FEniCSx worker cannot honour, otherwise the request is accepted with 201 and
# only fails minutes later as an asynchronous FAILED status. The cell budget
# mirrors ``solver.consolidation.validate_fem_payload`` (used by
# ``POST /api/v1/solver/run``) so both entry points agree.
# ---------------------------------------------------------------------------

MAX_MESH_CELLS = 100_000
MAX_TIME_STEPS = 100_000

# ---------------------------------------------------------------------------
# Boundary faces
#
# The shipped solver adapters (``analytical_solver.extract_loading_pressure``,
# reused by ``fenicsx_solver``) identify the loaded/drained face as
# 'bottom' | 'base' | 'z0'. The public schema has always documented axis-style
# names such as 'x_min'/'z_max', so both spellings are accepted here and
# normalised to a single canonical vocabulary before reaching the domain.
# ---------------------------------------------------------------------------

CANONICAL_FACES: tuple[str, ...] = ("bottom", "top", "x_min", "x_max", "y_min", "y_max")

_FACE_ALIASES: dict[str, str] = {
    # z axis
    "bottom": "bottom", "base": "bottom", "z0": "bottom", "z_min": "bottom", "zmin": "bottom",
    "top": "top", "z_max": "top", "zmax": "top",
    # x axis
    "x_min": "x_min", "xmin": "x_min", "left": "x_min",
    "x_max": "x_max", "xmax": "x_max", "right": "x_max",
    # y axis
    "y_min": "y_min", "ymin": "y_min", "front": "y_min",
    "y_max": "y_max", "ymax": "y_max", "back": "y_max",
}

#: Face that carries the mechanical traction and the drained (zero pressure)
#: boundary in the confined-consolidation setup both solver adapters implement.
#: ``analytical_solver.extract_loading_pressure`` (reused by ``fenicsx_solver``)
#: accepts the traction only there, under the names 'bottom'/'base'/'z0'.
LOADED_FACE = "bottom"

#: Magnitude of the default compressive traction, in pascals. Matches the
#: ``load_magnitude`` default of ``POST /api/v1/solver/run`` so both entry
#: points describe the same reference experiment.
DEFAULT_LOAD_MAGNITUDE = 1e6


def normalize_face(value: str) -> str:
    """Map a boundary-face name onto the canonical vocabulary.

    Raises:
        ValueError: When the name is not a known face or alias.
    """
    key = str(value).strip().lower()
    canonical = _FACE_ALIASES.get(key)
    if canonical is None:
        raise ValueError(
            f"Unknown boundary face '{value}'. Valid faces are "
            f"{', '.join(CANONICAL_FACES)} "
            "(aliases: z_min/base/z0 -> bottom, z_max -> top)."
        )
    return canonical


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
    divisions: list[int] = Field(
        ...,
        min_length=3,
        max_length=3,
        description=(
            "Element count [nx, ny, nz]; each entry must be >= 1 and the "
            f"product must not exceed {MAX_MESH_CELLS} cells"
        ),
    )

    @field_validator("dimensions")
    @classmethod
    def dimensions_must_be_positive(cls, value: list[float]) -> list[float]:
        if any(not math.isfinite(v) or v <= 0 for v in value):
            raise ValueError("dimensions must be finite and greater than zero (metres)")
        return value

    @field_validator("divisions")
    @classmethod
    def divisions_within_budget(cls, value: list[int]) -> list[int]:
        if any(v < 1 for v in value):
            raise ValueError("divisions must all be >= 1")
        cells = math.prod(value)
        if cells > MAX_MESH_CELLS:
            raise ValueError(
                f"Requested mesh has {cells} cells ({'x'.join(str(v) for v in value)}), "
                f"above the solver budget of {MAX_MESH_CELLS} cells. "
                "Reduce mesh.divisions."
            )
        return value


class TimeConfig(BaseModel):
    """Time-stepping configuration."""

    model_config = ConfigDict(frozen=True)

    total_time: float = Field(..., gt=0, description="Total simulation time (s)")
    time_step: float = Field(
        ...,
        gt=0,
        description="Time step size (s); must be <= total_time",
    )
    output_interval: int = Field(1, ge=1, description="Steps between output saves")

    @model_validator(mode="after")
    def validate_step_budget(self) -> Self:
        """Reject time grids the solver cannot turn into a run.

        ``time_step > total_time`` yields zero steps (and is rejected by the
        domain ``SimulationConfig``); an extremely small step yields a run that
        would never finish. Both are request errors, not server errors.
        """
        if not math.isfinite(self.total_time) or not math.isfinite(self.time_step):
            raise ValueError("total_time and time_step must be finite numbers")
        if self.time_step > self.total_time:
            raise ValueError(
                f"time_step ({self.time_step} s) must be <= total_time "
                f"({self.total_time} s); a step larger than the total time "
                "produces zero time steps."
            )
        steps = math.ceil(self.total_time / self.time_step)
        if steps > MAX_TIME_STEPS:
            raise ValueError(
                f"total_time / time_step yields {steps} time steps, above the "
                f"limit of {MAX_TIME_STEPS}. Increase time_step or reduce total_time."
            )
        return self


class BoundaryCondition(BaseModel):
    """A single boundary condition specification."""

    model_config = ConfigDict(frozen=True)

    face: str = Field(
        ...,
        description=(
            "Boundary face: 'bottom', 'top', 'x_min', 'x_max', 'y_min' or 'y_max'. "
            "Aliases 'base'/'z0'/'z_min' map to 'bottom' and 'z_max' maps to 'top'."
        ),
        examples=["bottom"],
    )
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

    @field_validator("face")
    @classmethod
    def canonical_face(cls, value: str) -> str:
        """Normalise the face name so the solver adapters recognise it."""
        return normalize_face(value)


def default_boundary_conditions() -> list[BoundaryCondition]:
    """Return the documented default confined-consolidation boundary set.

    The reference experiment both solver adapters implement is a confined
    (laterally constrained, vertically supported) column loaded in
    compression on the drained face:

    * a compressive Neumann traction of ``DEFAULT_LOAD_MAGNITUDE`` Pa on the
      loaded face, applied as a negative value (into the domain);
    * zero pore pressure on that same face, i.e. free drainage;
    * the opposite face and the lateral faces are supported and impervious,
      which the adapters apply implicitly -- they are not expressed as
      requests, so listing them here would be fiction.

    The adapters accept the traction only on ``LOADED_FACE`` ('bottom', with
    the aliases 'base'/'z0'/'z_min'), so that is the face used here.
    """
    return [
        BoundaryCondition(
            face=LOADED_FACE,
            field="displacement",
            bc_type="neumann",
            value=-DEFAULT_LOAD_MAGNITUDE,
        ),
        BoundaryCondition(
            face=LOADED_FACE,
            field="pressure",
            bc_type="dirichlet",
            value=0.0,
        ),
    ]


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class SimulationCreate(BaseModel):
    """Request body to create a new simulation.

    The boundary-condition set is validated against what the shipped solver
    adapters implement (confined consolidation: one mechanical traction on the
    loaded face, drained at the same face). Configurations they cannot run are
    rejected with 422 here instead of being accepted with 201 and failing
    asynchronously inside the Celery worker.

    Omitting ``boundary_conditions`` applies :func:`default_boundary_conditions`
    -- the documented reference experiment -- so a payload that used to create
    a simulation before that validation existed keeps working; an explicit but
    unsupported set is still a 422.
    """

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=256, description="Simulation name")
    description: str = Field("", max_length=2048, description="Optional description")
    material: MaterialProperties
    mesh: MeshConfig
    time: TimeConfig
    boundary_conditions: list[BoundaryCondition] = Field(
        default_factory=default_boundary_conditions,
        min_length=1,
        description=(
            "Boundary conditions. Exactly one Neumann 'displacement' condition "
            f"(the mechanical traction) on face '{LOADED_FACE}' is required. "
            "Omit the key to run the documented reference experiment: a "
            f"compressive traction of {DEFAULT_LOAD_MAGNITUDE:.0f} Pa on face "
            f"'{LOADED_FACE}' with free drainage (zero pore pressure) on the "
            "same face, the opposite and lateral faces being supported and "
            "impervious. Sending the key with an unsupported set is still a "
            "422; sending an empty list is rejected, because it states that "
            "the run has no loading at all."
        ),
        examples=[
            [
                {
                    "face": LOADED_FACE,
                    "field": "displacement",
                    "bc_type": "neumann",
                    "value": -DEFAULT_LOAD_MAGNITUDE,
                },
                {
                    "face": LOADED_FACE,
                    "field": "pressure",
                    "bc_type": "dirichlet",
                    "value": 0.0,
                },
            ]
        ],
    )
    solver_options: dict[str, Any] = Field(default_factory=dict, description="Solver-specific overrides")

    @model_validator(mode="after")
    def validate_supported_boundary_conditions(self) -> Self:
        """Mirror ``analytical_solver.extract_loading_pressure`` at request time."""
        example = (
            '{"face": "bottom", "field": "displacement", '
            '"bc_type": "neumann", "value": -1e6}'
        )
        tractions = [
            bc
            for bc in self.boundary_conditions
            if bc.field == "displacement" and bc.bc_type == "neumann"
        ]
        if len(tractions) != 1:
            raise ValueError(
                "Confined consolidation requires exactly one Neumann "
                f"'displacement' boundary condition (the mechanical traction); "
                f"got {len(tractions)}. Example: {example}"
            )
        if tractions[0].face != LOADED_FACE:
            raise ValueError(
                f"The mechanical traction must be applied on face '{LOADED_FACE}' "
                f"(aliases 'base', 'z0', 'z_min'); got '{tractions[0].face}'. "
                "Loading any other face is not implemented by the solver adapters."
            )
        for bc in self.boundary_conditions:
            if bc.field != "pressure":
                continue
            if bc.bc_type == "dirichlet" and (bc.face != LOADED_FACE or bc.value != 0):
                raise ValueError(
                    "Only a zero-pressure drained base is supported: a Dirichlet "
                    f"'pressure' condition must use face '{LOADED_FACE}' and value 0; "
                    f"got face '{bc.face}' with value {bc.value}."
                )
            if bc.bc_type == "neumann" and bc.value != 0:
                raise ValueError(
                    "Hydraulic flux loading is not implemented: a Neumann "
                    f"'pressure' condition must have value 0; got {bc.value}."
                )
        return self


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
