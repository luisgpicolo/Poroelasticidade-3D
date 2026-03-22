"""Dagster asset for global sensitivity analysis.

Runs Sobol variance-based sensitivity analysis on the surrogate model
(or directly on the Terzaghi analytical solution) to quantify the
influence of each material parameter on the output quantities.
"""

from __future__ import annotations

import math
import time
from typing import Any

import dagster
import numpy as np
import numpy.typing as npt


def _terzaghi_metrics(
    k: float, E: float, alpha: float, phi: float, nu: float,
    P0: float = 1e6, H: float = 1.0, mu_f: float = 1e-3,
    total_time: float = 10.0, n_fourier: int = 20,
) -> tuple[float, float, float]:
    """Terzaghi analytical consolidation (see training_data.py for docs)."""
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
        "Run Sobol variance-based sensitivity analysis to quantify "
        "the influence of each material parameter on displacement, "
        "pressure, and consolidation time."
    ),
    compute_kind="SALib",
)
def sensitivity_indices(
    context: dagster.AssetExecutionContext,
    trained_surrogate_models: dict[str, Any],
    mlflow_tracker: dagster.ResourceParam["MLflowTrackerResource"],
) -> dagster.Output[dict[str, Any]]:
    """Compute first-order and total-order Sobol sensitivity indices.

    Uses Saltelli sampling to generate the parameter design matrix,
    evaluates the Terzaghi analytical model for each sample, then
    analyses the output variance decomposition.

    The five input parameters are:
    - permeability (log-uniform)
    - Young's modulus (log-uniform)
    - Biot coefficient (uniform)
    - porosity (uniform)
    - Poisson's ratio (uniform)
    """
    from SALib.analyze import sobol as sobol_analyze
    from SALib.sample import sobol as sobol_sample

    problem = {
        "num_vars": 5,
        "names": [
            "permeability",
            "young_modulus",
            "biot_coefficient",
            "porosity",
            "poisson_ratio",
        ],
        "bounds": [
            [-16, -12],  # log10(k)
            [8, np.log10(50e9)],  # log10(E)
            [0.3, 1.0],
            [0.05, 0.45],
            [0.1, 0.35],
        ],
    }

    n_samples = 512
    context.log.info(
        "Generating Saltelli samples: N=%d => %d evaluations",
        n_samples,
        n_samples * (2 * problem["num_vars"] + 2),
    )

    param_values = sobol_sample.sample(problem, n_samples, calc_second_order=False)
    n_evals = param_values.shape[0]

    # Evaluate model for each sample
    Y_disp = np.zeros(n_evals)
    Y_pres = np.zeros(n_evals)
    Y_t90 = np.zeros(n_evals)

    t_start = time.perf_counter()
    for i in range(n_evals):
        k = 10.0 ** param_values[i, 0]
        E = 10.0 ** param_values[i, 1]
        alpha = param_values[i, 2]
        phi = param_values[i, 3]
        nu = param_values[i, 4]

        d, p, t = _terzaghi_metrics(k, E, alpha, phi, nu)
        Y_disp[i] = d
        Y_pres[i] = p
        Y_t90[i] = t if np.isfinite(t) else 1e6

        if (i + 1) % 1000 == 0:
            context.log.info("  Evaluated %d/%d samples", i + 1, n_evals)

    elapsed = time.perf_counter() - t_start
    context.log.info("Evaluation completed in %.2f seconds", elapsed)

    # Sobol analysis
    results: dict[str, Any] = {"parameters": problem["names"]}
    target_map = {
        "displacement": Y_disp,
        "pressure": Y_pres,
        "consolidation_time": Y_t90,
    }

    tracker = mlflow_tracker.get_tracker()

    with tracker.start_run(
        run_name="sobol-sensitivity-analysis",
        tags={"pipeline": "dagster", "analysis_type": "sobol"},
    ) as run:
        run.log_params({
            "n_saltelli_samples": n_samples,
            "n_evaluations": n_evals,
            "method": "sobol",
        })

        for target_name, Y_vals in target_map.items():
            si = sobol_analyze.analyze(
                problem, Y_vals, calc_second_order=False, print_to_console=False
            )
            results[target_name] = {
                "S1": dict(zip(problem["names"], si["S1"].tolist())),
                "ST": dict(zip(problem["names"], si["ST"].tolist())),
                "S1_conf": dict(zip(problem["names"], si["S1_conf"].tolist())),
                "ST_conf": dict(zip(problem["names"], si["ST_conf"].tolist())),
            }

            # Log to MLflow
            for j, param_name in enumerate(problem["names"]):
                run.log_metric(f"S1_{target_name}_{param_name}", float(si["S1"][j]))
                run.log_metric(f"ST_{target_name}_{param_name}", float(si["ST"][j]))

            context.log.info(
                "  %s: most influential = %s (ST=%.3f)",
                target_name,
                problem["names"][int(np.argmax(si["ST"]))],
                float(np.max(si["ST"])),
            )

        run.log_metric("analysis_time_seconds", elapsed)

    return dagster.Output(
        results,
        metadata={
            "n_evaluations": dagster.MetadataValue.int(n_evals),
            "analysis_time_seconds": dagster.MetadataValue.float(elapsed),
        },
    )
