# ADR 012: Multi-Objective Optimization Framework Comparison (Optuna + DEAP + BoTorch)

## Status

**Accepted** - 2026-06-23

## Context

The Poroelasticidade-3D platform requires multi-objective optimization capabilities for engineering design problems in poroelasticity, such as:

- **Minimize settlement** (maximum displacement) while **minimizing material cost** (Young's modulus proxy)
- **Maximize consolidation speed** (time to 90% dissipation) while **minimizing pore pressure gradient** (stability)
- **Optimize permeability distribution** to minimize both total settlement and differential settlement across a foundation

These are inherently multi-objective problems with conflicting objectives, requiring Pareto front generation rather than single-objective minimization. The optimization must:

- Handle expensive function evaluations (each evaluation is either a FEniCSx simulation or FNO inference)
- Support constraints (minimum safety factor, maximum pressure limits)
- Generate well-distributed Pareto fronts for decision support
- Scale from 2 to 10+ decision variables (material properties, geometry parameters, loading conditions)
- Support both gradient-free (FEM) and gradient-based (surrogate) optimization

## Decision

We adopt a **three-framework strategy**, using each framework for its strengths:

### 1. Optuna -- Primary Framework for Bayesian Optimization

- **Role**: Sample-efficient optimization when each evaluation is expensive (FEM simulations)
- **Algorithm**: TPE (Tree-structured Parzen Estimator) for single-objective, NSGA-II integration for multi-objective
- **Strengths**: Built-in pruning (early stopping of unpromising trials), dashboard (Optuna Dashboard), database-backed study persistence, distributed execution
- **Use case**: Parameter optimization with FEniCSx (minutes per evaluation), hyperparameter tuning for FNO surrogates

```python
import optuna

def objective(trial):
    E = trial.suggest_float("youngs_modulus", 1e5, 1e8, log=True)
    k = trial.suggest_float("permeability", 1e-15, 1e-10, log=True)
    alpha = trial.suggest_float("biot_coefficient", 0.5, 1.0)

    result = run_simulation(E=E, k=k, alpha=alpha)

    return result.max_settlement, result.consolidation_time

study = optuna.create_study(
    directions=["minimize", "minimize"],
    sampler=optuna.samplers.NSGAIISampler(),
    storage="postgresql://poro3d:pass@localhost/optuna",
)
study.optimize(objective, n_trials=200)
```

### 2. DEAP -- Evolutionary Algorithms for Complex Pareto Fronts

- **Role**: Large-population evolutionary optimization when more evaluations are affordable (FNO surrogate)
- **Algorithm**: NSGA-II, NSGA-III (many-objective), SPEA2
- **Strengths**: Flexible genetic operators (crossover, mutation), support for constrained optimization via feasibility rules, large population sizes for well-distributed Pareto fronts
- **Use case**: Optimization with FNO surrogate (milliseconds per evaluation), where thousands of evaluations are feasible

```python
from deap import base, creator, tools, algorithms

creator.create("FitnessMulti", base.Fitness, weights=(-1.0, -1.0))
creator.create("Individual", list, fitness=creator.FitnessMulti)

def evaluate(individual):
    E, k, alpha = individual
    result = fno_surrogate.predict(E=E, k=k, alpha=alpha)
    return result.max_settlement, result.consolidation_time

# NSGA-II with 200 individuals, 500 generations
pop = toolbox.population(n=200)
result_pop, logbook = algorithms.eaMuPlusLambda(
    pop, toolbox, mu=200, lambda_=400,
    cxpb=0.7, mutpb=0.3, ngen=500
)
pareto_front = tools.sortNondominated(result_pop, len(result_pop), first_front_only=True)[0]
```

### 3. BoTorch -- Bayesian Optimization with Uncertainty

- **Role**: Sample-efficient multi-objective Bayesian optimization with uncertainty-aware acquisition functions
- **Algorithm**: qNEHVI (q-Noisy Expected Hypervolume Improvement), qParEGO
- **Strengths**: Gaussian Process surrogate with uncertainty, batch acquisition (evaluate multiple candidates in parallel), handles noisy objectives, built on PyTorch (GPU-accelerated)
- **Use case**: When both FEM accuracy and sample efficiency are critical (expensive FEM + need for confidence in the Pareto front)

```python
import torch
from botorch.models import SingleTaskGP
from botorch.acquisition.multi_objective import qNoisyExpectedHypervolumeImprovement
from botorch.optim import optimize_acq_function

# Fit GP to existing data
model = SingleTaskGP(train_X, train_Y)

# Acquisition function: maximize hypervolume improvement
acq_func = qNoisyExpectedHypervolumeImprovement(
    model=model,
    ref_point=torch.tensor([10.0, 100.0]),  # reference point for hypervolume
    X_baseline=train_X,
)

# Optimize acquisition to find next batch of candidates
candidates, _ = optimize_acq_function(
    acq_function=acq_func,
    bounds=bounds,
    q=4,  # batch of 4 candidates
    num_restarts=20,
)
```

### Framework Selection Matrix

| Criterion | Optuna | DEAP | BoTorch |
|-----------|--------|------|---------|
| Evaluation cost | High (FEM) | Low (Surrogate) | Very High (FEM + uncertainty) |
| Evaluations available | 50-500 | 1000-100000 | 20-200 |
| Objectives | 2-3 | 2-10+ | 2-4 |
| Uncertainty quantification | No | No | Yes (GP posterior) |
| Parallelism | Database-backed | Population-level | Batch acquisition |
| Constraints | Pruning-based | Feasibility rules | Posterior constraint |
| Best for | Parameter sweeps | Pareto front exploration | Expensive + uncertain |

### Integration with Platform

All three frameworks are wrapped in a common `OptimizationPort` interface (hexagonal architecture):

```python
class OptimizationPort(Protocol):
    def optimize(
        self,
        objectives: list[Callable],
        bounds: dict[str, tuple[float, float]],
        constraints: list[Callable] | None = None,
        n_evaluations: int = 100,
    ) -> ParetoFront: ...

class OptunaOptimizer(OptimizationPort): ...
class DEAPOptimizer(OptimizationPort): ...
class BoTorchOptimizer(OptimizationPort): ...
```

The application layer selects the appropriate optimizer based on the evaluation cost and user preference.

## Alternatives Considered

### pymoo

- **Pros**: Comprehensive multi-objective optimization library, NSGA-II/III built-in, good visualization, active development.
- **Cons**: Overlaps significantly with DEAP for evolutionary algorithms, less flexible for custom operators, no Bayesian optimization support.
- **Verdict**: Rejected. DEAP provides equivalent evolutionary algorithm capabilities with more flexibility for custom genetic operators.

### PlatEMO / jMetal (via Python bindings)

- **Pros**: Extensive algorithm libraries (50+ multi-objective algorithms), well-benchmarked.
- **Cons**: Java/MATLAB-based with limited Python integration, additional language dependency, less active Python community.
- **Verdict**: Rejected. Python-native solutions are preferred for stack consistency.

### Ax (by Meta)

- **Pros**: Production-grade Bayesian optimization, excellent API, supports multi-objective, built-in scheduling.
- **Cons**: Heavy dependency (BoTorch + Ax adds abstraction layers), opinionated API that may conflict with the hexagonal architecture's port abstraction.
- **Verdict**: Rejected in favor of direct BoTorch usage, which provides more control over GP model selection and acquisition function customization.

## Consequences

### Positive

- **Coverage**: Three frameworks cover the full spectrum from cheap (DEAP + surrogate) to expensive (BoTorch + FEM) optimization scenarios.
- **Pareto front quality**: DEAP's large populations generate well-distributed Pareto fronts; BoTorch's acquisition functions find high-quality non-dominated solutions with minimal evaluations.
- **Scalability**: Optuna's database-backed studies enable distributed optimization across multiple workers.
- **Uncertainty**: BoTorch provides confidence intervals on the Pareto front, critical for engineering decision-making.
- **Visualization**: All three frameworks produce Pareto fronts that can be visualized in the React frontend.

### Negative

- **Three frameworks**: Three optimization libraries add dependency complexity and require team familiarity with each.
- **Framework selection complexity**: Users must understand which framework to use for their specific problem characteristics, or the system must automate this selection.
- **GP scalability**: BoTorch's Gaussian Process scales as O(n^3) with the number of observations; for problems requiring > 1000 evaluations, BoTorch becomes impractical.
- **Reproducibility**: Evolutionary algorithms (DEAP) are stochastic; reproducibility requires careful seed management and logging of random states.

## References

- Optuna documentation: https://optuna.readthedocs.io/
- DEAP documentation: https://deap.readthedocs.io/
- BoTorch documentation: https://botorch.org/docs/
- Deb et al., "A Fast and Elitist Multiobjective Genetic Algorithm: NSGA-II" (2002)
- Daulton et al., "Parallel Bayesian Optimization of Multiple Noisy Objectives with Expected Hypervolume Improvement" (NeurIPS 2021)
