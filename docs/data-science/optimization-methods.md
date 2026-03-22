# Multi-Objective Optimization Methods Comparison

## Overview

The Poroelasticidade-3D platform supports multi-objective optimization for engineering design problems in poroelasticity. This document compares the three optimization frameworks adopted (ADR-012): Optuna, DEAP, and BoTorch, with guidelines for selecting the appropriate method.

---

## Problem Formulation

### Typical Optimization Problem

```
Minimize: f_1(x) = max_settlement(x)          [mm]
Minimize: f_2(x) = consolidation_time(x)      [days]

Subject to:
  1e5  <= E     <= 1e9      [Pa]
  0.1  <= nu    <= 0.45     [-]
  1e-15 <= k    <= 1e-8     [m^2]
  0.5  <= alpha <= 1.0      [-]

Constraints:
  safety_factor(x) >= 1.5
  max_pressure(x) <= p_allowable
```

### Why Multi-Objective?

In poroelasticity, objectives inherently conflict:
- Stiffer materials (high E) reduce settlement but increase pore pressure gradients
- Higher permeability (high k) accelerates consolidation but may reduce stability
- The optimal design depends on the engineer's priorities, requiring a Pareto front of trade-off solutions

---

## Framework Comparison

### Summary Matrix

| Feature | Optuna | DEAP | BoTorch |
|---------|--------|------|---------|
| **Paradigm** | Bayesian (TPE) + Evolutionary | Evolutionary (NSGA-II/III) | Bayesian (Gaussian Process) |
| **Best for** | Expensive evaluations (FEM) | Cheap evaluations (Surrogate) | Very expensive + uncertainty needed |
| **Evaluations** | 50-500 | 1,000-100,000 | 20-200 |
| **Parallelism** | Database-backed distributed | Population-level | Batch acquisition (q-candidates) |
| **Objectives** | 2-3 | 2-10+ (NSGA-III) | 2-4 |
| **Constraints** | Pruning + penalty | Feasibility rules | Posterior constraint modeling |
| **UQ on Pareto** | No | No | Yes (GP posterior) |
| **Persistence** | PostgreSQL/SQLite | Manual | Manual |
| **Dashboard** | Optuna Dashboard | Custom | Custom |

### Decision Flowchart

```mermaid
flowchart TD
    Start[Optimization Problem] --> Q1{Evaluation<br/>cost?}
    Q1 -->|Minutes per eval<br/>FEM solver| Q2{Need<br/>uncertainty?}
    Q1 -->|Milliseconds per eval<br/>Surrogate| DEAP_Choice[Use DEAP<br/>NSGA-II/III]
    Q2 -->|Yes| BoTorch_Choice[Use BoTorch<br/>qNEHVI]
    Q2 -->|No| Optuna_Choice[Use Optuna<br/>NSGAIISampler]
    Q1 -->|Hours per eval<br/>HPC simulation| BoTorch_Choice

    DEAP_Choice --> Config_DEAP[Pop: 200<br/>Gen: 500<br/>~100K evals]
    Optuna_Choice --> Config_Optuna[Trials: 200<br/>Parallel: 4 workers<br/>~200 evals]
    BoTorch_Choice --> Config_BoTorch[Batch: 4<br/>Iterations: 50<br/>~200 evals]
```

---

## Optuna

### When to Use

- Each evaluation takes minutes (FEM simulation via FEniCSx)
- Budget of 50-500 evaluations
- Need persistent study management across sessions
- Distributed optimization across multiple workers

### Configuration

```python
import optuna
from optuna.samplers import NSGAIISampler

def objective(trial: optuna.Trial) -> tuple[float, float]:
    E = trial.suggest_float("E", 1e5, 1e9, log=True)
    nu = trial.suggest_float("nu", 0.1, 0.45)
    k = trial.suggest_float("k", 1e-15, 1e-8, log=True)
    alpha = trial.suggest_float("alpha", 0.5, 1.0)

    result = run_fenicsx_simulation(E=E, nu=nu, k=k, alpha=alpha)

    # Constraint handling via user attributes
    trial.set_user_attr("safety_factor", result.safety_factor)
    if result.safety_factor < 1.5:
        # Penalize infeasible solutions
        return float('inf'), float('inf')

    return result.max_settlement, result.consolidation_time

study = optuna.create_study(
    study_name="poroelastic_optimization_v1",
    directions=["minimize", "minimize"],
    sampler=NSGAIISampler(
        population_size=50,
        mutation_prob=None,  # Auto (1/n_params)
        crossover_prob=0.9,
        seed=42,
    ),
    storage="postgresql://poro3d:pass@localhost/optuna",
    load_if_exists=True,
)

# Distributed: run from multiple workers
study.optimize(objective, n_trials=200, n_jobs=4)

# Extract Pareto front
pareto_trials = study.best_trials
```

### Strengths

- Built-in pruning (stop unpromising simulations early based on intermediate convergence metrics)
- Database persistence (resume interrupted studies)
- Rich visualization (Optuna Dashboard, `optuna.visualization`)
- Distributed execution across Celery workers

---

## DEAP

### When to Use

- Each evaluation is fast (FNO surrogate inference: ~30ms)
- Can afford thousands to hundreds of thousands of evaluations
- Need well-distributed Pareto fronts with many solutions
- Problems with 4+ objectives (NSGA-III)

### Configuration

```python
from deap import base, creator, tools, algorithms
import numpy as np

# Define fitness (minimize both objectives)
creator.create("FitnessMulti", base.Fitness, weights=(-1.0, -1.0))
creator.create("Individual", list, fitness=creator.FitnessMulti)

toolbox = base.Toolbox()

# Parameter bounds: [log10(E), nu, log10(k), alpha]
BOUNDS = [
    (5.0, 9.0),    # log10(E)
    (0.1, 0.45),   # nu
    (-15.0, -8.0), # log10(k)
    (0.5, 1.0),    # alpha
]

def init_individual():
    return [np.random.uniform(lo, hi) for lo, hi in BOUNDS]

toolbox.register("individual", tools.initIterate, creator.Individual, init_individual)
toolbox.register("population", tools.initRepeat, list, toolbox.individual)

def evaluate(individual):
    E = 10**individual[0]
    nu = individual[1]
    k = 10**individual[2]
    alpha = individual[3]

    result = fno_surrogate.predict(E=E, nu=nu, k=k, alpha=alpha)

    # Constraint: penalize infeasible
    if result.safety_factor < 1.5:
        return 1e6, 1e6

    return result.max_settlement, result.consolidation_time

toolbox.register("evaluate", evaluate)
toolbox.register("mate", tools.cxSimulatedBinaryBounded,
                 low=[b[0] for b in BOUNDS],
                 up=[b[1] for b in BOUNDS], eta=20.0)
toolbox.register("mutate", tools.mutPolynomialBounded,
                 low=[b[0] for b in BOUNDS],
                 up=[b[1] for b in BOUNDS], eta=20.0, indpb=0.2)
toolbox.register("select", tools.selNSGA2)

# Run NSGA-II
pop = toolbox.population(n=200)
result_pop, logbook = algorithms.eaMuPlusLambda(
    pop, toolbox, mu=200, lambda_=400,
    cxpb=0.7, mutpb=0.3, ngen=500,
    verbose=True,
)

# Extract Pareto front
pareto_front = tools.sortNondominated(result_pop, len(result_pop), first_front_only=True)[0]
```

### Strengths

- Large populations produce well-distributed Pareto fronts
- NSGA-III handles many-objective problems (4+ objectives)
- Flexible genetic operators (custom crossover/mutation for domain-specific constraints)
- Fast: 200 population x 500 generations x 30ms = ~50 minutes

---

## BoTorch

### When to Use

- Evaluations are extremely expensive (HPC FEM simulations, hours each)
- Budget of 20-200 total evaluations
- Need uncertainty estimates on the Pareto front
- Need to identify which candidates to evaluate next (active learning)

### Configuration

```python
import torch
from botorch.models import SingleTaskGP
from botorch.models.transforms import Standardize, Normalize
from botorch.acquisition.multi_objective import qNoisyExpectedHypervolumeImprovement
from botorch.optim import optimize_acq_function
from botorch.utils.multi_objective.hypervolume import Hypervolume
from gpytorch.mlls import ExactMarginalLogLikelihood

# Initial data (e.g., from LHS sampling)
train_X = torch.tensor(initial_params, dtype=torch.double)  # (n, 4)
train_Y = torch.tensor(initial_objectives, dtype=torch.double)  # (n, 2)

# Reference point for hypervolume (worst acceptable values)
ref_point = torch.tensor([20.0, 365.0])  # 20mm settlement, 365 days

for iteration in range(50):
    # Fit Gaussian Process
    model = SingleTaskGP(
        train_X, train_Y,
        input_transform=Normalize(d=4),
        outcome_transform=Standardize(m=2),
    )
    mll = ExactMarginalLogLikelihood(model.likelihood, model)
    fit_gpytorch_mll(mll)

    # Acquisition: maximize expected hypervolume improvement
    acq_func = qNoisyExpectedHypervolumeImprovement(
        model=model,
        ref_point=ref_point,
        X_baseline=train_X,
        prune_baseline=True,
    )

    # Find next batch of candidates
    bounds = torch.tensor([[5.0, 0.1, -15.0, 0.5],
                           [9.0, 0.45, -8.0, 1.0]], dtype=torch.double)
    candidates, _ = optimize_acq_function(
        acq_function=acq_func,
        bounds=bounds,
        q=4,  # Batch of 4 parallel evaluations
        num_restarts=20,
        raw_samples=512,
    )

    # Evaluate candidates (expensive FEM simulations)
    new_Y = evaluate_batch(candidates)

    # Update dataset
    train_X = torch.cat([train_X, candidates])
    train_Y = torch.cat([train_Y, new_Y])

    # Track hypervolume
    hv = Hypervolume(ref_point)
    pareto_mask = is_non_dominated(train_Y)
    current_hv = hv.compute(train_Y[pareto_mask])
    print(f"Iteration {iteration}: HV = {current_hv:.4f}, Pareto size = {pareto_mask.sum()}")
```

### Strengths

- Maximum sample efficiency (each evaluation is optimally chosen to improve the Pareto front)
- Uncertainty quantification on the Pareto front (GP posterior)
- Batch acquisition enables parallel evaluation of multiple candidates
- Principled exploration-exploitation trade-off via acquisition function

---

## Performance Comparison

### Benchmark: 4-Parameter Poroelasticity Optimization

| Metric | Optuna (200 trials) | DEAP (100K evals) | BoTorch (100 evals) |
|--------|--------------------|--------------------|---------------------|
| Pareto front size | 15-25 | 80-120 | 20-30 |
| Hypervolume (normalized) | 0.85 | 0.92 | 0.88 |
| Wall-clock time (FEM) | ~100 hours | N/A (too slow) | ~50 hours |
| Wall-clock time (FNO) | ~10 min | ~50 min | ~5 min + GP fitting |
| Pareto front uniformity | Moderate | High | Moderate |
| Uncertainty estimates | No | No | Yes |

---

## Integration with Platform

All three frameworks are wrapped behind the `OptimizationPort` interface:

```python
class OptimizationPort(Protocol):
    def optimize(
        self,
        objectives: list[ObjectiveConfig],
        parameter_space: ParameterSpace,
        constraints: list[ConstraintConfig] | None = None,
        budget: int = 100,
    ) -> OptimizationResult: ...

class OptimizationResult:
    pareto_front: list[ParetoSolution]
    hypervolume: float
    total_evaluations: int
    convergence_history: list[float]
```

The application layer automatically selects the framework based on:
1. Solver type (FEM -> Optuna/BoTorch, Surrogate -> DEAP)
2. User preference (explicit framework selection)
3. Evaluation budget (< 200 -> BoTorch, 200-1000 -> Optuna, > 1000 -> DEAP)

---

## References

- ADR-012: Multi-Objective Optimization Framework Comparison
- Deb et al., "NSGA-II" (2002)
- Daulton et al., "qNEHVI" (NeurIPS 2021)
- Akiba et al., "Optuna: A Next-generation Hyperparameter Optimization Framework" (KDD 2019)
