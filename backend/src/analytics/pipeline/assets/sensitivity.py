"""Dagster asset for global sensitivity analysis.

Runs Sobol variance-based sensitivity analysis via the SobolSensitivityAdapter
to quantify the influence of each material parameter on the output quantities.
"""

from __future__ import annotations

import time
from typing import Any

import dagster
import numpy as np

from src.analytics.pipeline.resources import MLflowTrackerResource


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
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[dict[str, Any]]:
    """Compute first-order and total-order Sobol sensitivity indices.

    Delegates to ``SobolSensitivityAdapter`` which uses Saltelli sampling
    and SALib's Sobol analyser.  The five input parameters are:
    - permeability (log-uniform)
    - Young's modulus (log-uniform)
    - Biot coefficient (uniform)
    - porosity (uniform)
    - Poisson's ratio (uniform)
    """
    from src.analytics.adapters.sobol_sensitivity import SobolSensitivityAdapter

    n_samples = 512
    context.log.info(
        "Starting Sobol sensitivity analysis via adapter (N=%d)", n_samples,
    )

    t_start = time.perf_counter()

    adapter = SobolSensitivityAdapter()
    raw_result = adapter.run_analysis(n_samples=n_samples)

    elapsed = time.perf_counter() - t_start
    n_evals = raw_result["n_evaluations"]
    context.log.info("Evaluation completed in %.2f seconds", elapsed)

    # Reformat for downstream compatibility: dict-based S1/ST per QoI
    param_names = raw_result["parameters"]
    results: dict[str, Any] = {"parameters": param_names}

    for target_name, qoi_data in raw_result["outputs"].items():
        results[target_name] = {
            "S1": dict(zip(param_names, qoi_data["S1"])),
            "ST": dict(zip(param_names, qoi_data["ST"])),
            "S1_conf": dict(zip(param_names, qoi_data["S1_conf"])),
            "ST_conf": dict(zip(param_names, qoi_data["ST_conf"])),
        }

        st_values = qoi_data["ST"]
        most_influential_idx = int(np.argmax(st_values))
        context.log.info(
            "  %s: most influential = %s (ST=%.3f)",
            target_name,
            param_names[most_influential_idx],
            st_values[most_influential_idx],
        )

    # Log to MLflow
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

        for target_name, qoi_data in raw_result["outputs"].items():
            for j, pname in enumerate(param_names):
                run.log_metric(f"S1_{target_name}_{pname}", float(qoi_data["S1"][j]))
                run.log_metric(f"ST_{target_name}_{pname}", float(qoi_data["ST"][j]))

        run.log_metric("analysis_time_seconds", elapsed)

    return dagster.Output(
        results,
        metadata={
            "n_evaluations": dagster.MetadataValue.int(n_evals),
            "analysis_time_seconds": dagster.MetadataValue.float(elapsed),
        },
    )
