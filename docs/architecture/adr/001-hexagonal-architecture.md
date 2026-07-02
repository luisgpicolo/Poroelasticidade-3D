# ADR 001: Hexagonal Architecture

## Status

**Accepted** - 2026-03-21

## Context

The Poroelasticidade-3D platform needs to support multiple computational backends (FEniCSx for high-fidelity FEM, neural operator surrogates for real-time inference), multiple interfaces (REST API, CLI, future gRPC), and multiple storage backends (PostgreSQL, MinIO, Redis). The development team needs:

- **Testability**: Domain logic must be testable without installing heavy dependencies like FEniCSx (which requires PETSc, MPI, and specific C++ libraries).
- **Swappable solver backends**: The ability to replace FEniCSx with deal.II or a custom solver without rewriting business logic.
- **Clean domain boundaries**: Clear separation between poroelasticity domain concepts (meshes, materials, boundary conditions, solver configurations) and infrastructure concerns (databases, message brokers, file storage).
- **Surrogate transparency**: The system should seamlessly switch between a full FEM solve and a surrogate ML inference using the same interface.

A layered architecture was considered but rejected because it creates a rigid dependency chain that makes it difficult to swap infrastructure components independently.

## Decision

We adopt **Hexagonal Architecture (Ports & Adapters)** as the primary architectural pattern, applied per bounded context (Simulation, Visualization, Analytics, User Management).

### Structure per bounded context

```
context/
  domain/
    entities/          # Core domain objects (Simulation, Mesh, Material)
    value_objects/     # Immutable domain values (Pressure, Displacement)
    services/          # Domain services (validation, orchestration)
    ports/
      inbound/         # Use case interfaces (CreateSimulation, RunSolver)
      outbound/        # Repository & service interfaces (SolverPort, MeshRepo)
  application/
    use_cases/         # Use case implementations orchestrating domain
    dto/               # Data transfer objects for boundary crossing
  adapters/
    inbound/
      rest/            # FastAPI route handlers
      cli/             # Typer CLI commands
    outbound/
      fenicsx/         # FEniCSx solver adapter
      deepxde/         # DeepXDE/PyTorch surrogate adapter
      postgres/        # SQLAlchemy repository implementations
      minio/           # MinIO file storage adapter
      broker/          # Redis (Celery) message broker adapter
```

### Key rules

1. **Dependency Rule**: Dependencies point inward. Domain has zero external imports. Adapters depend on domain, never the reverse.
2. **Port Definition**: Ports are Python `Protocol` classes (structural subtyping) defined in the domain layer.
3. **Adapter Registration**: Adapters are wired via dependency injection at application startup using `dependency-injector` or manual composition root.
4. **No ORM in Domain**: Domain entities are plain Python dataclasses. SQLAlchemy models exist only in outbound adapters and are mapped to/from domain entities.

## Consequences

### Positive

- **Testability**: Domain logic can be unit-tested with in-memory fakes, no FEniCSx or database required.
- **Solver swappability**: Replacing FEniCSx with deal.II (via C++ bindings) requires only a new outbound adapter implementing `SolverPort`.
- **Surrogate transparency**: Both `FEniCSxSolverAdapter` and `FNOSurrogateAdapter` implement the same `SolverPort`, allowing seamless switching.
- **Independent deployability**: Each bounded context can evolve independently with clear interface contracts.
- **Framework independence**: FastAPI is an adapter detail; migrating to another framework affects only inbound adapters.

### Negative

- **Initial boilerplate**: More files and indirection compared to a simple layered approach.
- **Learning curve**: Contributors must understand ports/adapters pattern and dependency inversion.
- **Mapping overhead**: Domain entities must be mapped to/from DTOs and ORM models at adapter boundaries.
- **Over-engineering risk**: For simple CRUD contexts (e.g., User Management), full hexagonal may be heavier than needed. Pragmatic simplification is allowed for these contexts.

## References

- Alistair Cockburn, "Hexagonal Architecture" (2005)
- Vaughn Vernon, "Implementing Domain-Driven Design" (2013)
- Netflix Hexagonal Architecture at scale
