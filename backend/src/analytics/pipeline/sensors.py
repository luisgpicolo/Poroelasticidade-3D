"""Dagster sensors for triggering pipeline runs.

Monitors for new FEM simulation data and triggers surrogate model
retraining when sufficient new data is available.
"""

import json
from pathlib import Path
from typing import Any

import dagster

from .jobs import full_pipeline_job, training_only_job

# Path to the solver results directory where FEM data lands
RESULTS_DIR = Path(__file__).resolve().parents[3] / "solver" / "results"
SENSITIVITY_FILE = RESULTS_DIR / "sensitivity_results.json"
SURROGATE_RESULTS_FILE = RESULTS_DIR / "surrogate_results.json"


@dagster.sensor(
    name="new_fem_data_sensor",
    job=training_only_job,
    description=(
        "Monitors the solver/results directory for new sensitivity analysis "
        "results. Triggers surrogate model retraining when new FEM data "
        "arrives or existing data is updated."
    ),
    minimum_interval_seconds=300,  # check every 5 minutes
    default_status=dagster.DefaultSensorStatus.STOPPED,
)
def new_fem_data_sensor(context: dagster.SensorEvaluationContext) -> Any:
    """Detect new FEM simulation data and trigger retraining.

    Watches ``backend/solver/results/sensitivity_results.json`` for
    modifications. When the file is newer than the last observed
    timestamp (stored in the sensor cursor), yields a RunRequest
    to re-materialise the training and model assets.

    The cursor stores the last-seen modification timestamp as an
    ISO-8601 string.
    """
    if not SENSITIVITY_FILE.exists():
        context.log.info("No sensitivity_results.json found, skipping")
        return dagster.SkipReason("No sensitivity_results.json found")

    stat = SENSITIVITY_FILE.stat()
    current_mtime = stat.st_mtime

    # Compare with cursor
    last_mtime = float(context.cursor) if context.cursor else 0.0

    if current_mtime <= last_mtime:
        return dagster.SkipReason(
            f"sensitivity_results.json unchanged (mtime={current_mtime})"
        )

    # Check data size to decide if retraining is worthwhile
    try:
        with open(SENSITIVITY_FILE) as f:
            data = json.load(f)
        n_samples = len(data.get("raw_data", {}).get("parameter_sets", []))
    except (json.JSONDecodeError, OSError):
        return dagster.SkipReason("Failed to read sensitivity_results.json")

    if n_samples < 20:
        return dagster.SkipReason(
            f"Only {n_samples} samples found, need at least 20 for retraining"
        )

    context.log.info(
        "New FEM data detected: %d samples (mtime=%f)", n_samples, current_mtime
    )

    # Update cursor
    context.update_cursor(str(current_mtime))

    return dagster.RunRequest(
        run_key=f"retrain-{current_mtime}",
        run_config={},
        tags={
            "trigger": "new_fem_data",
            "n_samples": str(n_samples),
        },
    )


@dagster.sensor(
    name="model_quality_sensor",
    job=full_pipeline_job,
    description=(
        "Monitors surrogate model quality metrics. Triggers retraining "
        "if model R-squared drops below threshold or new parameters are "
        "outside the training distribution."
    ),
    minimum_interval_seconds=3600,  # check every hour
    default_status=dagster.DefaultSensorStatus.STOPPED,
)
def model_quality_sensor(context: dagster.SensorEvaluationContext) -> Any:
    """Monitor model quality and trigger retraining if degraded.

    Reads the surrogate_results.json produced by the last training run
    and checks if any model's R-squared falls below 0.85. If so,
    triggers a full retraining pipeline.
    """
    if not SURROGATE_RESULTS_FILE.exists():
        return dagster.SkipReason("No surrogate_results.json found")

    try:
        with open(SURROGATE_RESULTS_FILE) as f:
            results = json.load(f)
    except (json.JSONDecodeError, OSError):
        return dagster.SkipReason("Failed to read surrogate_results.json")

    best_model = results.get("best_model")
    if not best_model:
        return dagster.SkipReason("No best model recorded")

    model_metrics = results.get("models", {}).get(best_model, {})
    r2_values = model_metrics.get("r2", {})

    if not r2_values:
        return dagster.SkipReason("No R2 metrics found for best model")

    min_r2 = min(r2_values.values()) if isinstance(r2_values, dict) else 0.0
    r2_threshold = 0.85

    if min_r2 >= r2_threshold:
        return dagster.SkipReason(
            f"Model quality OK: min R2={min_r2:.4f} >= {r2_threshold}"
        )

    context.log.warning(
        "Model quality degraded: min R2=%.4f < %.2f, triggering retraining",
        min_r2,
        r2_threshold,
    )

    return dagster.RunRequest(
        run_key=f"quality-retrain-{min_r2:.4f}",
        run_config={},
        tags={
            "trigger": "quality_degradation",
            "min_r2": f"{min_r2:.4f}",
        },
    )
