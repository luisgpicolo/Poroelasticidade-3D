"""Domain entities for the Simulation bounded context.

Defines the core domain models for 3D poroelastic reservoir simulation,
including simulation configuration, material properties, boundary conditions,
well definitions, and the simulation aggregate root.

The ``Simulation`` aggregate root implements event sourcing: all state
transitions produce domain events that are collected in ``_pending_events``
and can be replayed via ``apply_event()`` to rebuild state.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Self

from pydantic import BaseModel, Field, field_validator, model_validator

from src.simulation.domain.events import (
    BoundaryConditionsApplied,
    DomainEvent,
    MeshGenerated,
    SimulationCancelled,
    SimulationCompleted,
    SimulationCreated,
    SimulationFailed,
    SimulationProgressUpdated,
    SimulationStarted,
    SolverStepCompleted,
)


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
        value: Prescribed value -- displacement [m] or pressure [Pa] for Dirichlet,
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
    mesh_divisions: tuple[int, int, int] | None = Field(
        default=None,
        description="Requested element counts in the x, y and z directions.",
    )

    @field_validator("mesh_divisions")
    @classmethod
    def mesh_divisions_must_be_positive(
        cls, value: tuple[int, int, int] | None
    ) -> tuple[int, int, int] | None:
        if value is not None and any(count < 1 for count in value):
            raise ValueError("mesh_divisions entries must all be positive")
        return value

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

    As an aggregate root, all state-mutating operations produce domain
    events that are accumulated in ``_pending_events``. After persisting
    the aggregate, these events should be dispatched via the event bus
    and stored in the event store.

    State can be rebuilt from a sequence of events via ``apply_event()``.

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
        error_message: Reason the run stopped, when it failed or was cancelled.
        version: Event sourcing version number (number of events applied).
    """

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str
    config: SimulationConfig
    status: SimulationStatus = SimulationStatus.PENDING
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    progress: float = Field(ge=0.0, le=1.0, default=0.0)
    current_step: int = Field(ge=0, default=0)
    total_steps: int = Field(ge=0, default=0)
    error_message: str | None = Field(
        default=None,
        description="Why the run stopped (FAILED reason or cancellation cause).",
    )
    version: int = Field(default=0, exclude=True)

    # Pydantic v2 does not allow mutable defaults on frozen fields easily,
    # so we store pending events as a private attribute.
    model_config = {"arbitrary_types_allowed": True}
    _pending_events: list[DomainEvent] = []

    def model_post_init(self, __context: Any) -> None:
        """Initialise mutable internal state after Pydantic construction."""
        object.__setattr__(self, "_pending_events", [])

    # -- Pending events API --------------------------------------------------

    @property
    def pending_events(self) -> list[DomainEvent]:
        """Return the list of uncommitted domain events."""
        return list(self._pending_events)

    def collect_events(self) -> list[DomainEvent]:
        """Return and clear all pending domain events.

        Call this after persisting the aggregate and dispatching events.
        """
        events = list(self._pending_events)
        self._pending_events.clear()
        return events

    def _record_event(self, event: DomainEvent) -> None:
        """Record a domain event produced by a state transition."""
        self._pending_events.append(event)
        self.version += 1

    # -- Validation invariants -----------------------------------------------

    @field_validator("name")
    @classmethod
    def name_must_not_be_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Simulation name must not be empty")
        return v.strip()

    def _assert_status(self, *allowed: SimulationStatus) -> None:
        """Raise if the current status is not in the allowed set."""
        if self.status not in allowed:
            raise ValueError(
                f"Cannot transition from {self.status}; "
                f"allowed source states: {', '.join(str(s) for s in allowed)}"
            )

    # -- State transitions (produce events) ----------------------------------

    @classmethod
    def create(
        cls,
        name: str,
        config: SimulationConfig,
        user_id: uuid.UUID | None = None,
    ) -> Simulation:
        """Factory method to create a new Simulation aggregate.

        Produces a ``SimulationCreated`` event.
        """
        sim = cls(name=name, config=config)
        event = SimulationCreated(
            simulation_id=sim.id,
            config=config.model_dump(),
            user_id=user_id,
        )
        sim._record_event(event)
        return sim

    def start(self, total_steps: int, solver_type: str = "fenicsx") -> None:
        """Transition to RUNNING status.

        Produces ``SimulationStarted`` event.
        """
        self._assert_status(SimulationStatus.PENDING, SimulationStatus.MESHING)
        self.status = SimulationStatus.RUNNING
        self.total_steps = total_steps
        self.updated_at = datetime.now(UTC)

        event = SimulationStarted(
            simulation_id=self.id,
            solver_type=solver_type,
        )
        self._record_event(event)

    def advance_step(self, step_index: int, convergence_info: dict[str, Any] | None = None) -> None:
        """Update progress after a time step completes.

        Produces ``SimulationProgressUpdated`` event.
        """
        self._assert_status(SimulationStatus.RUNNING)
        self.current_step = step_index
        if self.total_steps > 0:
            self.progress = step_index / self.total_steps
        self.updated_at = datetime.now(UTC)

        event = SimulationProgressUpdated(
            simulation_id=self.id,
            step=step_index,
            total_steps=self.total_steps,
            convergence_info=convergence_info or {},
        )
        self._record_event(event)

    def record_solver_step(
        self, step: int, time: float, residual_norm: float | None
    ) -> None:
        """Record completion of an individual solver step.

        Produces ``SolverStepCompleted`` event.
        """
        self._assert_status(SimulationStatus.RUNNING)
        event = SolverStepCompleted(
            simulation_id=self.id,
            step=step,
            time=time,
            residual_norm=residual_norm,
        )
        self._record_event(event)

    def record_mesh_generated(
        self,
        element_type: str = "tetrahedron",
        num_elements: int = 0,
        num_nodes: int = 0,
    ) -> None:
        """Record successful mesh generation.

        Produces ``MeshGenerated`` event.
        """
        event = MeshGenerated(
            simulation_id=self.id,
            element_type=element_type,
            num_elements=num_elements,
            num_nodes=num_nodes,
        )
        self._record_event(event)

    def record_boundary_conditions_applied(
        self, conditions: list[dict[str, Any]]
    ) -> None:
        """Record that boundary conditions have been applied.

        Produces ``BoundaryConditionsApplied`` event.
        """
        event = BoundaryConditionsApplied(
            simulation_id=self.id,
            conditions=conditions,
        )
        self._record_event(event)

    def mark_running(self, total_steps: int) -> None:
        """Transition to RUNNING status (backwards-compatible API)."""
        self.status = SimulationStatus.RUNNING
        self.total_steps = total_steps
        self.updated_at = datetime.now(UTC)

    def mark_completed(self, elapsed_seconds: float = 0.0, result_summary: dict[str, Any] | None = None) -> None:
        """Transition to COMPLETED status.

        Produces ``SimulationCompleted`` event.
        """
        self.status = SimulationStatus.COMPLETED
        self.progress = 1.0
        self.updated_at = datetime.now(UTC)

        event = SimulationCompleted(
            simulation_id=self.id,
            elapsed_seconds=elapsed_seconds,
            result_summary=result_summary or {},
        )
        self._record_event(event)

    def mark_failed(self, error_message: str = "", step: int = -1) -> None:
        """Transition to FAILED status.

        Produces ``SimulationFailed`` event.
        """
        self.status = SimulationStatus.FAILED
        self.updated_at = datetime.now(UTC)
        # Kept on the aggregate (and persisted) so the REST detail endpoint can
        # explain the failure after the transient WebSocket frame is gone.
        self.error_message = error_message or None

        event = SimulationFailed(
            simulation_id=self.id,
            error_message=error_message,
            step=step,
        )
        self._record_event(event)

    def mark_cancelled(self, user_id: uuid.UUID | None = None, reason: str = "") -> None:
        """Transition to CANCELLED status.

        Produces ``SimulationCancelled`` event.
        """
        self.status = SimulationStatus.CANCELLED
        self.updated_at = datetime.now(UTC)
        self.error_message = reason or None

        event = SimulationCancelled(
            simulation_id=self.id,
            user_id=user_id,
            reason=reason,
        )
        self._record_event(event)

    def mark_meshing(self) -> None:
        """Transition to MESHING status."""
        self.status = SimulationStatus.MESHING
        self.updated_at = datetime.now(UTC)

    # -- Event sourcing replay -----------------------------------------------

    def apply_event(self, event: DomainEvent) -> None:
        """Apply a domain event to rebuild aggregate state.

        This method is used during event sourcing replay. It mutates
        the aggregate state without producing new events.

        Args:
            event: A domain event to apply.
        """
        handler_name = f"_apply_{_camel_to_snake(type(event).__name__)}"
        handler = getattr(self, handler_name, None)
        if handler is not None:
            handler(event)
        self.version += 1

    def _apply_simulation_created(self, event: SimulationCreated) -> None:
        self.id = event.simulation_id
        self.status = SimulationStatus.PENDING
        self.updated_at = event.timestamp

    def _apply_simulation_started(self, event: SimulationStarted) -> None:
        self.status = SimulationStatus.RUNNING
        self.updated_at = event.timestamp

    def _apply_simulation_progress_updated(self, event: SimulationProgressUpdated) -> None:
        self.current_step = event.step
        self.total_steps = event.total_steps
        if event.total_steps > 0:
            self.progress = event.step / event.total_steps
        self.updated_at = event.timestamp

    def _apply_simulation_completed(self, event: SimulationCompleted) -> None:
        self.status = SimulationStatus.COMPLETED
        self.progress = 1.0
        self.updated_at = event.timestamp

    def _apply_simulation_failed(self, event: SimulationFailed) -> None:
        self.status = SimulationStatus.FAILED
        self.error_message = event.error_message or None
        self.updated_at = event.timestamp

    def _apply_simulation_cancelled(self, event: SimulationCancelled) -> None:
        self.status = SimulationStatus.CANCELLED
        self.error_message = event.reason or None
        self.updated_at = event.timestamp

    def _apply_mesh_generated(self, event: MeshGenerated) -> None:
        self.updated_at = event.timestamp

    def _apply_boundary_conditions_applied(self, event: BoundaryConditionsApplied) -> None:
        self.updated_at = event.timestamp

    def _apply_solver_step_completed(self, event: SolverStepCompleted) -> None:
        self.current_step = event.step
        if self.total_steps > 0:
            self.progress = event.step / self.total_steps
        self.updated_at = event.timestamp


# ---------------------------------------------------------------------------
# Utility
# ---------------------------------------------------------------------------

def _camel_to_snake(name: str) -> str:
    """Convert CamelCase to snake_case."""
    import re
    s1 = re.sub(r"(.)([A-Z][a-z]+)", r"\1_\2", name)
    return re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", s1).lower()
