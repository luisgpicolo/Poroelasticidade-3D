"""Dagster Definitions for the poroelasticity MLOps pipeline.

Central entry point that assembles all assets, jobs, schedules, sensors,
and resources into a single Dagster Definitions object for deployment.
"""

from __future__ import annotations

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
from .io_managers import hdf5_io_manager, minio_io_manager
from .resources import (
    DatabaseResource,
    FEMSolverResource,
    MLflowTrackerResource,
)
from .schedules import daily_validation_schedule, weekly_retraining_schedule
from .sensors import model_quality_sensor, new_fem_data_sensor

# ---------------------------------------------------------------------------
# Asset list
# ---------------------------------------------------------------------------
all_assets = [
    training_features,
    training_targets,
    trained_surrogate_models,
    train_fno,
    train_pinn,
    sensitivity_indices,
    bayesian_optimization_results,
    surrogate_validation_report,
]

# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------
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

# ---------------------------------------------------------------------------
# Definitions
# ---------------------------------------------------------------------------
defs = dagster.Definitions(
    assets=all_assets,
    jobs=[
        full_pipeline_job,
        training_only_job,
        deep_learning_job,
        analysis_only_job,
        validation_only_job,
    ],
    schedules=[
        weekly_retraining_schedule,
        daily_validation_schedule,
    ],
    sensors=[
        new_fem_data_sensor,
        model_quality_sensor,
    ],
    resources={
        "mlflow_tracker": MLflowTrackerResource(),
        "fem_solver": FEMSolverResource(),
        "database": DatabaseResource(),
        "io_manager": hdf5_io_manager,
        "minio_io_manager": minio_io_manager,
    },
)
