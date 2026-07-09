"""Application services for the Analytics bounded context.

These services orchestrate domain logic and delegate to ports for
infrastructure concerns (ML frameworks, registries, sensitivity tools).
"""

from __future__ import annotations

import logging
from typing import Any

import numpy as np
import numpy.typing as npt

from src.shared.contracts import SimulationCompletedContract

from ..domain.entities import (
    Prediction,
    SensitivityResult,
    SurrogateModelType,
    TrainingCandidate,
    TrainingRun,
    TrainingStatus,
)
from ..domain.ports import (
    MLModelPort,
    ModelRegistryPort,
    SensitivityAnalysisPort,
    TrainingCandidatePort,
    TrainingDataPort,
)

logger = logging.getLogger(__name__)


class TrainingDataCollectionService:
    """Registers completed simulations as surrogate training candidates.

    This service is the Analytics-side consumer of the
    ``SimulationCompletedContract`` published language: when the Simulation
    context reports a completed run, the simulation is persisted as a
    candidate sample for future surrogate training datasets. The effect is
    observable through ``list_candidates`` (and testable without any
    external infrastructure when backed by the in-memory adapter).

    Args:
        candidates: Port used to persist training candidates.
    """

    def __init__(self, candidates: TrainingCandidatePort) -> None:
        self._candidates = candidates

    async def register_completed_simulation(
        self, contract: SimulationCompletedContract
    ) -> TrainingCandidate:
        """Record a completed simulation as a pending training candidate.

        Args:
            contract: Published contract describing the completed simulation.

        Returns:
            The persisted ``TrainingCandidate``.
        """
        candidate = TrainingCandidate(
            simulation_id=str(contract.simulation_id),
            elapsed_seconds=contract.elapsed_seconds,
            result_summary=dict(contract.result_summary),
            status="pending",
        )
        stored = await self._candidates.add(candidate)
        logger.info(
            "Simulation %s registered as training candidate %s",
            contract.simulation_id,
            stored.id,
        )
        return stored

    async def list_candidates(
        self, *, status: str | None = None
    ) -> list[TrainingCandidate]:
        """Return the stored training candidates.

        Args:
            status: Optional status filter (e.g. "pending").

        Returns:
            List of candidates ordered by registration time.
        """
        return await self._candidates.list_candidates(status=status)


class SurrogateTrainingService:
    """Orchestrates surrogate model training workflows.

    Args:
        ml_model: Port for ML model training and inference.
        training_data: Port for dataset generation and storage.
        registry: Port for model versioning.
    """

    def __init__(
        self,
        ml_model: MLModelPort,
        training_data: TrainingDataPort,
        registry: ModelRegistryPort,
    ) -> None:
        self._ml_model = ml_model
        self._training_data = training_data
        self._registry = registry
        self._active_runs: dict[str, TrainingRun] = {}

    def train_fno(
        self,
        dataset_id: str,
        modes: int = 16,
        width: int = 64,
        epochs: int = 500,
        learning_rate: float = 1e-3,
    ) -> TrainingRun:
        """Train a Fourier Neural Operator surrogate.

        Args:
            dataset_id: Identifier of the training dataset.
            modes: Number of Fourier modes to retain.
            width: Channel width of the FNO layers.
            epochs: Number of training epochs.
            learning_rate: Optimizer learning rate.

        Returns:
            A TrainingRun tracking the execution.
        """
        logger.info("Starting FNO training on dataset %s", dataset_id)
        data = self._training_data.load_dataset(dataset_id)
        config: dict[str, Any] = {
            "model_type": SurrogateModelType.FNO.value,
            "modes": modes,
            "width": width,
            "epochs": epochs,
            "learning_rate": learning_rate,
        }
        training_array = np.array(data, dtype=np.float64)
        run = self._ml_model.train(config, training_array)
        self._active_runs[run.id] = run
        return run

    def train_pinn(
        self,
        dataset_id: str,
        layers: list[int] | None = None,
        epochs: int = 10000,
        learning_rate: float = 1e-3,
        pde_weight: float = 1.0,
        data_weight: float = 1.0,
    ) -> TrainingRun:
        """Train a Physics-Informed Neural Network surrogate.

        Args:
            dataset_id: Identifier of the training dataset.
            layers: Hidden layer sizes (default [64, 64, 64]).
            epochs: Number of training epochs.
            learning_rate: Optimizer learning rate.
            pde_weight: Weight for PDE residual loss term.
            data_weight: Weight for data-fitting loss term.

        Returns:
            A TrainingRun tracking the execution.
        """
        if layers is None:
            layers = [64, 64, 64]

        logger.info("Starting PINN training on dataset %s", dataset_id)
        data = self._training_data.load_dataset(dataset_id)
        config: dict[str, Any] = {
            "model_type": SurrogateModelType.PINN.value,
            "layers": layers,
            "epochs": epochs,
            "learning_rate": learning_rate,
            "pde_weight": pde_weight,
            "data_weight": data_weight,
        }
        training_array = np.array(data, dtype=np.float64)
        run = self._ml_model.train(config, training_array)
        self._active_runs[run.id] = run
        return run

    def get_training_status(self, run_id: str) -> TrainingStatus:
        """Query the current status of a training run.

        Args:
            run_id: Identifier of the training run.

        Returns:
            Current TrainingStatus.

        Raises:
            KeyError: If run_id is not found among active runs.
        """
        if run_id not in self._active_runs:
            raise KeyError(f"Training run {run_id} not found")
        return self._active_runs[run_id].status


class PredictionService:
    """Runs surrogate model inference and comparison against FEM."""

    def __init__(
        self,
        ml_model: MLModelPort,
        registry: ModelRegistryPort,
    ) -> None:
        self._ml_model = ml_model
        self._registry = registry

    def predict_with_surrogate(
        self,
        model_id: str,
        params: dict[str, float],
    ) -> Prediction:
        """Run inference using a registered surrogate model.

        Args:
            model_id: Identifier of the surrogate model.
            params: Physical input parameters.

        Returns:
            Prediction with displacement and pressure fields.
        """
        logger.info("Running surrogate prediction with model %s", model_id)
        self._ml_model.load_model(model_id)
        return self._ml_model.predict(model_id, params)

    def compare_with_fem(
        self,
        surrogate_prediction: Prediction,
        fem_displacement: npt.NDArray[np.float64],
        fem_pressure: npt.NDArray[np.float64],
    ) -> dict[str, float]:
        """Compare surrogate prediction against FEM reference solution.

        Args:
            surrogate_prediction: The surrogate model's prediction.
            fem_displacement: FEM displacement field (n_nodes x 3).
            fem_pressure: FEM pressure field (n_nodes x 1).

        Returns:
            Dictionary of error metrics (relative_l2_displacement,
            relative_l2_pressure, max_abs_displacement_error,
            max_abs_pressure_error).
        """
        disp_pred = surrogate_prediction.displacement_field
        pres_pred = surrogate_prediction.pressure_field

        if disp_pred is None or pres_pred is None:
            raise ValueError("Surrogate prediction has empty fields")

        disp_error = np.linalg.norm(disp_pred - fem_displacement) / (
            np.linalg.norm(fem_displacement) + 1e-12
        )
        pres_error = np.linalg.norm(pres_pred - fem_pressure) / (
            np.linalg.norm(fem_pressure) + 1e-12
        )

        return {
            "relative_l2_displacement": float(disp_error),
            "relative_l2_pressure": float(pres_error),
            "max_abs_displacement_error": float(
                np.max(np.abs(disp_pred - fem_displacement))
            ),
            "max_abs_pressure_error": float(
                np.max(np.abs(pres_pred - fem_pressure))
            ),
        }


class SensitivityService:
    """Runs global sensitivity analysis on surrogate or FEM models."""

    def __init__(self, sensitivity: SensitivityAnalysisPort) -> None:
        self._sensitivity = sensitivity
        self._results_cache: dict[str, list[SensitivityResult]] = {}

    def run_sobol_analysis(
        self,
        params: dict[str, tuple[float, float]],
        outputs: npt.NDArray[np.float64],
        analysis_id: str | None = None,
    ) -> list[SensitivityResult]:
        """Perform Sobol variance-based sensitivity analysis.

        Args:
            params: Parameter names mapped to (min, max) ranges.
            outputs: Model output array for the Sobol sample design.
            analysis_id: Optional identifier to cache results.

        Returns:
            List of SensitivityResult for each parameter.
        """
        logger.info("Running Sobol analysis for %d parameters", len(params))
        results = self._sensitivity.sobol_analysis(params, outputs)
        if analysis_id:
            self._results_cache[analysis_id] = results
        return results

    def run_morris_screening(
        self,
        params: dict[str, tuple[float, float]],
        outputs: npt.NDArray[np.float64],
        analysis_id: str | None = None,
    ) -> list[SensitivityResult]:
        """Perform Morris elementary-effects screening.

        Args:
            params: Parameter names mapped to (min, max) ranges.
            outputs: Model output array for the Morris sample design.
            analysis_id: Optional identifier to cache results.

        Returns:
            List of SensitivityResult for each parameter.
        """
        logger.info("Running Morris screening for %d parameters", len(params))
        results = self._sensitivity.morris_screening(params, outputs)
        if analysis_id:
            self._results_cache[analysis_id] = results
        return results

    def get_sensitivity_results(
        self, analysis_id: str
    ) -> list[SensitivityResult]:
        """Retrieve cached sensitivity analysis results.

        Args:
            analysis_id: Identifier of the cached analysis.

        Returns:
            List of SensitivityResult.

        Raises:
            KeyError: If analysis_id is not found in the cache.
        """
        if analysis_id not in self._results_cache:
            raise KeyError(f"Sensitivity analysis {analysis_id} not found")
        return self._results_cache[analysis_id]


class OptimizationService:
    """Surrogate-assisted design optimization."""

    def __init__(
        self,
        ml_model: MLModelPort,
        registry: ModelRegistryPort,
    ) -> None:
        self._ml_model = ml_model
        self._registry = registry
        self._pareto_cache: dict[str, list[dict[str, Any]]] = {}

    def run_bayesian_optimization(
        self,
        model_id: str,
        param_ranges: dict[str, tuple[float, float]],
        objective: str,
        n_iterations: int = 50,
    ) -> dict[str, Any]:
        """Run Bayesian optimisation using the surrogate as objective.

        Args:
            model_id: Surrogate model to use as the objective function.
            param_ranges: Search space bounds per parameter.
            objective: Name of the output to optimise.
            n_iterations: Number of BO iterations.

        Returns:
            Dictionary with 'best_params', 'best_value', and 'history'.
        """
        logger.info(
            "Running Bayesian optimisation with model %s for %d iterations",
            model_id,
            n_iterations,
        )
        self._ml_model.load_model(model_id)

        # Stub: real implementation would use botorch / ax-platform
        best_params: dict[str, float] = {
            name: (lo + hi) / 2 for name, (lo, hi) in param_ranges.items()
        }
        return {
            "best_params": best_params,
            "best_value": 0.0,
            "history": [],
        }

    def run_nsga2(
        self,
        model_id: str,
        param_ranges: dict[str, tuple[float, float]],
        objectives: list[str],
        population_size: int = 100,
        n_generations: int = 200,
        optimization_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Run NSGA-II multi-objective optimisation.

        Args:
            model_id: Surrogate model to evaluate candidate solutions.
            param_ranges: Search space bounds per parameter.
            objectives: Names of outputs to optimise simultaneously.
            population_size: Number of individuals per generation.
            n_generations: Number of evolutionary generations.
            optimization_id: Optional identifier to cache the Pareto front.

        Returns:
            List of Pareto-optimal solutions (params + objective values).
        """
        logger.info(
            "Running NSGA-II with model %s (%d objectives, pop=%d, gen=%d)",
            model_id,
            len(objectives),
            population_size,
            n_generations,
        )
        self._ml_model.load_model(model_id)

        # Stub: real implementation would use pymoo / DEAP
        pareto_front: list[dict[str, Any]] = []
        if optimization_id:
            self._pareto_cache[optimization_id] = pareto_front
        return pareto_front

    def get_pareto_front(
        self, optimization_id: str
    ) -> list[dict[str, Any]]:
        """Retrieve a cached Pareto front from a previous NSGA-II run.

        Args:
            optimization_id: Identifier of the cached optimisation.

        Returns:
            List of Pareto-optimal solution dictionaries.

        Raises:
            KeyError: If optimization_id is not found.
        """
        if optimization_id not in self._pareto_cache:
            raise KeyError(f"Optimisation {optimization_id} not found")
        return self._pareto_cache[optimization_id]
