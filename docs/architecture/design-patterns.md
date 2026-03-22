# Design Patterns — Poroelasticidade-3D

This document catalogues the key design patterns used across the codebase,
with references to the actual implementation files.

---

## 1. Strategy Pattern — Solver Strategies

**Intent**: Define a family of interchangeable algorithms (FEM solvers) and
make them swappable at runtime without modifying the orchestration code.

**Where**: The `SolverPort` protocol in
`backend/src/simulation/domain/ports.py` defines the strategy interface.
Concrete strategies implement this protocol.

```python
# ports.py — Strategy interface
@runtime_checkable
class SolverPort(Protocol):
    async def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        ...
    async def validate_mesh(self, config: SimulationConfig) -> bool:
        ...
```

**Concrete strategies**:

| Strategy | File | Description |
|----------|------|-------------|
| FEniCSx Solver | `backend/src/simulation/adapters/fenicsx_solver.py` | Full 3D FEM solve via FEniCSx |
| Surrogate Solver | `backend/src/analytics/adapters/deepxde_surrogate.py` | Neural network inference (FNO, PINN) |

**Usage in service** (`backend/src/simulation/application/services.py`):

```python
class SimulationService:
    def __init__(self, solver: SolverPort, ...):
        self._solver = solver  # Strategy injected via constructor

    async def run_simulation(self, command):
        async for step in self._solver.solve(simulation.config):
            ...
```

---

## 2. Observer Pattern — Event Bus and Handlers

**Intent**: Define a one-to-many dependency between objects so that when one
object changes state, all its dependents are notified automatically.

**Where**: `backend/src/shared/event_bus.py` implements the event dispatcher.
Handlers are registered in `backend/src/simulation/application/event_handlers.py`.

```python
# event_bus.py — Subject (publisher)
class EventBus:
    def subscribe(self, event_type, handler):
        self._handlers[event_type.__name__].append(handler)

    async def publish(self, event):
        for handler in self._handlers[type(event).__name__]:
            await handler(event)
```

```python
# event_handlers.py — Observers (subscribers)
async def on_simulation_completed_collect_data(event):
    """Collect training data when simulation completes."""
    ...

async def on_simulation_completed_notify(event):
    """Send WebSocket notification."""
    ...

# Registration at startup
def register_simulation_event_handlers(event_bus):
    event_bus.subscribe(SimulationCompleted, on_simulation_completed_collect_data)
    event_bus.subscribe(SimulationCompleted, on_simulation_completed_notify)
    event_bus.subscribe(SurrogateTrainingCompleted, on_surrogate_trained_update_registry)
```

---

## 3. Repository Pattern — Ports for Persistence

**Intent**: Mediate between the domain and data mapping layers using a
collection-like interface for accessing domain objects.

**Where**: Repository ports are defined in each bounded context's `ports.py`.

```python
# simulation/domain/ports.py
@runtime_checkable
class SimulationRepositoryPort(Protocol):
    async def save(self, simulation: Simulation) -> None: ...
    async def get(self, simulation_id: uuid.UUID) -> Simulation | None: ...
    async def list_all(self) -> list[Simulation]: ...
    async def update_status(self, simulation_id, status) -> None: ...
```

```python
# analytics/domain/ports.py
class ModelRegistryPort(Protocol):
    def register(self, model: SurrogateModel) -> str: ...
    def get(self, model_id: str) -> SurrogateModel: ...
    def list_models(self) -> list[SurrogateModel]: ...
    def promote(self, model_id: str, stage: str) -> None: ...
```

```python
# user_management/domain/ports.py
class UserRepositoryPort(abc.ABC):
    async def create(self, user: User) -> User: ...
    async def get(self, user_id: uuid.UUID) -> User | None: ...
    async def get_by_username(self, username: str) -> User | None: ...
```

**Concrete implementations**:

| Port | Adapter | File |
|------|---------|------|
| `SimulationRepositoryPort` | (PostgreSQL) | To be implemented |
| `MeshRepositoryPort` | MinIO | `simulation/adapters/mesh_repository.py` |
| `ResultsStoragePort` | MinIO | `simulation/adapters/results_storage.py` |
| `ModelRegistryPort` | MLflow | `analytics/adapters/model_registry.py` |
| `UserRepositoryPort` | PostgreSQL | `user_management/adapters/postgres_users.py` |

---

## 4. Factory Pattern — Simulation and Material Factories

**Intent**: Provide an interface for creating objects without specifying
their exact class, encapsulating complex construction logic.

**Where**: The `Simulation.create()` class method acts as a factory that
ensures a `SimulationCreated` event is produced on construction.

```python
# simulation/domain/entities.py
class Simulation(BaseModel):
    @classmethod
    def create(
        cls,
        name: str,
        config: SimulationConfig,
        user_id: uuid.UUID | None = None,
    ) -> Simulation:
        """Factory method — creates aggregate and records creation event."""
        sim = cls(name=name, config=config)
        event = SimulationCreated(
            simulation_id=sim.id,
            config=config.model_dump(),
            user_id=user_id,
        )
        sim._record_event(event)
        return sim
```

The `Material` model in `entities.py` also serves as a value-object factory
with built-in Pydantic validation:

```python
class Material(BaseModel):
    name: str
    E: float = Field(gt=0, description="Young's modulus [Pa]")
    nu: float = Field(gt=0, lt=0.5, description="Poisson's ratio [-]")
    ...
```

---

## 5. Command/Query Separation (CQRS)

**Intent**: Segregate read operations (queries) from write operations
(commands), each with their own models and paths.

**Where**: The simulation application layer explicitly separates commands
and queries into distinct modules.

### Command Path

```
backend/src/simulation/application/commands.py
    -> CreateSimulationCommand
    -> RunSimulationCommand
    -> CancelSimulationCommand

backend/src/simulation/application/services.py
    -> SimulationService.create_simulation(command)
    -> SimulationService.run_simulation(command)
    -> SimulationService.cancel_simulation(command)
```

### Query Path

```
backend/src/simulation/application/queries.py
    -> GetSimulationQuery
    -> ListSimulationsQuery
    -> GetSimulationResultsQuery

backend/src/simulation/application/services.py
    -> SimulationService.get_status(query)
    -> SimulationService.list_simulations(query)
    -> SimulationService.get_results(query)
```

```python
# commands.py — Write intent
class CreateSimulationCommand(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    config: SimulationConfig

# queries.py — Read intent
class ListSimulationsQuery(BaseModel):
    status: Optional[SimulationStatus] = None
    limit: int = Field(ge=1, le=100, default=50)
    offset: int = Field(ge=0, default=0)
```

---

## 6. Event Sourcing

**Intent**: Persist domain state as a sequence of immutable events rather
than mutable snapshots, enabling complete audit trails, temporal queries,
and state reconstruction.

**Where**: `backend/src/shared/event_store.py` (PostgreSQL-backed store),
`backend/src/simulation/domain/entities.py` (aggregate root with event replay).

```python
# event_store.py — Append-only persistence
class EventStore:
    async def append(self, aggregate_id, aggregate_type, events, expected_version):
        """Append events with optimistic concurrency control."""
        ...

    async def load_stream(self, aggregate_id):
        """Read all events for an aggregate."""
        ...
```

```python
# entities.py — Aggregate root with event replay
class Simulation(BaseModel):
    _pending_events: list[DomainEvent] = []

    def mark_completed(self, elapsed_seconds=0.0):
        """State transition that produces a domain event."""
        self.status = SimulationStatus.COMPLETED
        event = SimulationCompleted(simulation_id=self.id, ...)
        self._record_event(event)

    def apply_event(self, event):
        """Replay an event to rebuild state (no new events produced)."""
        handler = getattr(self, f"_apply_{camel_to_snake(type(event).__name__)}")
        handler(event)
        self.version += 1
```

---

## 7. Hexagonal Architecture (Ports & Adapters)

**Intent**: Isolate the domain core from infrastructure by defining port
interfaces (driven and driving) that adapters implement.

**Structure per bounded context**:

```
bounded_context/
  domain/
    entities.py    — Aggregate roots, value objects
    ports.py       — Port interfaces (Protocol / ABC)
    events.py      — Domain events
    value_objects.py
  application/
    services.py    — Use-case orchestration
    commands.py    — Command DTOs
    queries.py     — Query DTOs
    event_handlers.py — Event reaction handlers
  adapters/
    fenicsx_solver.py    — Driven adapter (FEM)
    mesh_repository.py   — Driven adapter (storage)
    results_storage.py   — Driven adapter (storage)
```

The domain layer has **zero dependencies** on infrastructure. Adapters are
injected into services at composition time (application startup / DI container).

---

## Pattern Summary

| Pattern | Purpose | Key Files |
|---------|---------|-----------|
| Strategy | Swappable solver algorithms | `domain/ports.py`, `adapters/fenicsx_solver.py` |
| Observer | Event-driven side effects | `shared/event_bus.py`, `application/event_handlers.py` |
| Repository | Persistence abstraction | `domain/ports.py` (all contexts) |
| Factory | Aggregate creation with events | `domain/entities.py` — `Simulation.create()` |
| CQRS | Separate read/write paths | `application/commands.py`, `application/queries.py` |
| Event Sourcing | Immutable event history | `shared/event_store.py`, `domain/events.py` |
| Hexagonal | Port/adapter isolation | All `domain/`, `adapters/` directories |
