"""Dagster asset for Bayesian optimization.

Runs multi-objective Bayesian optimization via the OptunaOptimizer adapter
to find optimal reservoir parameters on a Pareto front.
"""

from __future__ import annotations

import time
from typing import Any

import dagster

from src.analytics.pipeline.resources import MLflowTrackerResource


@dagster.asset(
    group_name="analysis",
    description=(
        "Run multi-objective Bayesian optimization to find optimal "
        "reservoir parameters (minimize displacement, maximize "
        "consolidation time) using Optuna TPE/NSGA-II sampler."
    ),
    compute_kind="optuna",
)
def bayesian_optimization_results(
    context: dagster.AssetExecutionContext,
    sensitivity_indices: dict[str, Any],
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[dict[str, Any]]:
    """Run multi-objective Bayesian optimization.

    Delegates to ``OptunaOptimizer`` which uses NSGA-II for multi-objective
    and TPE for single-objective optimization.

    Objectives:
    - Minimize max_displacement (subsidence minimization)
    - Maximize consolidation_time (stability maximization)

    Results are logged to MLflow and the Pareto front is returned.
    """
    from src.analytics.adapters.optuna_optimizer import OptunaOptimizer

    n_trials = 200
    n_objectives = 2
    context.log.info(
        "Starting Optuna optimization via adapter (%d trials, %d objectives)",
        n_trials,
        n_objectives,
    )

    t_start = time.perf_counter()

    optimizer = OptunaOptimizer()
    raw_result = optimizer.optimize(
        n_trials=n_trials,
        n_objectives=n_objectives,
    )

    elapsed = time.perf_counter() - t_start

    pareto_front = raw_result.get("pareto_front", [])
    n_pareto = len(pareto_front)

    # Extract best solutions
    best_displacement = (
        min(pareto_front, key=lambda x: x["displacement"]) if pareto_front else {}
    )
    best_consolidation = (
        max(pareto_front, key=lambda x: x.get("consolidation_time", 0))
        if pareto_front
        else {}
    )

    results = {
        "n_trials": n_trials,
        "n_pareto_solutions": n_pareto,
        "pareto_front": pareto_front,
        "best_displacement": best_displacement,
        "best_consolidation": best_consolidation,
        "optimization_time_seconds": round(elapsed, 2),
        "parameter_importance": raw_result.get("parameter_importance", {}),
    }

    # Log to MLflow
    tracker = mlflow_tracker.get_tracker()
    with tracker.start_run(
        run_name="bayesian-optimization",
        tags={"pipeline": "dagster", "analysis_type": "optimization"},
    ) as run:
        run.log_params({
            "n_trials": n_trials,
            "sampler": "NSGA-II",
            "n_objectives": n_objectives,
        })
        metrics: dict[str, float] = {
            "n_pareto_solutions": float(n_pareto),
            "optimization_time_seconds": round(elapsed, 2),
        }
        if best_displacement:
            metrics["best_displacement"] = best_displacement.get("displacement", 0.0)
        if best_consolidation:
            metrics["best_consolidation_time"] = best_consolidation.get(
                "consolidation_time", 0.0
            )
        run.log_metrics(metrics)

    context.log.info(
        "Optimization complete: %d Pareto solutions in %.2fs",
        n_pareto,
        elapsed,
    )
    if best_displacement:
        context.log.info(
            "  Best displacement: %.6e",
            best_displacement.get("displacement", 0.0),
        )

    return dagster.Output(
        results,
        metadata={
            "n_pareto_solutions": dagster.MetadataValue.int(n_pareto),
            "best_displacement": dagster.MetadataValue.float(
                best_displacement.get("displacement", 0.0) if best_displacement else 0.0
            ),
            "optimization_time_seconds": dagster.MetadataValue.float(elapsed),
        },
    )
