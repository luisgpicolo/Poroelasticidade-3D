# ADR 003: Machine Learning Surrogates for Real-Time Exploration

## Status

**Accepted** - 2026-03-21

## Context

High-fidelity FEM simulations using FEniCSx (ADR-002) provide accurate solutions to Biot's poroelasticity equations but are computationally expensive:

- A single 3D simulation with ~500K DOFs takes 10-60 minutes depending on time steps and mesh refinement.
- Parametric studies requiring hundreds of simulations (varying permeability, Biot coefficient, loading conditions) become prohibitively expensive.
- Interactive exploration (real-time parameter sliders in the frontend) requires inference times under 100ms.

The platform needs a **1000x speedup** for interactive scenarios while maintaining physically meaningful predictions. The surrogate must:

1. Generalize across parameter ranges (not just interpolate training points)
2. Respect physical constraints (conservation laws, boundary conditions)
3. Provide uncertainty estimates to flag out-of-distribution inputs
4. Be trainable from FEniCSx simulation snapshots

## Decision

We adopt a **hybrid surrogate strategy** with two complementary approaches:

### 1. Fourier Neural Operator (FNO) - Primary Surrogate

- **Role**: Fast parametric inference for real-time exploration
- **Architecture**: 3D FNO with spectral convolution layers
- **Input**: Parameter vector (material properties, BCs) + spatial coordinates
- **Output**: Full displacement and pressure fields on the mesh
- **Target latency**: < 50ms per inference on GPU
- **Framework**: PyTorch with custom FNO implementation

### 2. Physics-Informed Neural Networks (PINNs) - Physics Encoding

- **Role**: Enforce Biot's equations as soft constraints during training, enable extrapolation beyond training data
- **Architecture**: Modified MLP with hard boundary condition enforcement
- **Loss function**: Data loss + PDE residual loss (momentum + mass balance)
- **Framework**: DeepXDE (built on PyTorch backend)
- **Use case**: Fine-tuning FNO predictions, uncertainty quantification, scenarios with limited training data

### Training Pipeline

```
FEniCSx Simulations (offline)
        |
        v
  Training Dataset
  (parameter, field) pairs
        |
        +---> FNO Training (data-driven, fast)
        |
        +---> PINN Training (physics-constrained, accurate)
        |
        v
  Surrogate Ensemble
        |
        v
  Real-time Inference API
```

### Integration with Hexagonal Architecture

Both surrogates implement the same `SolverPort` interface as FEniCSx (ADR-001), enabling transparent switching:

```python
class FNOSurrogateAdapter(SolverPort):
    """Fast inference via pre-trained FNO model."""
    def solve(self, config: SimulationConfig) -> SimulationResult: ...

class PINNSurrogateAdapter(SolverPort):
    """Physics-constrained inference via PINN."""
    def solve(self, config: SimulationConfig) -> SimulationResult: ...
```

The application layer selects the appropriate adapter based on user preference and required accuracy.

## Alternatives Considered

### POD-TPWL (Proper Orthogonal Decomposition + Trajectory Piecewise Linearization)

- **Pros**: Well-established reduced-order model technique, mathematically grounded, interpretable, no training data hunger.
- **Cons**: Limited to linear/weakly nonlinear regimes, poor generalization for large parameter variations, requires re-computation of POD basis for new parameter ranges.
- **Verdict**: Retained as complementary technique for linear consolidation cases, but insufficient as sole surrogate for nonlinear scenarios.

### Gaussian Process Regression (GPR)

- **Pros**: Natural uncertainty quantification, works well with small datasets, Bayesian framework.
- **Cons**: Scales as O(n^3) with training data size, impractical for high-dimensional field outputs (millions of DOFs), memory-intensive.
- **Verdict**: Rejected for full-field predictions. May be used for scalar QoI (quantities of interest) like maximum settlement or consolidation time.

## Consequences

### Positive

- **1000x speedup**: FNO inference achieves ~10-50ms vs. 10-60 minutes for FEM, enabling interactive exploration.
- **Physics consistency**: PINNs enforce Biot's equations, reducing unphysical artifacts in predictions.
- **Graceful degradation**: If surrogate uncertainty is high, the system can fall back to full FEM solve.
- **Transfer learning**: Pre-trained FNO on canonical geometries can be fine-tuned for specific problems with fewer simulations.
- **Same interface**: Hexagonal architecture makes surrogate/FEM switching transparent to the rest of the system.

### Negative

- **Training cost**: Generating the training dataset requires hundreds of FEniCSx simulations (one-time upfront cost).
- **Accuracy gap**: Surrogates will not match FEM accuracy, especially near parameter space boundaries. Must clearly communicate uncertainty to users.
- **GPU dependency**: FNO inference benefits significantly from GPU; CPU-only inference is slower (still faster than FEM but not real-time).
- **Maintenance burden**: Two ML frameworks (PyTorch + DeepXDE) add dependency complexity.
- **Validation overhead**: Each surrogate must be validated against analytical solutions (Terzaghi, Mandel) and FEM reference solutions before deployment.

## References

- Li et al., "Fourier Neural Operator for Parametric Partial Differential Equations" (2021)
- Raissi et al., "Physics-Informed Neural Networks" (2019)
- Lu et al., "DeepXDE: A Deep Learning Library for Solving Differential Equations" (2021)
- Kadeethum et al., "Physics-informed neural networks for poroelasticity" (2021)
