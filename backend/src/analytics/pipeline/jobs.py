"""Dagster asset jobs for the poroelasticity ML pipeline.

Jobs live in their own module (instead of ``definitions.py``) so that
schedules and sensors can import them as explicit targets without
creating a circular import with the Definitions entry point.
"""

import dagster

from .assets import (
    bayesian_optimization_results,
    sensitivity_indices,
    surrogate_validation_report,
    train_fno,
    train_pinn,
    trained_surrogate_models,
    training_features,
    training_targets,
)

full_pipeline_job = dagster.define_asset_job(
    name="full_ml_pipeline",
    selection=dagster.AssetSelection.all(),
    description=(
        "Run the complete ML pipeline: data generation -> training -> "
        "sensitivity analysis -> optimization -> validation."
    ),
    tags={"pipeline": "full"},
)

training_only_job = dagster.define_asset_job(
    name="training_only",
    selection=dagster.AssetSelection.assets(
        training_features, training_targets, trained_surrogate_models
    ),
    description="Generate training data and train surrogate models.",
    tags={"pipeline": "training"},
)

analysis_only_job = dagster.define_asset_job(
    name="analysis_only",
    selection=dagster.AssetSelection.assets(
        sensitivity_indices, bayesian_optimization_results
    ),
    description="Run sensitivity analysis and Bayesian optimization.",
    tags={"pipeline": "analysis"},
)

validation_only_job = dagster.define_asset_job(
    name="validation_only",
    selection=dagster.AssetSelection.assets(surrogate_validation_report),
    description="Validate surrogate model accuracy.",
    tags={"pipeline": "validation"},
)

deep_learning_job = dagster.define_asset_job(
    name="deep_learning_training",
    selection=dagster.AssetSelection.assets(train_fno, train_pinn),
    description="Train the FNO and PINN deep learning surrogates (requires PyTorch).",
    tags={"pipeline": "deep_learning"},
)
