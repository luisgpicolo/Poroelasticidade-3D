# Sensitivity Analysis -- Sobol Indices Methodology

## Overview

Sensitivity analysis quantifies how variations in input parameters (material properties, boundary conditions) affect simulation outputs (settlement, pore pressure, consolidation time). The Poroelasticidade-3D platform implements variance-based global sensitivity analysis using Sobol indices, which decompose output variance into contributions from individual parameters and their interactions.

---

## Mathematical Foundation

### Variance Decomposition

For a model output Y = f(X_1, X_2, ..., X_d), the total variance can be decomposed as:

```
Var(Y) = sum_i V_i + sum_{i<j} V_{ij} + ... + V_{1,2,...,d}
```

Where:
- `V_i = Var(E[Y | X_i])` is the variance due to parameter X_i alone
- `V_{ij}` is the variance due to the interaction between X_i and X_j
- Higher-order terms capture multi-parameter interactions

### Sobol Indices

**First-order index (S_i)**: Fraction of output variance attributable to parameter X_i alone:

```
S_i = V_i / Var(Y)
```

**Total-effect index (S_Ti)**: Total contribution of X_i, including all interactions:

```
S_Ti = 1 - Var(E[Y | X_{~i}]) / Var(Y)
```

Where X_{~i} denotes all parameters except X_i.

**Interpretation**:
- `S_i` close to `S_Ti`: Parameter has mainly direct effects, minimal interactions
- `S_Ti >> S_i`: Parameter participates in significant interactions with other parameters
- `sum(S_i) close to 1`: Model is approximately additive (no significant interactions)
- `sum(S_i) << 1`: Significant parameter interactions exist

---

## Implementation

### Sampling Strategy

We use the Saltelli sampling scheme (an extension of Sobol sequences) for efficient estimation of both first-order and total-effect indices:

```python
from SALib.sample import saltelli
from SALib.analyze import sobol

problem = {
    'num_vars': 4,
    'names': ['E', 'nu', 'k', 'alpha'],
    'bounds': [
        [1e5, 1e9],      # Young's modulus (Pa)
        [0.1, 0.45],     # Poisson's ratio
        [1e-15, 1e-8],   # Permeability (m^2)
        [0.5, 1.0],      # Biot coefficient
    ],
    'dists': ['logunif', 'unif', 'logunif', 'unif'],
}

# Generate samples: N * (2D + 2) total evaluations
N = 1024  # Base sample size
param_values = saltelli.sample(problem, N, calc_second_order=True)
# Total samples: 1024 * (2*4 + 2) = 10,240 evaluations
```

### Evaluation

Each parameter combination is evaluated using either FEniCSx (high-fidelity) or FNO surrogate (fast):

```python
# Parallel evaluation using Celery workers
results = []
for params in param_values:
    E, nu, k, alpha = params
    config = SimulationConfig(
        material=Material(E=E, nu=nu, k=k, alpha=alpha),
        mesh_id=reference_mesh_id,
        solver_type="fno",  # Use surrogate for speed
    )
    result = await solver.solve(config)
    results.append(extract_qoi(result))

# Quantities of Interest (QoI)
qoi_settlement = np.array([r.max_settlement for r in results])
qoi_pressure = np.array([r.max_pressure for r in results])
qoi_consolidation_time = np.array([r.t90 for r in results])
```

### Analysis

```python
# Compute Sobol indices for each QoI
si_settlement = sobol.analyze(problem, qoi_settlement, calc_second_order=True)
si_pressure = sobol.analyze(problem, qoi_pressure, calc_second_order=True)
si_consolidation = sobol.analyze(problem, qoi_consolidation_time, calc_second_order=True)

# Results structure
# si_settlement['S1']  -- First-order indices
# si_settlement['ST']  -- Total-effect indices
# si_settlement['S2']  -- Second-order interaction indices
# si_settlement['S1_conf']  -- 95% confidence intervals
```

---

## Expected Results for Biot's Poroelasticity

Based on the governing equations, the expected sensitivity structure is:

### Maximum Settlement

| Parameter | S_1 (Expected) | S_T (Expected) | Explanation |
|-----------|----------------|----------------|-------------|
| E | 0.45-0.55 | 0.50-0.60 | Dominates: settlement ~ 1/E |
| nu | 0.10-0.20 | 0.15-0.25 | Moderate: affects bulk/shear modulus ratio |
| k | 0.01-0.05 | 0.05-0.10 | Low for final settlement (only affects rate) |
| alpha | 0.15-0.25 | 0.20-0.30 | Moderate: coupling strength affects effective stress |

### Consolidation Time (t_90)

| Parameter | S_1 (Expected) | S_T (Expected) | Explanation |
|-----------|----------------|----------------|-------------|
| E | 0.10-0.20 | 0.15-0.25 | Moderate: affects consolidation coefficient c_v |
| nu | 0.05-0.10 | 0.08-0.15 | Low-moderate: affects c_v through bulk modulus |
| k | 0.50-0.65 | 0.55-0.70 | Dominates: t_consolidation ~ 1/k |
| alpha | 0.05-0.15 | 0.10-0.20 | Low-moderate: coupling affects effective c_v |

---

## Visualization

### Bar Charts (First-Order and Total)

```mermaid
graph LR
    subgraph MaxSettlement["Maximum Settlement"]
        direction TB
        E1["E: S1=0.50, ST=0.55"]
        alpha1["alpha: S1=0.20, ST=0.25"]
        nu1["nu: S1=0.15, ST=0.20"]
        k1["k: S1=0.03, ST=0.08"]
    end

    subgraph ConsolidationTime["Consolidation Time t_90"]
        direction TB
        k2["k: S1=0.58, ST=0.65"]
        E2["E: S1=0.15, ST=0.20"]
        alpha2["alpha: S1=0.10, ST=0.15"]
        nu2["nu: S1=0.07, ST=0.12"]
    end
```

### Interaction Heatmap

Second-order indices (S_ij) reveal parameter interactions:

```
              E       nu      k       alpha
E             -       0.03    0.02    0.08
nu          0.03      -       0.01    0.04
k           0.02    0.01      -       0.05
alpha       0.08    0.04    0.05      -
```

Notable interaction: E-alpha interaction (S_12 ~ 0.08) reflects the coupling between mechanical stiffness and poroelastic coupling strength in Biot's equations.

---

## Computational Cost

| Solver | Samples | Time per Sample | Total Time | Cost |
|--------|---------|----------------|------------|------|
| FEniCSx | 10,240 | ~30 min | ~213 days | Impractical |
| FNO Surrogate | 10,240 | ~30 ms | ~5 min | Practical |
| FNO (with UQ) | 10,240 x 20 | ~30 ms | ~100 min | Practical with GPU |

The surrogate model (FNO) makes variance-based sensitivity analysis computationally feasible, turning a multi-month FEM campaign into a minutes-long GPU computation.

---

## Convergence Diagnostics

### Bootstrap Confidence Intervals

Sobol indices are computed with 95% bootstrap confidence intervals (1000 resamples). The analysis is considered converged when:

- Confidence interval width < 10% of the index value for S_1 > 0.05
- Total indices satisfy: sum(S_Ti) >= 1 (mathematical constraint)
- First-order indices satisfy: sum(S_i) <= 1

### Sample Size Recommendations

| Number of Parameters | Minimum N | Recommended N | Total Evaluations |
|---------------------|-----------|---------------|-------------------|
| 4 | 512 | 1024 | 10,240 |
| 6 | 1024 | 2048 | 28,672 |
| 8 | 2048 | 4096 | 73,728 |
| 10 | 4096 | 8192 | 180,224 |

---

## References

- Sobol, I.M., "Global sensitivity indices for nonlinear mathematical models" (2001)
- Saltelli, A., et al., "Global Sensitivity Analysis: The Primer" (2008)
- SALib documentation: https://salib.readthedocs.io/
- Herman, J. & Usher, W., "SALib: An open-source Python library for sensitivity analysis" (2017)
