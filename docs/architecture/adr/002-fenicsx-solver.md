# ADR 002: FEniCSx as Primary FEM Solver

## Status

**Accepted** - 2026-03-21

## Context

The Poroelasticidade-3D platform requires a Finite Element Method (FEM) solver capable of:

- Solving Biot's 3D poroelasticity equations (coupled displacement-pressure system)
- Handling mixed finite element formulations for inf-sup stability
- Supporting unstructured tetrahedral meshes from Gmsh
- Parallel execution via MPI for large-scale problems (millions of DOFs)
- Python API for integration with the ML surrogate pipeline
- Active community and long-term maintenance

The governing equations are Biot's consolidation equations:

```
-div(sigma'(u)) + alpha * grad(p) = f       (momentum balance)
alpha * div(du/dt) + (1/M) * dp/dt - div(k/mu * grad(p)) = g   (mass balance)
```

Where `u` is displacement, `p` is pore pressure, `alpha` is Biot's coefficient, `M` is Biot's modulus, `k` is permeability, and `mu` is fluid viscosity.

The solver must support **Taylor-Hood P2-P1 elements** (quadratic displacement, linear pressure) to satisfy the inf-sup (LBB) condition without requiring pressure stabilization.

## Decision

We adopt **FEniCSx / DOLFINx** as the primary FEM solver with the following configuration:

- **Element pair**: Taylor-Hood P2-P1 (quadratic Lagrange for displacement, linear Lagrange for pressure)
- **Time integration**: Implicit Backward Euler for unconditional stability
- **Linear algebra**: PETSc with MUMPS direct solver for moderate problems, iterative (GMRES + block preconditioner) for large-scale
- **Mesh format**: Gmsh `.msh` -> DOLFINx via `gmshio`
- **Output format**: XDMF/HDF5 for time series, VTK for ParaView compatibility
- **Parallelism**: MPI via `mpi4py`, domain decomposition handled by PETSc

### Integration with hexagonal architecture

FEniCSx is wrapped in a `FEniCSxSolverAdapter` that implements the `SolverPort` interface:

```python
class SolverPort(Protocol):
    def solve(self, config: SimulationConfig) -> SimulationResult: ...
    def solve_timestep(self, state: SolverState, dt: float) -> SolverState: ...
    def get_fields(self, state: SolverState) -> dict[str, np.ndarray]: ...
```

## Alternatives Considered

### deal.II

- **Pros**: Mature C++ FEM library, excellent documentation, adaptive mesh refinement (AMR) built-in, large user community.
- **Cons**: C++ only (Python bindings limited), much steeper integration curve for ML pipeline, no native mixed element support as clean as FEniCSx's UFL.
- **Verdict**: Rejected as primary solver. May be added as alternative adapter in the future for AMR-heavy problems.

### Custom C++ Solver

- **Pros**: Full control over implementation, potential for maximum performance.
- **Cons**: Enormous development effort (years of work), maintenance burden, reinventing well-solved problems (mesh I/O, linear algebra, parallelism).
- **Verdict**: Rejected. Not justified given the maturity of existing frameworks.

### Julia (Gridap.jl / Ferrite.jl)

- **Pros**: Modern language with good performance, growing scientific computing ecosystem, clean syntax for variational forms.
- **Cons**: Smaller ecosystem for poroelasticity specifically, less mature than FEniCSx for mixed formulations, adds a third language to the stack (Python + TypeScript + Julia), JIT compilation latency.
- **Verdict**: Rejected. The additional language complexity is not justified, and FEniCSx's Python API integrates naturally with the ML surrogate pipeline.

## Consequences

### Positive

- **Proven solver**: FEniCSx is the standard reference for FEM in Python, with decades of development (legacy FEniCS + new FEniCSx).
- **UFL expressiveness**: The Unified Form Language allows expressing Biot's equations almost exactly as written mathematically.
- **ML pipeline integration**: Python API enables direct data extraction for training surrogate models (field snapshots as NumPy arrays).
- **Docker support**: Official FEniCSx Docker images simplify deployment and CI/CD.
- **Community**: Active development, regular releases, extensive documentation and tutorials for poroelasticity.

### Negative

- **Heavy dependency**: FEniCSx requires PETSc, SLEPc, and MPI, making local development setup non-trivial (mitigated by Docker).
- **Python performance ceiling**: Although FEniCSx's core is C++, the Python layer adds overhead for very tight loops (mitigated by compiled kernels via FFCx).
- **Version coupling**: FEniCSx API has changed significantly from legacy FEniCS; must track upstream API changes.
- **Single-node scaling limit**: For problems exceeding single-node memory, requires HPC cluster setup with MPI across nodes.

## References

- Baratta et al., "DOLFINx: The next generation FEniCS problem solving environment" (2023)
- Biot, M.A., "General Theory of Three-Dimensional Consolidation" (1941)
- Taylor-Hood elements: Taylor & Hood (1973), stable mixed element pair
