"""Dagster asset for Bayesian optimization.

Runs multi-objective Bayesian optimization using Optuna to find
optimal reservoir parameters on a Pareto front, using the trained
surrogate model (or Terzaghi analytical solution) as the objective.
"""

from __future__ import annotations

import math
import time
from typing import Any

import dagster
import numpy as np


def _terzaghi_metrics(
    k: float, E: float, alpha: float, phi: float, nu: float,
    P0: float = 1e6, H: float = 1.0, mu_f: float = 1e-3,
    total_time: float = 10.0, n_fourier: int = 20,
) -> tuple[float, float, float]:
    """Terzaghi analytical consolidation metrics."""
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    K_f, K_s = 2.2e9, 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)
    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]
    T_final = cv * total_time / (H * H) if H > 0 else 0.0
    U_final = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_final) for M in Ms)
    max_disp = mv * P0 * H * U_final
    max_pres = 0.0
    for zN in [i / 20.0 for i in range(21)]:
        p_val = sum(
            (2.0 / M) * math.sin(M * zN) * math.exp(-M ** 2 * T_final) for M in Ms
        ) * P0
        if abs(p_val) > abs(max_pres):
            max_pres = abs(p_val)
    t_low, t_high = 0.0, total_time * 100
    t90 = t_high
    for _ in range(80):
        t_mid = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid / (H * H) if H > 0 else 0.0
        U_mid = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid) for M in Ms)
        if U_mid < 0.9:
            t_low = t_mid
        else:
            t_high = t_mid
            t90 = t_mid
    if cv < 1e-30:
        t90 = float("inf")
    return float(max_disp), float(max_pres), float(t90)


@dagster.asset(
    group_name="analysis",
    description=(
        "Run multi-objective Bayesian optimization to find optimal "
        "reservoir parameters (minimize displacement, maximize "
        "consolidation time) using Optuna TPE sampler."
    ),
    compute_kind="optuna",
)
def bayesian_optimization_results(
    context: dagster.AssetExecutionContext,
    sensitivity_indices: dict[str, Any],
    mlflow_tracker: dagster.ResourceParam["MLflowTrackerResource"],
) -> dagster.Output[dict[str, Any]]:
    """Run multi-objective Bayesian optimization.

    Objectives:
    - Minimize max_displacement (subsidence minimization)
    - Maximize consolidation_time (stability maximization)

    Uses Optuna's TPESampler for efficient exploration of the
    5-dimensional parameter space. Results are logged to MLflow
    and the Pareto front is returned.
    """
    import optuna
    from optuna.samplers import TPESampler

    optuna.logging.set_verbosity(optuna.logging.WARNING)

    n_trials = 200
    context.log.info("Starting multi-objective optimization with %d trials", n_trials)

    def objective(trial: optuna.Trial) -> tuple[float, float]:
        k = trial.suggest_float("log_permeability", -16, -12)
        E = trial.suggest_float("log_young_modulus", 8, np.log10(50e9))
        alpha = trial.suggest_float("biot_coefficient", 0.3, 1.0)
        phi = trial.suggest_float("porosity", 0.05, 0.45)
        nu = trial.suggest_float("poisson_ratio", 0.1, 0.35)

        d, p, t = _terzaghi_metrics(10**k, 10**E, alpha, phi, nu)

        if not np.isfinite(d) or not np.isfinite(t):
            return float("inf"), 0.0

        return d, -t  # minimize displacement, minimize -consolidation_time

    t_start = time.perf_counter()

    study = optuna.create_study(
        directions=["minimize", "minimize"],
        sampler=TPESampler(seed=42, multivariate=True),
        study_name="poroelastic-multi-objective",
    )
    study.optimize(objective, n_trials=n_trials, show_progress_bar=False)

    elapsed = time.perf_counter() - t_start

    # Extract Pareto front
    pareto_trials = study.best_trials
    pareto_front = []
    for trial in pareto_trials:
        pareto_front.append({
            "params": trial.params,
            "displacement": trial.values[0],
            "consolidation_time": -trial.values[1],
            "trial_number": trial.number,
        })

    # Single-objective best results
    best_displacement = min(pareto_front, key=lambda x: x["displacement"])
    best_consolidation = max(pareto_front, key=lambda x: x["consolidation_time"])

    results = {
        "n_trials": n_trials,
        "n_pareto_solutions": len(pareto_front),
        "pareto_front": pareto_front,
        "best_displacement": best_displacement,
        "best_consolidation": best_consolidation,
        "optimization_time_seconds": round(elapsed, 2),
    }

    # Log to MLflow
    tracker = mlflow_tracker.get_tracker()
    with tracker.start_run(
        run_name="bayesian-optimization",
        tags={"pipeline": "dagster", "analysis_type": "optimization"},
    ) as run:
        run.log_params({
            "n_trials": n_trials,
            "sampler": "TPE",
            "n_objectives": 2,
        })
        run.log_metrics({
            "n_pareto_solutions": len(pareto_front),
            "best_displacement": best_displacement["displacement"],
            "best_consolidation_time": best_consolidation["consolidation_time"],
            "optimization_time_seconds": round(elapsed, 2),
        })

    context.log.info(
        "Optimization complete: %d Pareto solutions in %.2fs",
        len(pareto_front),
        elapsed,
    )
    context.log.info(
        "  Best displacement: %.6e (k=%.2e, E=%.2e)",
        best_displacement["displacement"],
        10 ** best_displacement["params"]["log_permeability"],
        10 ** best_displacement["params"]["log_young_modulus"],
    )

    return dagster.Output(
        results,
        metadata={
            "n_pareto_solutions": dagster.MetadataValue.int(len(pareto_front)),
            "best_displacement": dagster.MetadataValue.float(
                best_displacement["displacement"]
            ),
            "optimization_time_seconds": dagster.MetadataValue.float(elapsed),
        },
    )
