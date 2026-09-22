"""Application service for the analytics API endpoints.

Thin orchestration layer that delegates to the concrete adapters:

- ``SobolSensitivityAdapter`` for global sensitivity analysis,
- ``OptunaOptimizer`` for multi-objective Bayesian optimization,
- ``GPUncertaintyAdapter`` for surrogate predictions backed by the
  trained Gaussian Process artefacts on disk.

No results are fabricated: every value returned here comes from a real
adapter computation or from previously trained model artefacts. When a
required artefact is missing the underlying ``FileNotFoundError`` is
propagated so the API layer can answer with an honest 409/404.
"""

from __future__ import annotations

import asyncio
import logging
import math
import threading
import uuid
from collections.abc import Callable
from typing import Any

import numpy as np

logger = logging.getLogger(__name__)

# Parameter space shared by all analytics adapters (see sobol_sensitivity.py
# and optuna_optimizer.py). Bounds for log-scale parameters are expressed in
# log10 space inside the adapters, so physical ranges are converted below.
PARAMETER_NAMES = [
    "permeability",
    "young_modulus",
    "biot_coefficient",
    "porosity",
    "poisson_ratio",
]
LOG_SCALE_PARAMETERS = {"permeability", "young_modulus"}
OUTPUT_FIELDS = ("max_displacement", "max_pressure", "consolidation_time")


class OptimizationStillRunning(Exception):
    """Raised when the Pareto front is requested for an unfinished run."""


# In-process registry of optimization runs started via run_optimization.
_optimization_runs: dict[str, dict[str, Any]] = {}


def _default_sensitivity_adapter():
    from src.analytics.adapters.sobol_sensitivity import SobolSensitivityAdapter
    return SobolSensitivityAdapter()


def _default_optimizer():
    from src.analytics.adapters.optuna_optimizer import OptunaOptimizer
    return OptunaOptimizer()


def _default_uncertainty_adapter():
    from src.analytics.adapters.uncertainty import GPUncertaintyAdapter
    return GPUncertaintyAdapter()


class AnalyticsService:
    """Facade used by the analytics router.

    Adapter factories are injectable to keep the service unit-testable
    without SALib/Optuna/scikit-learn installed.
    """

    def __init__(
        self,
        sensitivity_adapter_factory: Callable[[], Any] | None = None,
        optimizer_factory: Callable[[], Any] | None = None,
        uncertainty_adapter_factory: Callable[[], Any] | None = None,
    ) -> None:
        self._sensitivity_adapter_factory = (
            sensitivity_adapter_factory or _default_sensitivity_adapter
        )
        self._optimizer_factory = optimizer_factory or _default_optimizer
        self._uncertainty_adapter_factory = (
            uncertainty_adapter_factory or _default_uncertainty_adapter
        )

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _build_ranges(parameters) -> dict[str, tuple[float, float]]:
        """Convert API ``ParameterRange`` items to adapter bounds.

        Values are given in physical units; log-scale parameters are
        converted to log10 space as expected by the adapters.
        """
        ranges: dict[str, tuple[float, float]] = {}
        for p in parameters:
            if p.name not in PARAMETER_NAMES:
                raise ValueError(
                    f"Unknown parameter '{p.name}'. "
                    f"Supported parameters: {', '.join(PARAMETER_NAMES)}."
                )
            lo, hi = p.min_value, p.max_value
            if lo >= hi:
                raise ValueError(
                    f"Invalid range for '{p.name}': min_value must be smaller than max_value."
                )
            if p.name in LOG_SCALE_PARAMETERS:
                if lo <= 0 or hi <= 0:
                    raise ValueError(
                        f"Parameter '{p.name}' uses a logarithmic scale; "
                        "both bounds must be greater than zero."
                    )
                lo, hi = math.log10(lo), math.log10(hi)
            ranges[p.name] = (lo, hi)
        return ranges

    # ------------------------------------------------------------------
    # Sensitivity analysis
    # ------------------------------------------------------------------

    async def run_sensitivity(self, payload) -> dict[str, Any]:
        """Run a Sobol sensitivity analysis and return the indices."""
        if payload.method.value != "sobol":
            raise ValueError(
                f"Method '{payload.method.value}' is not supported. "
                "Only 'sobol' is available in this backend."
            )
        if payload.output_field not in OUTPUT_FIELDS:
            raise ValueError(
                f"Unknown output field '{payload.output_field}'. "
                f"Supported fields: {', '.join(OUTPUT_FIELDS)}."
            )

        ranges = self._build_ranges(payload.parameters)
        adapter = self._sensitivity_adapter_factory()
        result = await asyncio.to_thread(
            adapter.run_analysis,
            n_samples=payload.n_samples,
            parameter_ranges=ranges or None,
        )

        output = result["outputs"][payload.output_field]
        indices = [
            {
                "parameter": name,
                "first_order": output["S1"][i],
                "total_order": output["ST"][i],
                "confidence_interval": output.get("S1_conf", [None] * len(result["parameters"]))[i],
            }
            for i, name in enumerate(result["parameters"])
        ]
        return {
            "method": "sobol",
            "output_field": payload.output_field,
            "indices": indices,
            "task_id": str(uuid.uuid4()),
        }

    # ------------------------------------------------------------------
    # Multi-objective optimization
    # ------------------------------------------------------------------

    async def run_optimization(self, payload) -> dict[str, Any]:
        """Start an Optuna optimization in a background thread."""
        ranges = self._build_ranges(payload.parameters)
        n_objectives = min(max(len(payload.objectives), 1), 3)
        n_trials = payload.population_size * payload.n_generations
        optimizer = self._optimizer_factory()

        opt_id = uuid.uuid4()
        run: dict[str, Any] = {"status": "running", "result": None, "error": None}
        _optimization_runs[str(opt_id)] = run

        def _worker() -> None:
            try:
                run["result"] = optimizer.optimize(
                    n_trials=n_trials,
                    n_objectives=n_objectives,
                    parameter_ranges=ranges or None,
                )
                run["status"] = "completed"
            except Exception as exc:
                logger.exception("Optimization %s failed", opt_id)
                run["error"] = str(exc)
                run["status"] = "failed"

        threading.Thread(target=_worker, daemon=True).start()
        return {"id": opt_id, "task_id": str(opt_id), "status": "running"}

    async def get_pareto_front(self, optimization_id) -> dict[str, Any] | None:
        """Return the Pareto front for a completed optimization run."""
        run = _optimization_runs.get(str(optimization_id))
        if run is None:
            return None
        if run["status"] == "running":
            raise OptimizationStillRunning(str(optimization_id))
        if run["status"] == "failed":
            raise RuntimeError(run["error"] or "unknown error")

        result = run["result"] or {}
        points = []
        for entry in result.get("pareto_front", []):
            objectives = {
                key: entry[key]
                for key in ("displacement", "pressure", "consolidation_time")
                if key in entry
            }
            # Optuna stores log-scale parameters as log10 values; convert
            # back to physical units (mirror of OptunaOptimizer._suggest_params)
            parameters = {
                name: (10.0 ** value if name in LOG_SCALE_PARAMETERS else value)
                for name, value in entry.get("params", {}).items()
            }
            points.append({
                "parameters": parameters,
                "objectives": objectives,
            })
        return {
            "optimization_id": optimization_id,
            "points": points,
            "hypervolume": None,
        }

    # ------------------------------------------------------------------
    # Surrogate prediction
    # ------------------------------------------------------------------

    async def predict(self, surrogate_id, payload) -> dict[str, Any]:
        """Evaluate the trained GP surrogate at a single input point.

        Raises:
            ValueError: If required input parameters are missing.
            FileNotFoundError: If no trained model artefacts exist yet.
        """
        missing = [n for n in PARAMETER_NAMES if n not in payload.input_values]
        if missing:
            raise ValueError(
                f"Missing input parameters: {', '.join(missing)}."
            )

        adapter = self._uncertainty_adapter_factory()
        X = np.array(
            [[float(payload.input_values[n]) for n in PARAMETER_NAMES]],
            dtype=np.float64,
        )
        result = await asyncio.to_thread(adapter.predict_with_uncertainty, X)

        results = [
            {
                "field_name": target,
                "predicted_value": result["predictions"][target][0],
                "uncertainty": (
                    result["uncertainty"][target][0]
                    if payload.return_uncertainty
                    else None
                ),
            }
            for target in result["target_names"]
        ]
        return {"surrogate_id": surrogate_id, "results": results}
