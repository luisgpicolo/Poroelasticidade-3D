# Event Storming — Poroelasticidade-3D

This document captures the results of the Event Storming process for the
Poroelasticidade-3D system. It maps Commands, Domain Events, Aggregates,
Policies (reactions), and Read Models across all bounded contexts.

---

## Context Map

```mermaid
graph LR
    subgraph Simulation["Simulation Context"]
        SIM_AGG["Simulation\n(Aggregate Root)"]
    end

    subgraph Analytics["Analytics Context"]
        SURR_AGG["SurrogateModel\n(Aggregate)"]
        SENS["SensitivityAnalysis"]
        OPT["Optimization"]
    end

    subgraph Visualization["Visualization Context"]
        VIS["SceneConfig\n+ Export"]
    end

    subgraph UserMgmt["User Management Context"]
        USER_AGG["User\n(Aggregate)"]
        PROJ["Project"]
    end

    subgraph SharedKernel["Shared Kernel"]
        ES["Event Store"]
        EB["Event Bus"]
    end

    Simulation -->|"SimulationCompleted\n(Published Language)"| Analytics
    Simulation -->|"SimulationCompleted\n(Conformist)"| Visualization
    Simulation -->|"SimulationCompleted"| UserMgmt
    Analytics -->|"SurrogateTrainingCompleted"| Simulation
    SharedKernel -.->|"Infrastructure"| Simulation
    SharedKernel -.->|"Infrastructure"| Analytics
    SharedKernel -.->|"Infrastructure"| Visualization
    SharedKernel -.->|"Infrastructure"| UserMgmt
```

### Bounded Context Relationships

| Upstream | Downstream | Relationship |
|----------|-----------|--------------|
| Simulation | Analytics | Published Language — Simulation emits `SimulationCompleted` events consumed by Analytics to collect training data |
| Simulation | Visualization | Conformist — Visualization reads simulation results as-is |
| Simulation | User Management | Published Language — Completion events update user statistics |
| Analytics | Simulation | (Informational) — Training completion events can trigger follow-up simulations |

---

## Simulation Bounded Context

### Commands

| Command | Issuer | Description |
|---------|--------|-------------|
| `CreateSimulationCommand` | User / API | Create a new simulation with configuration |
| `RunSimulationCommand` | User / Celery | Start executing a pending simulation |
| `CancelSimulationCommand` | User / API | Cancel a running or pending simulation |

### Domain Events

```mermaid
timeline
    title Simulation Lifecycle Events
    PENDING : SimulationCreated
    MESHING : MeshGenerated
            : BoundaryConditionsApplied
    RUNNING : SimulationStarted
            : SolverStepCompleted (per step)
            : SimulationProgressUpdated (periodic)
    COMPLETED : SimulationCompleted
    FAILED : SimulationFailed
    CANCELLED : SimulationCancelled
```

| Event | Trigger | Data |
|-------|---------|------|
| `SimulationCreated` | `CreateSimulationCommand` | simulation_id, config, user_id |
| `SimulationStarted` | `RunSimulationCommand` | simulation_id, solver_type |
| `MeshGenerated` | Solver adapter | simulation_id, element_type, num_elements, num_nodes |
| `BoundaryConditionsApplied` | Solver adapter | simulation_id, conditions |
| `SolverStepCompleted` | Each converged time step | simulation_id, step, time, residual_norm |
| `SimulationProgressUpdated` | Periodic during solve | simulation_id, step, total_steps, convergence_info |
| `SimulationCompleted` | All steps converged | simulation_id, elapsed_seconds, result_summary |
| `SimulationFailed` | Solver error | simulation_id, error_message, step |
| `SimulationCancelled` | `CancelSimulationCommand` | simulation_id, user_id, reason |

### Aggregate: Simulation

```mermaid
stateDiagram-v2
    [*] --> PENDING : SimulationCreated
    PENDING --> MESHING : mark_meshing()
    MESHING --> RUNNING : SimulationStarted
    RUNNING --> RUNNING : SolverStepCompleted
    RUNNING --> COMPLETED : SimulationCompleted
    RUNNING --> FAILED : SimulationFailed
    RUNNING --> CANCELLED : SimulationCancelled
    PENDING --> CANCELLED : SimulationCancelled
    MESHING --> FAILED : SimulationFailed
```

### Policies (Reactions)

| When | Then | Handler |
|------|------|---------|
| `SimulationCompleted` | Collect surrogate training data | `on_simulation_completed_collect_data` |
| `SimulationCompleted` | Update user statistics | `on_simulation_completed_update_stats` |
| `SimulationCompleted` | Send WebSocket notification | `on_simulation_completed_notify` |
| `SimulationFailed` | Send failure notification | `on_simulation_failed_notify` |

### Read Models

| Read Model | Source Events | Query |
|-----------|---------------|-------|
| Simulation list | `SimulationCreated`, status changes | `ListSimulationsQuery` |
| Simulation detail | All simulation events | `GetSimulationQuery` |
| Simulation results | `SolverStepCompleted` | `GetSimulationResultsQuery` |

---

## Analytics Bounded Context

### Commands

| Command | Issuer | Description |
|---------|--------|-------------|
| Train FNO | User / API | Train a Fourier Neural Operator surrogate |
| Train PINN | User / API | Train a Physics-Informed Neural Network |
| Run Sobol Analysis | User / API | Perform Sobol sensitivity analysis |
| Run NSGA-II | User / API | Run multi-objective optimisation |
| Predict | User / API | Run surrogate inference |

### Domain Events

| Event | Trigger | Data |
|-------|---------|------|
| `SurrogateTrainingStarted` | Training command | model_id, model_type, hyperparameters |
| `SurrogateTrainingCompleted` | Training converged | model_id, metrics, elapsed |
| `SurrogateTrainingFailed` | Training error | model_id, error |
| `SensitivityAnalysisCompleted` | Sobol/Morris finished | analysis_id, sobol_indices |
| `OptimizationCompleted` | NSGA-II / BO finished | optimization_id, pareto_front, hypervolume |
| `PredictionMade` | Inference executed | model_id, input_params, output_fields, inference_time |

### Policies (Reactions)

| When | Then | Handler |
|------|------|---------|
| `SurrogateTrainingCompleted` | Register model in registry | `on_surrogate_trained_update_registry` |
| `OptimizationCompleted` | Generate optimisation report | `on_optimization_completed_report` |
| `SimulationCompleted` (from Simulation context) | Store results as training data | `on_simulation_completed_collect_data` |

---

## Hotspots

```mermaid
graph TD
    H1["🔥 Solver Convergence Failure"]
    H2["🔥 Large Mesh Memory Pressure"]
    H3["🔥 Training Data Volume"]
    H4["🔥 Concurrent Simulation Access"]
    H5["🔥 Event Store Growth"]

    H1 -->|"Mitigation"| M1["Adaptive time-stepping\n+ fallback solvers"]
    H2 -->|"Mitigation"| M2["Mesh partitioning\n+ streaming results"]
    H3 -->|"Mitigation"| M3["Lazy loading\n+ dataset versioning"]
    H4 -->|"Mitigation"| M4["Optimistic concurrency\nin Event Store"]
    H5 -->|"Mitigation"| M5["Event archival\n+ snapshot aggregates"]
```

1. **Solver convergence failure**: The FEM solver may fail to converge for extreme material parameters. Mitigation: adaptive time-stepping and solver strategy fallback.

2. **Large mesh memory pressure**: High mesh refinement levels can exhaust memory. Mitigation: stream results per step, use HDF5 chunked storage.

3. **Training data volume**: Thousands of simulation results create large datasets. Mitigation: lazy loading via MinIO/S3, dataset versioning.

4. **Concurrent simulation access**: Multiple users modifying simulations simultaneously. Mitigation: optimistic concurrency control in the Event Store via aggregate version.

5. **Event store growth**: High-frequency `SolverStepCompleted` events can generate millions of rows. Mitigation: periodic snapshotting and archival of old events.

---

## Event Flow — End-to-End

```mermaid
sequenceDiagram
    participant U as User
    participant API as API Gateway
    participant SIM as Simulation Service
    participant ES as Event Store
    participant EB as Event Bus
    participant AN as Analytics Service
    participant WS as WebSocket

    U->>API: POST /simulations
    API->>SIM: CreateSimulationCommand
    SIM->>ES: Append SimulationCreated
    SIM->>EB: Publish SimulationCreated

    U->>API: POST /simulations/{id}/run
    API->>SIM: RunSimulationCommand
    SIM->>ES: Append SimulationStarted
    SIM->>EB: Publish SimulationStarted

    loop Each time step
        SIM->>ES: Append SolverStepCompleted
        SIM->>EB: Publish SimulationProgressUpdated
        EB->>WS: Forward progress to client
    end

    SIM->>ES: Append SimulationCompleted
    SIM->>EB: Publish SimulationCompleted
    EB->>AN: on_simulation_completed → collect training data
    EB->>WS: Notify user of completion
```
