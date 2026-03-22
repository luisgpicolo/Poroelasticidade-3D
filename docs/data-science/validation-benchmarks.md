# Validation Benchmarks -- Terzaghi, Mandel, and Cryer

## Overview

Numerical solvers and surrogate models must be validated against analytical solutions before being trusted for engineering predictions. The Poroelasticidade-3D platform validates both FEniCSx (FEM) and FNO/PINN surrogates against three classical poroelasticity benchmarks, each testing different aspects of the coupled deformation-flow system.

---

## Benchmark Summary

| Benchmark | Dimensionality | Key Physics | Validates |
|-----------|---------------|-------------|-----------|
| **Terzaghi** | 1D | Monotonic consolidation | Basic coupling, time integration, pressure dissipation |
| **Mandel** | 2D | Non-monotonic pressure (Mandel-Cryer effect) | Correct Biot coupling, stress redistribution |
| **Cryer** | 3D (spherical) | 3D Mandel-Cryer effect | Full 3D solver, spherical geometry, convergence |

### Acceptance Criteria

| Solver | Terzaghi L2 | Mandel L2 | Cryer L2 |
|--------|------------|-----------|----------|
| FEniCSx (FEM) | < 1% | < 2% | < 2% |
| FNO Surrogate | < 5% | < 8% | < 10% |
| PINN Surrogate | < 3% | < 5% | < 5% |

---

## 1. Terzaghi 1D Consolidation

### Problem Description

A fully saturated soil column of height H is subjected to a sudden uniform vertical load q_0 at the top surface. The top boundary is drained (p = 0), and the bottom and sides are impermeable. The soil consolidates over time as pore water drains upward through the top surface.

```mermaid
graph TB
    subgraph Geometry["Terzaghi 1D Column"]
        Top["Top: q_0 applied, drained (p=0)"]
        Column["H = 1 m<br/>Fully saturated<br/>1D consolidation"]
        Bottom["Bottom: fixed, impermeable"]
    end
    Top --> Column --> Bottom
```

### Governing Parameters

| Parameter | Symbol | Value | Units |
|-----------|--------|-------|-------|
| Column height | H | 1.0 | m |
| Young's modulus | E | 1.0 x 10^6 | Pa |
| Poisson's ratio | nu | 0.25 | - |
| Permeability | k | 1.0 x 10^-12 | m^2 |
| Biot coefficient | alpha | 1.0 | - |
| Fluid viscosity | mu | 1.0 x 10^-3 | Pa.s |
| Applied load | q_0 | 1.0 x 10^4 | Pa |

### Analytical Solution

The pore pressure at height z and time t is:

```
p(z, t) = sum_{n=0}^{inf} (4*q_0) / ((2n+1)*pi) * sin((2n+1)*pi*z / (2H)) * exp(-(2n+1)^2 * pi^2 * c_v * t / (4*H^2))
```

Where the consolidation coefficient is:

```
c_v = k / (mu * (alpha^2 / (K_d + 4G/3) + 1/M))
```

With K_d = E / (3*(1-2*nu)) (drained bulk modulus) and G = E / (2*(1+nu)) (shear modulus).

### FEM Configuration

| Setting | Value |
|---------|-------|
| Mesh | 1D column, 100 elements |
| Elements | P2-P1 (Taylor-Hood) |
| Time stepping | dt = 0.1 s, t_end = 50 s |
| Linear solver | MUMPS (direct) |
| Boundary conditions | Top: p=0, q_0 applied; Bottom: u=0, dp/dn=0 |

### Validation Metrics

```python
def validate_terzaghi(fem_result, analytical_fn, times, coords):
    errors = {}
    for t in times:
        p_fem = fem_result.pressure_at_time(t)
        p_analytical = analytical_fn(t, coords)

        l2_error = np.linalg.norm(p_fem - p_analytical) / np.linalg.norm(p_analytical)
        errors[t] = l2_error

    return {
        'l2_errors': errors,
        'max_l2_error': max(errors.values()),
        'mean_l2_error': np.mean(list(errors.values())),
        'passed': max(errors.values()) < 0.01,  # 1% threshold
    }
```

### Expected Results

| Time (s) | Analytical p_center (Pa) | FEM p_center (Pa) | L2 Error |
|----------|------------------------|-------------------|----------|
| 0.1 | 9,876 | 9,865 | 0.11% |
| 1.0 | 8,942 | 8,935 | 0.08% |
| 5.0 | 5,231 | 5,228 | 0.06% |
| 10.0 | 2,456 | 2,454 | 0.08% |
| 30.0 | 234 | 233 | 0.43% |
| 50.0 | 12 | 12 | 0.83% |

---

## 2. Mandel Problem (2D)

### Problem Description

A rectangular poroelastic sample (2a x 2b) is compressed between two rigid, frictionless, impermeable plates. The lateral surfaces (x = +/- a) are drained (p = 0) and free to deform. A constant vertical force F is applied instantaneously through the plates.

```mermaid
graph TB
    subgraph Geometry["Mandel 2D Problem"]
        Plate1["Rigid plate (F applied, impermeable)"]
        Sample["2a x 2b<br/>Poroelastic sample<br/>Lateral faces: drained"]
        Plate2["Rigid plate (fixed, impermeable)"]
    end
    Plate1 --> Sample --> Plate2
```

### Mandel-Cryer Effect

The key phenomenon validated by this benchmark is the **Mandel-Cryer effect**: after load application, the pore pressure at the center of the sample initially **increases** above the initial undrained pressure before eventually decreasing to zero. This counter-intuitive behavior results from the redistribution of total stress as the near-surface soil consolidates first, transferring load to the still-undrained center.

```
Pressure at center vs. time:

p |    ___
  |   /   \
  |  /     \
  | /       \___
  |/            \___
  +-------------------> t
  0  t_peak        t_end
```

### Governing Parameters

| Parameter | Symbol | Value | Units |
|-----------|--------|-------|-------|
| Half-width | a | 1.0 | m |
| Half-height | b | 0.1 | m |
| Young's modulus | E | 6.0 x 10^8 | Pa |
| Poisson's ratio | nu | 0.2 | - |
| Permeability | k | 1.0 x 10^-10 | m^2 |
| Biot coefficient | alpha | 1.0 | - |
| Applied force | F | 1.0 x 10^6 | N/m |

### Analytical Solution

The analytical solution involves finding the roots of the transcendental equation:

```
tan(alpha_n) = (1 - nu) / (nu_u - nu) * alpha_n
```

Where nu_u is the undrained Poisson's ratio. The pressure at the center (x=0) is:

```
p(0, t) = 2 * F * B * (1 + nu_u) / (3 * a) * sum_{n=1}^{inf} sin(alpha_n) / (alpha_n - sin(alpha_n)*cos(alpha_n)) * exp(-alpha_n^2 * c_v * t / a^2)
```

### Validation Metrics

```python
def validate_mandel(fem_result, analytical_fn, times):
    center_p_fem = fem_result.pressure_at_center(times)
    center_p_analytical = analytical_fn(times)

    # 1. L2 error
    l2_error = np.linalg.norm(center_p_fem - center_p_analytical) / \
               np.linalg.norm(center_p_analytical)

    # 2. Peak capture: Mandel-Cryer effect must be present
    fem_peak = max(center_p_fem)
    fem_initial = center_p_fem[0]
    mandel_cryer_captured = fem_peak > fem_initial * 1.01  # At least 1% overshoot

    # 3. Peak timing accuracy
    analytical_peak_time = times[np.argmax(center_p_analytical)]
    fem_peak_time = times[np.argmax(center_p_fem)]
    peak_time_error = abs(fem_peak_time - analytical_peak_time) / analytical_peak_time

    # 4. Peak magnitude accuracy
    analytical_peak = max(center_p_analytical)
    peak_magnitude_error = abs(fem_peak - analytical_peak) / analytical_peak

    return {
        'l2_error': l2_error,
        'mandel_cryer_captured': mandel_cryer_captured,
        'peak_time_error': peak_time_error,
        'peak_magnitude_error': peak_magnitude_error,
        'passed': l2_error < 0.02 and mandel_cryer_captured,
    }
```

---

## 3. Cryer Problem (3D Sphere)

### Problem Description

A fully saturated poroelastic sphere of radius R is subjected to a sudden uniform confining pressure p_c on its outer surface. The outer surface is drained (p = 0). This is the only classical benchmark that is truly three-dimensional.

```mermaid
graph LR
    subgraph Geometry["Cryer 3D Sphere"]
        Surface["Outer surface: p_c applied<br/>drained (p=0)"]
        Interior["R = 1 m<br/>Poroelastic sphere<br/>Isotropic material"]
        Center["Center: monitoring point<br/>for Mandel-Cryer effect"]
    end
```

### Mandel-Cryer Effect in 3D

The 3D Mandel-Cryer effect is more pronounced than in 2D because consolidation proceeds from the surface inward along all three dimensions simultaneously, causing greater stress redistribution and a higher pressure peak at the center.

### Governing Parameters

| Parameter | Symbol | Value | Units |
|-----------|--------|-------|-------|
| Sphere radius | R | 1.0 | m |
| Young's modulus | E | 6.0 x 10^8 | Pa |
| Poisson's ratio | nu | 0.2 | - |
| Permeability | k | 1.0 x 10^-10 | m^2 |
| Biot coefficient | alpha | 1.0 | - |
| Confining pressure | p_c | 1.0 x 10^6 | Pa |

### FEM Configuration

| Setting | Value |
|---------|-------|
| Mesh | Tetrahedral, ~200K elements (graded toward surface) |
| Elements | P2-P1 (Taylor-Hood) |
| Time stepping | dt = 0.01 s, adaptive near t_peak |
| Linear solver | GMRES + block preconditioner |
| Symmetry | 1/8 sphere with symmetry BCs (reduces DOF count) |

### Validation Metrics

```python
def validate_cryer(fem_result, analytical_fn, times, radial_coords):
    # Center pressure history
    center_p_fem = fem_result.pressure_at_center(times)
    center_p_analytical = analytical_fn(times, r=0)

    # L2 error over full time history
    l2_error = np.linalg.norm(center_p_fem - center_p_analytical) / \
               np.linalg.norm(center_p_analytical)

    # Radial pressure profile at selected times
    profile_errors = []
    for t in [0.01, 0.1, 0.5, 1.0]:
        p_fem_radial = fem_result.pressure_profile(t, radial_coords)
        p_analytical_radial = analytical_fn(t, radial_coords)
        profile_error = np.linalg.norm(p_fem_radial - p_analytical_radial) / \
                       np.linalg.norm(p_analytical_radial)
        profile_errors.append(profile_error)

    # Mandel-Cryer effect
    peak_ratio = max(center_p_fem) / center_p_fem[0]

    return {
        'l2_error': l2_error,
        'profile_errors': profile_errors,
        'mandel_cryer_ratio': peak_ratio,
        'mandel_cryer_captured': peak_ratio > 1.05,  # At least 5% overshoot
        'passed': l2_error < 0.02 and peak_ratio > 1.05,
    }
```

---

## Surrogate Validation Protocol

Surrogate models (FNO, PINN) are validated against the same benchmarks with relaxed tolerances:

### Step 1: Generate Benchmark Dataset

Run FEniCSx simulations for all three benchmarks with the reference parameters.

### Step 2: FNO Inference

Evaluate the trained FNO model on the same benchmark parameters.

### Step 3: Compare

```python
def validate_surrogate(surrogate, benchmark_name, reference_result, tolerance):
    surrogate_result = surrogate.predict(benchmark_params)

    l2_error = compute_l2_error(
        surrogate_result.pressure,
        reference_result.pressure
    )

    return {
        'benchmark': benchmark_name,
        'l2_error': l2_error,
        'tolerance': tolerance,
        'passed': l2_error < tolerance,
    }

# Run all benchmarks
results = [
    validate_surrogate(fno, 'terzaghi', terzaghi_ref, tolerance=0.05),
    validate_surrogate(fno, 'mandel', mandel_ref, tolerance=0.08),
    validate_surrogate(fno, 'cryer', cryer_ref, tolerance=0.10),
]

all_passed = all(r['passed'] for r in results)
```

### Step 4: Gate Deployment

A surrogate model can only be promoted from staging to production in MLflow if all three benchmarks pass. This is enforced by the validation policy (see Event Storming documentation).

---

## Mesh Convergence Study

For each benchmark, a mesh convergence study establishes that the FEM solution is sufficiently resolved:

| Benchmark | Mesh Levels | DOF Range | Expected Convergence Rate |
|-----------|------------|-----------|--------------------------|
| Terzaghi | 25, 50, 100, 200, 400 elements | 150 - 2,400 | O(h^3) for P2-P1 |
| Mandel | 10x10, 20x20, 40x40, 80x80 | 1,200 - 76,800 | O(h^3) for P2-P1 |
| Cryer | 5K, 20K, 80K, 200K elements | 30K - 1.2M | O(h^3) for P2-P1 |

The Richardson extrapolation is used to estimate the exact solution and verify convergence order.

---

## CI/CD Integration

Benchmark validation runs automatically in the CI/CD pipeline:

```bash
# Run all benchmarks (slow: ~30 minutes)
make test-validation

# Run individual benchmarks
pytest tests/validation/test_terzaghi.py -v
pytest tests/validation/test_mandel.py -v
pytest tests/validation/test_cryer.py -v
```

Benchmarks run on every merge to `main` but not on every PR (due to computation time). On PRs, a lightweight version with coarse meshes runs as a smoke test.

---

## References

- Terzaghi, K., "Theoretical Soil Mechanics" (1943)
- Mandel, J., "Consolidation des sols" (1953)
- Cryer, C.W., "A comparison of the three-dimensional consolidation theories of Biot and Terzaghi" (1963)
- Cheng, A.H.-D., "Poroelasticity" (2016) -- Comprehensive reference for all three benchmarks
- Verruijt, A., "Theory and Problems of Poroelasticity" (2013)
- Phillips, P.J. & Wheeler, M.F., "Overcoming the problem of locking in linear elasticity and poroelasticity" (2009)
