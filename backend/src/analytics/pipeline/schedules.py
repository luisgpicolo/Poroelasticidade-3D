"""Dagster schedules for periodic pipeline execution.

Defines weekly retraining schedules to keep surrogate models
up-to-date with the latest FEM simulation data.
"""

import dagster

from .jobs import full_pipeline_job, validation_only_job


@dagster.schedule(
    name="weekly_retraining_schedule",
    job=full_pipeline_job,
    cron_schedule="0 2 * * 0",  # Every Sunday at 02:00 UTC
    description=(
        "Weekly retraining of surrogate models. Runs every Sunday at "
        "02:00 UTC to regenerate training data, retrain all model "
        "architectures, re-evaluate, and update the model registry."
    ),
    default_status=dagster.DefaultScheduleStatus.STOPPED,
    execution_timezone="UTC",
)
def weekly_retraining_schedule(
    context: dagster.ScheduleEvaluationContext,
) -> dagster.RunRequest:
    """Trigger a full retraining pipeline run on a weekly basis.

    This schedule materialises all assets in the pipeline:
    1. training_features -> training_targets (data generation)
    2. trained_surrogate_models (model training + MLflow logging)
    3. sensitivity_indices (Sobol analysis)
    4. bayesian_optimization_results (parameter optimization)
    5. surrogate_validation_report (model validation)

    The schedule is stopped by default and must be explicitly started
    in the Dagster UI or via the CLI.
    """
    return dagster.RunRequest(
        run_key=f"weekly-retrain-{context.scheduled_execution_time.isoformat()}",
        run_config={},
        tags={
            "trigger": "weekly_schedule",
            "scheduled_time": context.scheduled_execution_time.isoformat(),
        },
    )


@dagster.schedule(
    name="daily_validation_schedule",
    job=validation_only_job,
    cron_schedule="0 6 * * *",  # Every day at 06:00 UTC
    description=(
        "Daily validation of deployed surrogate models. Checks model "
        "accuracy against fresh analytical solutions to detect drift."
    ),
    default_status=dagster.DefaultScheduleStatus.STOPPED,
    execution_timezone="UTC",
)
def daily_validation_schedule(
    context: dagster.ScheduleEvaluationContext,
) -> dagster.RunRequest:
    """Trigger a validation-only pipeline run daily.

    Materialises only the validation report asset to check if the
    currently deployed model still meets accuracy thresholds.
    """
    return dagster.RunRequest(
        run_key=f"daily-validate-{context.scheduled_execution_time.isoformat()}",
        run_config={},
        tags={
            "trigger": "daily_validation",
            "scheduled_time": context.scheduled_execution_time.isoformat(),
        },
    )
