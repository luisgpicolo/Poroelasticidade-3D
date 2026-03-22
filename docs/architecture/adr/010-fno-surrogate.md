# ADR 010: Fourier Neural Operator for Surrogate Modeling

## Status

**Accepted** - 2024-04-01

## Context

As established in ADR-003, the Poroelasticidade-3D platform requires surrogate models that provide 1000x speedup over FEniCSx FEM simulations for interactive parametric exploration. This ADR details the specific architecture and training strategy for the primary surrogate model: the Fourier Neural Operator (FNO).

The key technical requirements are:

- **Input**: Material parameters (Young's modulus E, Poisson's ratio nu, permeability k, Biot coefficient alpha), boundary conditions, and time
- **Output**: Full 3D displacement and pressure fields on the mesh (potentially hundreds of thousands of DOFs)
- **Accuracy target**: L2 relative error < 5% for in-distribution predictions, with uncertainty quantification for out-of-distribution detection
- **Latency target**: < 50 ms per inference on GPU, < 500 ms on CPU
- **Generalization**: Must generalize across the training parameter range, not just interpolate training points

## Decision

We adopt a **3D Fourier Neural Operator (FNO-3D)** with the following architecture and training strategy.

### Model Architecture

```
Input                    FNO Backbone                      Output
+------------+     +-----------------------+     +------------------+
| Parameters |     | Lifting Layer         |     | Projection Layer |
| (E, nu, k, |---->| (FC -> channel dim)   |     | (channel -> DOFs)|
|  alpha, t)  |     +-----------+-----------+     +--------+---------+
+------------+                 |                           ^
                               v                           |
                    +----------+----------+                |
                    | Fourier Layer 1     |                |
                    | - FFT3D             |                |
                    | - Spectral Conv     |                |
                    | - iFFT3D            |                |
                    | - Skip Connection   |                |
                    | - GELU Activation   |                |
                    +----------+----------+                |
                               |                           |
                    +----------+----------+                |
                    | Fourier Layer 2     |                |
                    | (same structure)    |                |
                    +----------+----------+                |
                               |                           |
                    +----------+----------+                |
                    | Fourier Layer 3     |                |
                    | (same structure)    |                |
                    +----------+----------+                |
                               |                           |
                    +----------+----------+                |
                    | Fourier Layer 4     |----->----------+
                    | (same structure)    |
                    +---------------------+
```

### Hyperparameters

| Parameter | Value | Justification |
|-----------|-------|---------------|
| Number of Fourier layers | 4 | Balance between expressiveness and computational cost |
| Channel width | 64 | Sufficient for 3D poroelasticity field complexity |
| Fourier modes (per dim) | 12 x 12 x 12 | Captures dominant spatial frequencies in consolidation |
| Activation | GELU | Smooth activation, better gradient flow than ReLU |
| Input channels | 5 | E, nu, k, alpha, t |
| Output channels | 4 | u_x, u_y, u_z, p |
| Grid resolution | 64 x 64 x 64 | Uniform grid for FFT (interpolated from mesh) |

### Data Preprocessing

FEM results on unstructured tetrahedral meshes must be interpolated to a uniform grid for FFT-based spectral convolution:

```
Unstructured Mesh          Uniform Grid            FNO Input
(~500K nodes)             (64x64x64)              Tensor
+---+                    +---+---+---+          +----------+
|  /|   interpolation    |   |   |   |  reshape | B x C x  |
| / |  ------------->    +---+---+---+  ------> | 64 x 64  |
|/  |   scipy.griddata   |   |   |   |          | x 64     |
+---+                    +---+---+---+          +----------+
```

### Training Strategy

| Aspect | Configuration |
|--------|--------------|
| Dataset size | 500-2000 FEniCSx simulations (Latin Hypercube Sampling in parameter space) |
| Train/val/test split | 70% / 15% / 15% |
| Loss function | Weighted MSE: 0.7 * MSE(fields) + 0.3 * MSE(gradients) + physics regularization |
| Optimizer | AdamW (lr=1e-3, weight_decay=1e-4) |
| Scheduler | Cosine annealing with warm restarts (T_0=50, T_mult=2) |
| Batch size | 16 (limited by GPU memory for 64^3 grids) |
| Epochs | 500 (early stopping with patience=50 on validation loss) |
| Data augmentation | Symmetry-based (rotations for isotropic materials), parameter jittering |
| Hardware | 1x NVIDIA A100 (40 GB) or equivalent; ~4 hours for 1000 simulations |

### Physics-Informed Regularization

The loss function includes a physics-informed term that penalizes violation of Biot's equations:

```python
def fno_loss(pred, target, params, grid):
    # Data loss
    data_loss = F.mse_loss(pred, target)

    # Gradient loss (preserves spatial structure)
    grad_loss = F.mse_loss(
        torch.gradient(pred, dim=(-3, -2, -1)),
        torch.gradient(target, dim=(-3, -2, -1))
    )

    # Physics regularization (Biot's equation residual)
    physics_loss = biot_residual(pred, params, grid)

    return 0.7 * data_loss + 0.2 * grad_loss + 0.1 * physics_loss
```

### Uncertainty Quantification

We use **MC Dropout** (Monte Carlo Dropout) for approximate Bayesian inference:

- Dropout layers (p=0.1) remain active during inference
- 20 forward passes with different dropout masks produce an ensemble of predictions
- The mean is the point estimate; the standard deviation is the uncertainty
- High uncertainty (> threshold) triggers a warning and optionally falls back to full FEM simulation

### Integration with Hexagonal Architecture

```python
class FNOSurrogateAdapter:
    """Outbound adapter implementing SolverPort via FNO inference."""

    def __init__(self, model_path: str, device: str = "cuda"):
        self.model = load_fno_model(model_path)
        self.model.to(device)
        self.model.eval()

    async def solve(self, config: SimulationConfig) -> SimulationResult:
        params = self._config_to_tensor(config)

        with torch.no_grad():
            pred_grid = self.model(params)  # (1, 4, 64, 64, 64)

        # Interpolate back to original mesh
        fields = self._grid_to_mesh(pred_grid, config.mesh)

        return SimulationResult(
            displacement=fields[:3],
            pressure=fields[3],
            metadata={"solver": "fno", "model_version": self.model_version}
        )
```

## Alternatives Considered

### DeepONet (Deep Operator Network)

- **Pros**: Flexible architecture (branch/trunk nets), handles irregular geometries without grid interpolation, theoretically universal operator approximation.
- **Cons**: Slower training convergence for 3D problems, requires more training data for comparable accuracy, less efficient than spectral methods for smooth fields.
- **Verdict**: Rejected as primary surrogate. May be explored for problems with complex geometries where grid interpolation is lossy.

### Graph Neural Operator (GNO)

- **Pros**: Operates directly on unstructured meshes (no grid interpolation), respects mesh topology, handles adaptive refinement naturally.
- **Cons**: Higher computational cost per inference (graph convolutions vs. FFT), less mature implementations, limited to moderate mesh sizes.
- **Verdict**: Rejected for now. The uniform-grid FFT approach of FNO provides better speed-accuracy trade-off for the target problem sizes. GNO is a promising future direction for problems with highly adaptive meshes.

### Proper Orthogonal Decomposition (POD) + Neural Network

- **Pros**: Physics-interpretable reduced basis, lower training data requirements, well-established in computational mechanics.
- **Cons**: Linear reduction (POD) limits accuracy for nonlinear problems, requires new POD basis for different parameter regimes, two-step approach adds complexity.
- **Verdict**: Retained as complementary approach for linear consolidation problems (see ADR-003) but not as primary surrogate for general 3D poroelasticity.

### Transformer-based Operator

- **Pros**: Attention mechanism captures long-range spatial dependencies, successful in natural language and vision tasks.
- **Cons**: Quadratic complexity in sequence length (number of mesh nodes), prohibitive for 3D meshes with hundreds of thousands of nodes, requires extensive compute for training.
- **Verdict**: Rejected. The quadratic scaling of attention with mesh size makes transformers impractical for the target problem sizes without significant approximations (e.g., linear attention).

## Consequences

### Positive

- **1000x speedup**: FNO inference in ~10-50ms vs. 10-60 minutes for FEniCSx, enabling real-time parametric exploration in the frontend.
- **Spectral efficiency**: FFT-based spectral convolution captures global spatial patterns efficiently, well-suited for smooth consolidation fields.
- **Physics regularization**: The physics-informed loss term improves generalization and physical consistency without the full cost of PINN training.
- **Uncertainty awareness**: MC Dropout provides per-prediction confidence estimates, enabling automatic fallback to FEM when uncertainty is high.
- **Transfer learning**: Pre-trained FNO on canonical geometries can be fine-tuned for specific problems with as few as 50-100 additional simulations.

### Negative

- **Grid interpolation**: Conversion between unstructured FEM mesh and uniform FFT grid introduces interpolation error, particularly near complex geometry boundaries.
- **Fixed resolution**: The 64^3 grid resolution is fixed at training time; higher-fidelity predictions require retraining at higher resolution (memory-intensive).
- **Training data cost**: Generating 500-2000 FEniCSx simulations for training requires significant upfront compute (days to weeks on a cluster).
- **GPU dependency**: Competitive inference speed requires GPU; CPU-only inference (~500ms) is significantly slower, though still faster than FEM.
- **Generalization limits**: FNO accuracy degrades for parameter combinations far from the training distribution. The uncertainty quantification mechanism must be carefully calibrated.

## References

- Li et al., "Fourier Neural Operator for Parametric Partial Differential Equations" (ICLR 2021)
- Li et al., "Physics-Informed Neural Operator for Learning Partial Differential Equations" (2024)
- Gal & Ghahramani, "Dropout as a Bayesian Approximation" (ICML 2016)
- NVIDIA Modulus: FNO implementation reference
