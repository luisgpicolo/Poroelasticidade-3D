# ADR 007: Domain Events and Event Store

## Status

**Accepted** - 2026-03-29

## Context

The Poroelasticidade-3D platform has several cross-cutting concerns that require coordination between bounded contexts without tight coupling:

- **Simulation lifecycle**: When a simulation completes, multiple downstream actions must occur: results are indexed for visualization, data is collected for surrogate training, notifications are sent to the user, and metrics are updated.
- **Audit trail**: For an academic platform, every state change must be traceable -- who started a simulation, when it completed, what parameters were used, and what results were produced.
- **Temporal queries**: Users need to answer questions like "What was the state of this simulation before the last parameter change?" or "Show me the convergence history over the past 30 runs."
- **Decoupled integration**: The Simulation bounded context should not directly depend on Visualization, Analytics, or User Management when publishing state changes.

The current architecture uses direct service calls and Celery over Redis for async task dispatch, but lacks a structured event model for domain-level state changes.

## Decision

We adopt **Domain Events** as the primary mechanism for inter-context communication, with an **Event Store** for persistence and audit. This is a partial event sourcing approach -- we store domain events alongside the current state (not pure event sourcing where state is derived solely from events).

### Domain Event Design

All domain events follow a common envelope:

```python
@dataclass(frozen=True)
class DomainEvent:
    event_id: UUID
    event_type: str
    aggregate_id: UUID
    aggregate_type: str
    occurred_at: datetime
    version: int
    payload: dict[str, Any]
    metadata: dict[str, Any]  # user_id, correlation_id, causation_id
```

### Event Catalog

#### Simulation Context

| Event | Trigger | Payload |
|-------|---------|---------|
| `SimulationCreated` | User creates simulation | name, mesh_id, material, solver_type |
| `SimulationConfigured` | Parameters updated | changed_parameters |
| `SimulationQueued` | Submitted for execution | queue_name, priority |
| `SimulationStarted` | Worker picks up task | worker_id, started_at |
| `SolverStepCompleted` | Each time step finishes | step, residual, converged |
| `SimulationCompleted` | All time steps done | total_time, final_residual |
| `SimulationFailed` | Solver diverges or error | error_type, error_message, last_step |
| `SimulationCancelled` | User cancels | cancelled_by, reason |
| `MeshGenerated` | Gmsh produces mesh | num_elements, num_nodes, element_type |
| `MeshImported` | User uploads mesh | file_path, format, size_bytes |
| `ResultsExported` | Results exported to VTK/XDMF | format, file_path |

#### Surrogate Context

| Event | Trigger | Payload |
|-------|---------|---------|
| `SurrogateTrainingStarted` | Training job begins | model_type, hyperparameters, dataset_version |
| `SurrogateEpochCompleted` | Each training epoch | epoch, train_loss, val_loss |
| `SurrogateTrainingCompleted` | Training finishes | final_loss, benchmark_results |
| `SurrogateDeployed` | Model promoted to production | model_version, endpoint |
| `SurrogateInferenceCompleted` | Inference request served | latency_ms, uncertainty |

#### Analytics Context

| Event | Trigger | Payload |
|-------|---------|---------|
| `SensitivityAnalysisStarted` | SA job begins | method, parameters, num_samples |
| `SensitivityAnalysisCompleted` | SA finishes | sobol_indices |
| `OptimizationStarted` | Optimization begins | method, objectives, constraints |
| `OptimizationIterationCompleted` | Each iteration | trial_number, objective_values |
| `ParetoFrontUpdated` | New non-dominated solution found | front_size, new_solution |

### Event Store Implementation

Events are persisted in a PostgreSQL table with append-only semantics:

```sql
CREATE TABLE domain_events (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type      VARCHAR(255) NOT NULL,
    aggregate_id    UUID NOT NULL,
    aggregate_type  VARCHAR(100) NOT NULL,
    version         INTEGER NOT NULL,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload         JSONB NOT NULL,
    metadata        JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT unique_aggregate_version
        UNIQUE (aggregate_id, version)
);

CREATE INDEX idx_events_aggregate ON domain_events (aggregate_id, version);
CREATE INDEX idx_events_type ON domain_events (event_type, occurred_at);
```

### Event Dispatch Architecture

```
Aggregate (e.g., Simulation)
        |
        | raises DomainEvent
        v
    Event Store (PostgreSQL)
        |
        | publish to message broker
        v
    Redis Pub/Sub (fanout)
        |
        +---> Visualization Context (subscribes to SimulationCompleted)
        +---> Analytics Context (subscribes to SimulationCompleted)
        +---> Notification Service (subscribes to SimulationFailed)
        +---> ML Pipeline (subscribes to SimulationCompleted)
        +---> WebSocket Manager (subscribes to SolverStepCompleted)
```

### Policies (Event Reactions)

| When | Then | Context |
|------|------|---------|
| SimulationCompleted | Collect data for surrogate training dataset | Analytics |
| SimulationCompleted | Index results for visualization | Visualization |
| SimulationFailed | Send notification to user | User Management |
| SurrogateTrainingCompleted | Run benchmark validation suite | Analytics |
| SurrogateTrainingCompleted + benchmarks pass | Promote model to staging | Surrogate |
| ParetoFrontUpdated | Update dashboard metrics | Visualization |

## Alternatives Considered

### Pure Event Sourcing

- **Pros**: Complete audit trail, temporal queries, ability to rebuild state from events, natural fit for CQRS.
- **Cons**: Significant complexity increase (event replay, snapshots, eventual consistency everywhere), steep learning curve, harder to debug, schema evolution challenges.
- **Verdict**: Rejected as full approach. The computational domain (FEM solver state, ML model weights) is not well-suited to event replay. A hybrid approach (state + events) provides auditability without the full complexity.

### Change Data Capture (CDC) via Debezium

- **Pros**: Automatic event generation from database changes, no code changes needed for event production.
- **Cons**: Events are infrastructure-level (row changes), not domain-level (business events); requires additional infrastructure (Kafka Connect, Debezium); loses domain semantics.
- **Verdict**: Rejected. Domain events with explicit business semantics are more valuable than generic CDC events for this use case.

### Direct Service Calls (Status Quo)

- **Pros**: Simple, synchronous, easy to understand and debug.
- **Cons**: Tight coupling between contexts, cascading failures, no audit trail, difficult to add new subscribers.
- **Verdict**: Rejected for cross-context communication. Retained within a bounded context for synchronous operations.

## Consequences

### Positive

- **Decoupled contexts**: Bounded contexts communicate via events, not direct calls. Adding a new subscriber (e.g., a reporting service) requires no changes to the publisher.
- **Audit trail**: Every state change is recorded with timestamp, user, and full payload. Critical for academic reproducibility.
- **Temporal queries**: "Show me all simulations that failed in the last week" or "What parameters did this simulation have before the last update?" are trivial to answer.
- **Reactive architecture**: Policies (event reactions) enable automatic workflows like data collection for surrogate training.
- **WebSocket integration**: `SolverStepCompleted` events naturally feed the WebSocket streaming (ADR-004).

### Negative

- **Eventual consistency**: Consumers process events asynchronously; there is a window where read models may be stale.
- **Event schema evolution**: Changing event payloads requires backward-compatible evolution strategies (versioned events, upcasting).
- **Debugging complexity**: Tracing a user action through multiple event-driven reactions requires correlation IDs and distributed tracing.
- **Storage growth**: The event store grows monotonically. Requires archival/compaction strategy for long-running deployments.

## References

- Vaughn Vernon, "Implementing Domain-Driven Design" -- Chapter on Domain Events (2013)
- Martin Fowler, "Event Sourcing" pattern: https://martinfowler.com/eaaDev/EventSourcing.html
- Greg Young, "CQRS and Event Sourcing" (2010)
