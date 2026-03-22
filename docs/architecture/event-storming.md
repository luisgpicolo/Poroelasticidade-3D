# Event Storming Documentation

## Overview

This document captures the results of the Event Storming workshop for the Poroelasticidade-3D platform. Event Storming is a collaborative domain discovery technique that maps the flow of domain events, commands, aggregates, policies, and read models across the system.

The platform solves 3D poroelasticity problems using Biot's equations, combining high-fidelity FEM simulations (FEniCSx) with ML surrogate models (FNO, PINNs) for interactive exploration.

---

## Event Flow Diagram

```mermaid
flowchart LR
    subgraph Commands["Commands (User Actions)"]
        C1[CreateSimulation]
        C2[StartSimulation]
        C3[StopSimulation]
        C4[TrainSurrogate]
        C5[RunSensitivity]
        C6[RunOptimization]
        C7[UploadMesh]
        C8[ExportResults]
        C9[ConfigureParameters]
    end

    subgraph Aggregates["Aggregates"]
        A1[Simulation]
        A2[SurrogateModel]
        A3[SensitivityAnalysis]
        A4[Optimization]
        A5[Mesh]
    end

    subgraph Events["Domain Events"]
        E1[SimulationCreated]
        E2[SimulationQueued]
        E3[SimulationStarted]
        E4[MeshGenerated]
        E5[SolverStepCompleted]
        E6[SimulationCompleted]
        E7[SimulationFailed]
        E8[SimulationCancelled]
        E9[SurrogateTrainingStarted]
        E10[SurrogateTrainingCompleted]
        E11[SurrogateDeployed]
        E12[SensitivityAnalysisCompleted]
        E13[ParetoFrontUpdated]
        E14[ResultsExported]
    end

    C1 --> A1 --> E1
    C2 --> A1 --> E2
    E2 --> E3
    E3 --> E4
    E4 --> E5
    E5 --> E6
    E5 --> E7
    C3 --> A1 --> E8
    C4 --> A2 --> E9
    E9 --> E10
    E10 --> E11
    C5 --> A3 --> E12
    C6 --> A4 --> E13
    C8 --> A1 --> E14
```

---

## Commands (User Actions)

Commands represent intentions from users or external systems to change the state of the domain.

| Command | Actor | Description | Preconditions |
|---------|-------|-------------|---------------|
| **CreateSimulation** | Researcher / Engineer | Creates a new simulation configuration with mesh, material properties, boundary conditions, and solver selection | Valid mesh uploaded, valid material parameters |
| **ConfigureParameters** | Researcher | Updates simulation parameters (material properties, BCs, time stepping) before execution | Simulation in `Draft` or `Configured` state |
| **UploadMesh** | Researcher / Engineer | Uploads a 3D mesh file (Gmsh `.msh` format) for use in simulations | Valid mesh file, supported format |
| **StartSimulation** | Researcher / Engineer | Submits a configured simulation for asynchronous execution | Simulation fully configured, resources available |
| **StopSimulation** | Researcher / Engineer | Cancels a running simulation | Simulation in `Running` state |
| **ExportResults** | Researcher / Engineer | Exports simulation results to VTK, XDMF, or CSV format | Simulation in `Completed` state |
| **TrainSurrogate** | Researcher / Admin | Initiates training of a surrogate model (FNO or PINN) from collected simulation data | Sufficient training data (minimum 100 simulations), GPU available |
| **RunSensitivity** | Researcher | Launches a sensitivity analysis (Sobol indices) over a parameter range | Base simulation defined, parameter ranges specified |
| **RunOptimization** | Engineer | Starts a multi-objective optimization study | Objectives defined, parameter bounds set, solver or surrogate selected |

---

## Domain Events

Domain events are facts that have occurred in the system. They are immutable and stored in the event store (ADR-007).

### Simulation Lifecycle Events

```mermaid
stateDiagram-v2
    [*] --> Draft: SimulationCreated
    Draft --> Configured: SimulationConfigured
    Configured --> Queued: SimulationQueued
    Queued --> Running: SimulationStarted
    Running --> Running: SolverStepCompleted
    Running --> Completed: SimulationCompleted
    Running --> Failed: SimulationFailed
    Running --> Cancelled: SimulationCancelled
    Queued --> Cancelled: SimulationCancelled
    Completed --> [*]
    Failed --> [*]
    Cancelled --> [*]
```

| Event | Aggregate | Trigger | Key Payload Fields |
|-------|-----------|---------|-------------------|
| **SimulationCreated** | Simulation | CreateSimulation command | `simulation_id`, `name`, `mesh_id`, `material`, `solver_type` |
| **SimulationConfigured** | Simulation | ConfigureParameters command | `simulation_id`, `changed_parameters`, `boundary_conditions` |
| **SimulationQueued** | Simulation | StartSimulation command | `simulation_id`, `queue_name`, `priority`, `estimated_duration` |
| **SimulationStarted** | Simulation | Worker picks up task | `simulation_id`, `worker_id`, `started_at` |
| **MeshGenerated** | Mesh | Gmsh produces mesh | `mesh_id`, `num_elements`, `num_nodes`, `element_type`, `bounding_box` |
| **MeshImported** | Mesh | User uploads mesh | `mesh_id`, `file_path`, `format`, `size_bytes` |
| **SolverStepCompleted** | Simulation | Each time step finishes | `simulation_id`, `step`, `time`, `residual_norm`, `iterations`, `converged` |
| **SimulationCompleted** | Simulation | All time steps done | `simulation_id`, `total_steps`, `total_time_seconds`, `final_residual`, `result_path` |
| **SimulationFailed** | Simulation | Solver diverges or error | `simulation_id`, `error_type`, `error_message`, `last_successful_step` |
| **SimulationCancelled** | Simulation | User cancels | `simulation_id`, `cancelled_by`, `reason`, `last_step` |
| **ResultsExported** | Simulation | Export command | `simulation_id`, `format`, `file_path`, `size_bytes` |

### Surrogate Model Events

```mermaid
stateDiagram-v2
    [*] --> Collecting: DataCollectionStarted
    Collecting --> Training: SurrogateTrainingStarted
    Training --> Training: SurrogateEpochCompleted
    Training --> Trained: SurrogateTrainingCompleted
    Trained --> Validating: BenchmarkValidationStarted
    Validating --> Staging: SurrogatePromotedToStaging
    Staging --> Production: SurrogateDeployed
    Training --> Failed: SurrogateTrainingFailed
```

| Event | Aggregate | Key Payload Fields |
|-------|-----------|-------------------|
| **DataCollectionStarted** | SurrogateModel | `model_id`, `target_dataset_size`, `parameter_ranges` |
| **SurrogateTrainingStarted** | SurrogateModel | `model_id`, `model_type` (FNO/PINN), `hyperparameters`, `dataset_version` |
| **SurrogateEpochCompleted** | SurrogateModel | `model_id`, `epoch`, `train_loss`, `val_loss`, `learning_rate` |
| **SurrogateTrainingCompleted** | SurrogateModel | `model_id`, `final_train_loss`, `final_val_loss`, `total_epochs`, `training_time` |
| **SurrogateTrainingFailed** | SurrogateModel | `model_id`, `error`, `last_epoch` |
| **BenchmarkValidationStarted** | SurrogateModel | `model_id`, `benchmarks` (Terzaghi, Mandel, Cryer) |
| **SurrogatePromotedToStaging** | SurrogateModel | `model_id`, `benchmark_results`, `approved_by` |
| **SurrogateDeployed** | SurrogateModel | `model_id`, `version`, `endpoint`, `deployed_at` |
| **SurrogateInferenceCompleted** | SurrogateModel | `model_id`, `latency_ms`, `uncertainty`, `input_parameters` |

### Analytics Events

| Event | Aggregate | Key Payload Fields |
|-------|-----------|-------------------|
| **SensitivityAnalysisStarted** | SensitivityAnalysis | `analysis_id`, `method` (Sobol), `parameters`, `num_samples` |
| **SensitivityAnalysisCompleted** | SensitivityAnalysis | `analysis_id`, `sobol_indices` (S1, ST), `computation_time` |
| **OptimizationStarted** | Optimization | `study_id`, `method` (Optuna/DEAP/BoTorch), `objectives`, `constraints` |
| **OptimizationIterationCompleted** | Optimization | `study_id`, `trial_number`, `parameters`, `objective_values` |
| **ParetoFrontUpdated** | Optimization | `study_id`, `front_size`, `hypervolume`, `new_solutions` |
| **OptimizationCompleted** | Optimization | `study_id`, `total_trials`, `final_pareto_size`, `best_hypervolume` |

---

## Aggregates

Aggregates are consistency boundaries that process commands and emit events.

### Simulation Aggregate

```mermaid
classDiagram
    class Simulation {
        +UUID id
        +String name
        +SimulationStatus status
        +UUID mesh_id
        +Material material
        +List~BoundaryCondition~ boundary_conditions
        +SolverConfig solver_config
        +TimeSteppingConfig time_stepping
        +DateTime created_at
        +DateTime started_at
        +DateTime completed_at
        +create(config) SimulationCreated
        +configure(params) SimulationConfigured
        +start() SimulationQueued
        +recordStep(step_data) SolverStepCompleted
        +complete(results) SimulationCompleted
        +fail(error) SimulationFailed
        +cancel(reason) SimulationCancelled
    }

    class Material {
        +Float youngs_modulus_E
        +Float poisson_ratio_nu
        +Float permeability_k
        +Float biot_coefficient_alpha
        +Float biot_modulus_M
        +Float fluid_viscosity_mu
    }

    class SolverConfig {
        +String solver_type
        +String element_type
        +String linear_solver
        +String preconditioner
        +Float tolerance
        +Int max_iterations
    }

    Simulation --> Material
    Simulation --> SolverConfig
```

**Invariants:**
- A simulation cannot be started without a valid mesh and complete material properties
- Material properties must be physically valid (E > 0, 0 < nu < 0.5, k > 0, 0 < alpha <= 1)
- A running simulation can only transition to Completed, Failed, or Cancelled
- Solver step numbers must be monotonically increasing

### SurrogateModel Aggregate

```mermaid
classDiagram
    class SurrogateModel {
        +UUID id
        +String model_type
        +SurrogateStatus status
        +Hyperparameters hyperparameters
        +String dataset_version
        +TrainingMetrics metrics
        +BenchmarkResults benchmarks
        +startTraining(config) SurrogateTrainingStarted
        +recordEpoch(epoch_data) SurrogateEpochCompleted
        +completeTraining(results) SurrogateTrainingCompleted
        +validate(benchmarks) BenchmarkValidationStarted
        +promote() SurrogatePromotedToStaging
        +deploy() SurrogateDeployed
    }
```

**Invariants:**
- A surrogate cannot be deployed without passing all benchmark validations (Terzaghi L2 < 5%, Mandel L2 < 8%)
- Only one surrogate model version can be in Production status at a time per model type
- Training cannot start without a minimum dataset size (100 simulations)

### SensitivityAnalysis Aggregate

**Invariants:**
- Parameter ranges must be within physically valid bounds
- Minimum sample size depends on method: Sobol requires N * (2D + 2) samples where D is the number of parameters

### Optimization Aggregate

**Invariants:**
- At least two conflicting objectives must be defined for multi-objective optimization
- Parameter bounds must be specified for all decision variables
- Constraints must be evaluable for any parameter combination within bounds

---

## Policies (Event Reactions)

Policies define automated reactions to domain events. They represent the "when X happens, then Y" rules of the system.

```mermaid
flowchart TD
    subgraph Policies["Automated Policies"]
        P1["When SimulationCompleted<br/>then Collect data for surrogate training"]
        P2["When SimulationCompleted<br/>then Index results for visualization"]
        P3["When SimulationFailed<br/>then Notify user + log diagnostics"]
        P4["When SurrogateTrainingCompleted<br/>then Run benchmark validation"]
        P5["When benchmarks pass<br/>then Promote to staging"]
        P6["When ParetoFrontUpdated<br/>then Update dashboard metrics"]
        P7["When SolverStepCompleted<br/>then Stream progress via WebSocket"]
        P8["When dataset reaches threshold<br/>then Trigger surrogate retraining"]
    end

    E6[SimulationCompleted] --> P1
    E6 --> P2
    E7[SimulationFailed] --> P3
    E10[SurrogateTrainingCompleted] --> P4
    P4 -->|pass| P5
    E13[ParetoFrontUpdated] --> P6
    E5[SolverStepCompleted] --> P7
    P1 -->|threshold reached| P8
```

| Policy | Trigger Event | Action | Target Context |
|--------|--------------|--------|----------------|
| **Collect Training Data** | SimulationCompleted | Extract field snapshots, convert to Zarr, add to DVC-versioned dataset | Analytics / ML Pipeline |
| **Index for Visualization** | SimulationCompleted | Register result files (XDMF/HDF5) in visualization index, generate thumbnails | Visualization |
| **Notify on Failure** | SimulationFailed | Send notification (email/WebSocket) with error details and last successful step | User Management |
| **Run Benchmark Validation** | SurrogateTrainingCompleted | Execute Terzaghi, Mandel, and Cryer benchmarks against the trained model | Analytics |
| **Promote Surrogate** | Benchmark validation passes | Move model to staging in MLflow Model Registry | Surrogate / ML Pipeline |
| **Update Dashboard** | ParetoFrontUpdated | Refresh Pareto front visualization and hypervolume metrics in Grafana | Visualization |
| **Stream Progress** | SolverStepCompleted | Push convergence metrics and progress via WebSocket to connected clients | Visualization |
| **Auto-Retrain Surrogate** | Training dataset crosses size threshold (e.g., +100 new simulations) | Trigger Dagster pipeline to retrain FNO with expanded dataset | ML Pipeline |
| **Archive Old Results** | Simulation older than retention period | Move HDF5 files to cold storage (S3 Glacier), keep Zarr summary | Infrastructure |

---

## Read Models

Read models are denormalized projections of domain state optimized for specific query patterns. They are updated asynchronously from domain events.

### SimulationSummary

| Field | Source | Updated By |
|-------|--------|------------|
| `id` | SimulationCreated | Creation |
| `name` | SimulationCreated | Creation |
| `status` | Multiple events | SimulationStarted, Completed, Failed, Cancelled |
| `solver_type` | SimulationCreated | Creation |
| `progress_percent` | SolverStepCompleted | Each step |
| `total_steps` | SimulationStarted | Start |
| `elapsed_time` | SolverStepCompleted | Each step |
| `estimated_remaining` | SolverStepCompleted | Each step (computed) |
| `created_at` | SimulationCreated | Creation |
| `completed_at` | SimulationCompleted | Completion |
| `error_message` | SimulationFailed | Failure |

### DashboardMetrics

| Metric | Source Events | Aggregation |
|--------|--------------|-------------|
| Active simulations | SimulationStarted, SimulationCompleted | Count of Running status |
| Simulations today | SimulationCreated | Count per day |
| Mean completion time | SimulationCompleted | Rolling average |
| Failure rate | SimulationFailed, SimulationCompleted | Ratio over time window |
| Queue depth | SimulationQueued, SimulationStarted | Count of Queued status |
| Surrogate accuracy | SurrogateInferenceCompleted | Mean L2 error over last 100 |
| GPU utilization | Infrastructure metrics | Current utilization |

### ParetoFront

| Field | Source | Updated By |
|-------|--------|------------|
| `study_id` | OptimizationStarted | Creation |
| `solutions` | ParetoFrontUpdated | Each new non-dominated solution |
| `hypervolume` | ParetoFrontUpdated | Computed from front |
| `objective_names` | OptimizationStarted | Creation |
| `total_evaluations` | OptimizationIterationCompleted | Each iteration |
| `best_per_objective` | ParetoFrontUpdated | Computed from front |

---

## Hotspots

Hotspots are areas of the domain that require special attention due to risk, complexity, or performance concerns.

### 1. Solver Convergence Failures

```mermaid
flowchart TD
    H1[Solver Divergence] --> D1{Residual norm<br/>increasing?}
    D1 -->|Yes, >10 steps| A1[Reduce time step dt]
    D1 -->|Yes, >20 steps| A2[Switch to direct solver MUMPS]
    D1 -->|Oscillating| A3[Add numerical damping]
    A1 --> R1[Retry with smaller dt]
    A2 --> R2[Retry with MUMPS]
    A3 --> R3[Retry with damping]
    R1 -->|Still failing| A4[SimulationFailed event<br/>+ diagnostic report]
    R2 -->|Still failing| A4
    R3 -->|Still failing| A4
```

- **Risk**: FEM solvers can diverge for poorly conditioned problems (high contrast in permeability, near-incompressible materials with nu close to 0.5)
- **Mitigation**: Adaptive time stepping, automatic solver switching (GMRES to MUMPS), convergence monitoring with early warning via SolverStepCompleted events
- **Impact**: Failed simulations waste compute resources and block dependent workflows (sensitivity analysis, optimization)

### 2. Large Mesh Memory Pressure

```mermaid
flowchart TD
    H2[Large Mesh<br/>>1M DOFs] --> D2{Available<br/>memory?}
    D2 -->|< 16 GB| A5[Reject: mesh too large<br/>for available resources]
    D2 -->|16-64 GB| A6[Single-node solve<br/>with memory monitoring]
    D2 -->|> 64 GB| A7[MPI multi-node solve<br/>domain decomposition]
    A6 --> M1[Monitor RSS via OTel]
    M1 -->|RSS > 85%| A8[Warning: memory pressure]
    M1 -->|OOM Kill| A9[SimulationFailed<br/>+ suggest coarser mesh]
```

- **Risk**: 3D poroelasticity with Taylor-Hood P2-P1 elements generates large system matrices. A mesh with 1M nodes produces a system matrix requiring approximately 48 GB of RAM for a direct solver.
- **Mitigation**: Pre-flight memory estimation based on mesh size and solver type, Kubernetes resource limits (ADR-005), automatic rejection of meshes exceeding available resources.
- **Impact**: OOM kills crash the worker pod, losing all progress on a potentially long-running simulation.

### 3. Surrogate Out-of-Distribution Predictions

- **Risk**: FNO predictions degrade silently when input parameters fall outside the training distribution. Users may trust inaccurate predictions.
- **Mitigation**: MC Dropout uncertainty quantification (ADR-010), automatic fallback to FEM when uncertainty exceeds threshold, clear UI indicators of prediction confidence.

### 4. Event Store Growth

- **Risk**: High-frequency events (SolverStepCompleted emitted every time step, potentially thousands per simulation) can cause rapid event store growth.
- **Mitigation**: Event archival policy (move events older than 90 days to cold storage), aggregation of SolverStepCompleted events into summaries, configurable event granularity.

---

## External Systems Integration

```mermaid
flowchart LR
    subgraph External["External Systems"]
        Gmsh[Gmsh<br/>Mesh Generator]
        ParaView[ParaView<br/>Visualization]
        ORCID[ORCID<br/>Identity]
        S3[MinIO / S3<br/>Object Storage]
    end

    subgraph Platform["Poroelasticidade-3D"]
        Sim[Simulation Context]
        Viz[Visualization Context]
        User[User Management]
        Store[Storage Layer]
    end

    Gmsh -->|.msh files| Sim
    Sim -->|VTK/XDMF| ParaView
    Sim -->|HDF5/Zarr| Store
    Store -->|S3 API| S3
    ORCID -->|OAuth2| User
    Viz -->|Three.js| Browser[Browser]
```

---

## References

- Alberto Brandolini, "Introducing EventStorming" (2013)
- Vaughn Vernon, "Implementing Domain-Driven Design" (2013)
- ADR-007: Domain Events and Event Store
- ADR-004: WebSocket Streaming
