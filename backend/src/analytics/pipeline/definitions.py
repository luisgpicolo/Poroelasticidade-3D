"""Dagster Definitions for the poroelasticity MLOps pipeline.

Central entry point that assembles all assets, jobs, schedules, sensors,
and resources into a single Dagster Definitions object for deployment
(``dagster-webserver -m src.analytics.pipeline.definitions``).

Note for maintainers: do NOT add ``from __future__ import annotations``
to the asset modules. Dagster validates asset signatures at load time
and rejects string (deferred) annotations on the ``context`` parameter,
as well as parametrised ``npt.NDArray[...]`` input/output annotations.
Asset signatures must use runtime-evaluated annotations with plain
``np.ndarray`` / ``dict`` containers.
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
from .io_managers import hdf5_io_manager, minio_io_manager
from .jobs import (
    analysis_only_job,
    deep_learning_job,
    full_pipeline_job,
    training_only_job,
    validation_only_job,
)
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
