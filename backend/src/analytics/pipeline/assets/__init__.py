"""Dagster software-defined assets for the poroelasticity ML pipeline."""

from .deep_learning import train_fno, train_pinn
from .optimization import bayesian_optimization_results
from .sensitivity import sensitivity_indices
from .surrogate_model import trained_surrogate_models
from .training_data import training_features, training_targets
from .validation import surrogate_validation_report

__all__ = [
    "training_features",
    "training_targets",
    "trained_surrogate_models",
    "train_fno",
    "train_pinn",
    "sensitivity_indices",
    "bayesian_optimization_results",
    "surrogate_validation_report",
]
