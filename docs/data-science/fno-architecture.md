# Fourier Neural Operator (FNO) Architecture and Training Strategy

## Overview

The Fourier Neural Operator (FNO) is the primary surrogate model for the Poroelasticidade-3D platform, providing approximately 1000x speedup over FEniCSx FEM simulations for interactive parametric exploration of 3D poroelasticity problems governed by Biot's equations.

---

## Mathematical Foundation

### Operator Learning Problem

The FNO learns a mapping between function spaces:

```
G: A -> U
```

Where:
- **A** is the input function space (material parameters + boundary conditions as functions of space)
- **U** is the output function space (displacement and pressure fields)

For Biot's poroelasticity, we learn:

```
G_theta: (E, nu, k, alpha, BCs, t) -> (u_x, u_y, u_z, p)
```

Where `theta` are the neural network parameters optimized during training.

### Spectral Convolution

The key innovation of FNO is replacing spatial convolution with spectral convolution via the Fourier transform:

```
(K * v)(x) = F^{-1}(R_phi * F(v))(x)
```

Where:
- `F` is the 3D Fast Fourier Transform (FFT)
- `F^{-1}` is the inverse FFT
- `R_phi` is a learnable weight tensor in Fourier space (truncated to k_max modes)
- The multiplication in Fourier space is equivalent to convolution in physical space

This approach captures global spatial patterns efficiently -- a single Fourier layer has a receptive field spanning the entire domain.

---

## Architecture Details

### Network Structure

```mermaid
flowchart TB
    subgraph Input["Input Layer"]
        Params["Parameters<br/>(E, nu, k, alpha, t)<br/>Shape: B x 5"]
        Grid["Spatial Grid<br/>Shape: B x 64 x 64 x 64 x 3"]
    end

    subgraph Lifting["Lifting Layer"]
        FC1["Fully Connected<br/>5 + 3 -> 64 channels<br/>(pointwise)"]
    end

    subgraph FourierBlock1["Fourier Block 1"]
        FFT1["3D FFT"]
        SpConv1["Spectral Conv<br/>R_phi: 64 x 64 x 12 x 12 x 12"]
        IFFT1["3D iFFT"]
        Skip1["Skip Connection<br/>(1x1 Conv)"]
        Add1["Add + GELU"]
    end

    subgraph FourierBlock2["Fourier Block 2"]
        FFT2["3D FFT"]
        SpConv2["Spectral Conv"]
        IFFT2["3D iFFT"]
        Skip2["Skip + GELU"]
    end

    subgraph FourierBlock3["Fourier Block 3"]
        FFT3["3D FFT"]
        SpConv3["Spectral Conv"]
        IFFT3["3D iFFT"]
        Skip3["Skip + GELU"]
    end

    subgraph FourierBlock4["Fourier Block 4"]
        FFT4["3D FFT"]
        SpConv4["Spectral Conv"]
        IFFT4["3D iFFT"]
        Skip4["Skip + GELU"]
    end

    subgraph Projection["Projection Layer"]
        FC2["FC: 64 -> 128 -> 4<br/>(pointwise)"]
    end

    subgraph Output["Output"]
        Fields["(u_x, u_y, u_z, p)<br/>Shape: B x 64 x 64 x 64 x 4"]
    end

    Params --> FC1
    Grid --> FC1
    FC1 --> FFT1 --> SpConv1 --> IFFT1
    FC1 --> Skip1
    IFFT1 --> Add1
    Skip1 --> Add1
    Add1 --> FFT2 --> SpConv2 --> IFFT2
    Add1 --> Skip2
    IFFT2 --> Skip2
    Skip2 --> FFT3 --> SpConv3 --> IFFT3
    Skip2 --> Skip3
    IFFT3 --> Skip3
    Skip3 --> FFT4 --> SpConv4 --> IFFT4
    Skip3 --> Skip4
    IFFT4 --> Skip4
    Skip4 --> FC2
    FC2 --> Fields
```

### Hyperparameter Summary

| Parameter | Value | Notes |
|-----------|-------|-------|
| Fourier layers | 4 | Depth of spectral convolution stack |
| Channel width | 64 | Hidden dimension throughout the network |
| Fourier modes (k_max) | 12 per dimension | Truncation of spectral coefficients |
| Grid resolution | 64 x 64 x 64 | Uniform grid for FFT compatibility |
| Input channels | 8 | 5 parameters + 3 spatial coordinates |
| Output channels | 4 | u_x, u_y, u_z, p |
| Activation | GELU | After each Fourier block |
| Skip connections | Linear (1x1 Conv3d) | Parallel to spectral path |
| Total parameters | ~6.2M | Moderate size for 3D operator |

### Fourier Layer Implementation

```python
class SpectralConv3d(nn.Module):
    """3D Spectral Convolution via FFT."""

    def __init__(self, in_channels: int, out_channels: int, modes: tuple[int, int, int]):
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes1, self.modes2, self.modes3 = modes

        scale = 1 / (in_channels * out_channels)
        self.weights = nn.ParameterList([
            nn.Parameter(scale * torch.rand(in_channels, out_channels,
                         self.modes1, self.modes2, self.modes3, dtype=torch.cfloat))
            for _ in range(4)  # 4 quadrants in 3D
        ])

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: (batch, channels, x, y, z)
        batchsize = x.shape[0]

        # FFT
        x_ft = torch.fft.rfftn(x, dim=(-3, -2, -1))

        # Multiply relevant Fourier modes
        out_ft = torch.zeros_like(x_ft)
        # ... (multiply weights with truncated modes in each quadrant)

        # iFFT
        return torch.fft.irfftn(out_ft, s=(x.size(-3), x.size(-2), x.size(-1)))
```

---

## Data Pipeline

### Data Generation

```mermaid
flowchart LR
    LHS["Latin Hypercube<br/>Sampling<br/>N=1000 points"] -->
    FEM["FEniCSx<br/>Simulations<br/>(parallel)"] -->
    HDF5["HDF5 Files<br/>(per simulation)"] -->
    Zarr["Zarr Dataset<br/>(consolidated)"] -->
    Loader["PyTorch<br/>DataLoader"]
```

### Parameter Sampling

Parameters are sampled using Latin Hypercube Sampling (LHS) for space-filling coverage:

| Parameter | Range | Scale | Physical Meaning |
|-----------|-------|-------|-----------------|
| E (Young's modulus) | [1e5, 1e9] Pa | Log | Soil/rock stiffness |
| nu (Poisson's ratio) | [0.1, 0.45] | Linear | Lateral contraction |
| k (Permeability) | [1e-15, 1e-8] m^2 | Log | Fluid flow resistance |
| alpha (Biot coefficient) | [0.5, 1.0] | Linear | Solid-fluid coupling |
| t (Time) | [0, T_end] | Linear | Temporal dimension |

### Mesh-to-Grid Interpolation

FEniCSx outputs fields on unstructured tetrahedral meshes. For FFT-based spectral convolution, these must be interpolated to a uniform 64^3 grid:

```python
from scipy.interpolate import griddata

def mesh_to_grid(coords, values, resolution=64):
    """Interpolate unstructured mesh data to uniform grid."""
    x = np.linspace(coords[:, 0].min(), coords[:, 0].max(), resolution)
    y = np.linspace(coords[:, 1].min(), coords[:, 1].max(), resolution)
    z = np.linspace(coords[:, 2].min(), coords[:, 2].max(), resolution)
    X, Y, Z = np.meshgrid(x, y, z, indexing='ij')
    grid_points = np.stack([X.ravel(), Y.ravel(), Z.ravel()], axis=-1)

    grid_values = griddata(coords, values, grid_points, method='linear')
    return grid_values.reshape(resolution, resolution, resolution)
```

### Data Normalization

All fields are normalized to zero mean and unit variance per channel:

| Field | Normalization | Stored Statistics |
|-------|--------------|-------------------|
| Displacement (u) | StandardScaler per component | mean_u, std_u |
| Pressure (p) | StandardScaler | mean_p, std_p |
| Parameters | MinMaxScaler to [0, 1] | min_params, max_params |

---

## Training Strategy

### Loss Function

The training loss combines three terms:

```python
def fno_loss(pred, target, params, grid, alpha=0.7, beta=0.2, gamma=0.1):
    # 1. Data fidelity loss (L2 relative error)
    data_loss = torch.mean(
        torch.norm(pred - target, dim=(-3, -2, -1)) /
        torch.norm(target, dim=(-3, -2, -1))
    )

    # 2. Gradient loss (preserves spatial structure)
    pred_grad = compute_spatial_gradients(pred)
    target_grad = compute_spatial_gradients(target)
    grad_loss = F.mse_loss(pred_grad, target_grad)

    # 3. Physics regularization (Biot residual)
    physics_loss = compute_biot_residual(pred, params, grid)

    return alpha * data_loss + beta * grad_loss + gamma * physics_loss
```

### Training Configuration

| Setting | Value |
|---------|-------|
| Optimizer | AdamW (lr=1e-3, weight_decay=1e-4) |
| Scheduler | CosineAnnealingWarmRestarts (T_0=50, T_mult=2) |
| Batch size | 16 |
| Epochs | 500 (early stopping patience=50) |
| Gradient clipping | Max norm = 1.0 |
| Mixed precision | fp16 for forward pass, fp32 for loss computation |
| Hardware | 1x NVIDIA A100 40GB (or equivalent) |
| Training time | ~4 hours for 1000 simulations |

### Training Curve (Expected)

```
Epoch   Train Loss   Val Loss    LR
  1     1.2e-1       1.5e-1      1.0e-3
 50     3.5e-2       4.0e-2      5.0e-4
100     1.2e-2       1.5e-2      1.0e-3  (restart)
200     4.5e-3       6.0e-3      2.5e-4
300     2.1e-3       3.5e-3      1.0e-3  (restart)
400     1.2e-3       2.8e-3      1.2e-4
500     8.5e-4       2.5e-3      3.0e-5
```

---

## Uncertainty Quantification

### MC Dropout

During inference, dropout layers (p=0.1) remain active. Multiple forward passes (N=20) produce an ensemble of predictions:

```python
def predict_with_uncertainty(model, x, n_samples=20):
    model.train()  # Keep dropout active
    predictions = []

    with torch.no_grad():
        for _ in range(n_samples):
            pred = model(x)
            predictions.append(pred)

    predictions = torch.stack(predictions)
    mean = predictions.mean(dim=0)
    std = predictions.std(dim=0)

    # Coefficient of variation as uncertainty metric
    cv = std / (mean.abs() + 1e-8)

    return mean, std, cv
```

### Uncertainty Thresholds

| Uncertainty Level | CV Range | Action |
|------------------|----------|--------|
| Low | < 0.05 | Use FNO prediction with confidence |
| Medium | 0.05 - 0.15 | Show warning, suggest FEM verification |
| High | > 0.15 | Automatic fallback to FEM solver |

---

## Model Validation

### Benchmark Test Suite

| Benchmark | FEM Reference | FNO Target | Metric |
|-----------|--------------|------------|--------|
| Terzaghi 1D | L2 < 1% | L2 < 5% | Relative L2 error on pressure |
| Mandel 2D | L2 < 2% | L2 < 8% | Relative L2 error, Mandel-Cryer peak |
| Cryer 3D | L2 < 2% | L2 < 10% | Relative L2 error on center pressure |

### Generalization Tests

| Test | Description | Acceptance |
|------|-------------|------------|
| Interpolation | Parameters within training range | L2 < 5% |
| Near-boundary | Parameters at 90% of training range | L2 < 10% |
| Extrapolation | Parameters 10% beyond training range | Uncertainty > 0.15 (detected as OOD) |

---

## Deployment

### Model Serving

The trained FNO model is deployed as an `FNOSurrogateAdapter` implementing the `SolverPort` interface:

```python
class FNOSurrogateAdapter:
    def __init__(self, model_uri: str, device: str = "cuda"):
        self.model = mlflow.pytorch.load_model(model_uri)
        self.model.to(device).eval()
        self.normalizer = load_normalizer(model_uri)

    async def solve(self, config: SimulationConfig) -> SimulationResult:
        # 1. Normalize parameters
        params = self.normalizer.transform_params(config)

        # 2. Inference
        with torch.no_grad():
            pred = self.model(params)

        # 3. Denormalize output
        fields = self.normalizer.inverse_transform_fields(pred)

        # 4. Interpolate back to original mesh
        mesh_fields = grid_to_mesh(fields, config.mesh)

        return SimulationResult(
            displacement=mesh_fields[:3],
            pressure=mesh_fields[3],
            metadata={"solver": "fno", "latency_ms": elapsed}
        )
```

### Performance Targets

| Metric | GPU (A100) | GPU (T4) | CPU |
|--------|-----------|---------|-----|
| Single inference | ~10 ms | ~30 ms | ~500 ms |
| Batch (16) | ~50 ms | ~150 ms | ~4 s |
| Memory | ~2 GB | ~2 GB | ~1 GB |

---

## References

- Li et al., "Fourier Neural Operator for Parametric Partial Differential Equations" (ICLR 2021)
- Li et al., "Neural Operator: Learning Maps Between Function Spaces" (2023)
- Gal & Ghahramani, "Dropout as a Bayesian Approximation" (ICML 2016)
- ADR-003: ML Surrogates
- ADR-010: FNO Surrogate Architecture Decision
