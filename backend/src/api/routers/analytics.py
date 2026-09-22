"""Analytics endpoints: surrogates, sensitivity, and optimization."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Query, status

from src.api.schemas.analytics import (
    LIMERequest,
    LIMEResponse,
    OptimizationRequest,
    OptimizationResponse,
    ParetoFrontResponse,
    PredictionRequest,
    PredictionResponse,
    SensitivityRequest,
    SensitivityResponse,
    SHAPRequest,
    SHAPResponse,
    SurrogateTrainingRunRequest,
    UncertaintyRequest,
    UncertaintyResponse,
)
from src.shared.rbac import get_current_user, require_any_role
from src.user_management.domain.entities import Role, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/analytics", tags=["analytics"])


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

async def _get_analytics_service():  # noqa: ANN202
    """Return the analytics service instance."""
    try:
        from src.analytics.service import AnalyticsService  # type: ignore[import-untyped]
        return AnalyticsService()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Analytics service is not available",
        ) from None


def _get_sobol_adapter():
    """Return a SobolSensitivityAdapter instance."""
    try:
        from src.analytics.adapters.sobol_sensitivity import SobolSensitivityAdapter
        return SobolSensitivityAdapter()
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Sensitivity analysis backend not available: {exc}",
        ) from exc


def _get_optuna_optimizer():
    """Return an OptunaOptimizer instance."""
    try:
        from src.analytics.adapters.optuna_optimizer import OptunaOptimizer
        return OptunaOptimizer()
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Optimization backend not available: {exc}",
        ) from exc


# ---------------------------------------------------------------------------
# In-memory stores for background task results
# ---------------------------------------------------------------------------
_sensitivity_store: dict[str, Any] = {"status": "idle", "result": None}
_optimization_store: dict[str, Any] = {"status": "idle", "result": None}


def _run_sensitivity_bg(n_samples: int, parameter_ranges: dict | None) -> None:
    """Run Sobol sensitivity analysis in a background thread."""
    global _sensitivity_store
    _sensitivity_store = {"status": "running", "result": None}
    try:
        from src.analytics.adapters.sobol_sensitivity import SobolSensitivityAdapter
        adapter = SobolSensitivityAdapter()
        result = adapter.run_analysis(
            n_samples=n_samples,
            parameter_ranges=parameter_ranges,
        )
        _sensitivity_store = {"status": "completed", "result": result}
    except Exception as exc:
        logger.exception("Sensitivity analysis failed")
        _sensitivity_store = {"status": "failed", "error": str(exc), "result": None}


def _run_optimization_bg(
    n_trials: int,
    n_objectives: int,
    parameter_ranges: dict | None,
) -> None:
    """Run Optuna optimization in a background thread."""
    global _optimization_store
    _optimization_store = {"status": "running", "result": None}
    try:
        from src.analytics.adapters.optuna_optimizer import OptunaOptimizer
        optimizer = OptunaOptimizer()
        result = optimizer.optimize(
            n_trials=n_trials,
            n_objectives=n_objectives,
            parameter_ranges=parameter_ranges,
        )
        _optimization_store = {"status": "completed", "result": result}
    except Exception as exc:
        logger.exception("Optimization failed")
        _optimization_store = {"status": "failed", "error": str(exc), "result": None}


# ---------------------------------------------------------------------------
# Surrogate model endpoints
# ---------------------------------------------------------------------------

_SURROGATE_CACHE = "/app/data/models/surrogate_results.json"


def _load_fem_baseline_ms() -> float | None:
    """Return the measured FEM wall time (ms) used as the speedup baseline.

    Delegates to solver.surrogate_model.load_fem_baseline, which reads
    data/validation/fem_validation_results.json. Returns None when the
    solver package is not importable or no measured baseline exists.
    """
    try:
        from solver.surrogate_model import load_fem_baseline
    except ImportError:
        return None
    baseline_ms, _source = load_fem_baseline()
    return baseline_ms


def _summary_to_model_entry(summary: dict) -> dict:
    """Map an FNO/PINN training summary onto the surrogate comparison format.

    Only metrics the training run actually produced are reported; targets
    without a real counterpart (e.g. consolidation_time, which FNO/PINN do
    not predict) are left as None. The speedup uses the measured FEM
    baseline; when the baseline or the inference time is missing, both
    speedup_vs_fem and inference_time_ms are None.
    """
    t = summary.get("test_metrics", {})
    inf_ms = summary.get("inference_time_ms", t.get("inference_ms_per_sample"))
    fem_baseline_ms = _load_fem_baseline_ms()
    if inf_ms is not None and inf_ms > 0 and fem_baseline_ms is not None:
        speedup = int(fem_baseline_ms / inf_ms)
    else:
        speedup = None
    return {
        "r2": {
            "max_displacement": t.get("r2_displacement", t.get("r2")),
            "max_pressure": t.get("r2_pressure"),
            "consolidation_time": t.get("r2_consolidation_time"),
        },
        "mae": {
            "max_displacement": t.get("mae_displacement"),
            "max_pressure": t.get("mae_pressure"),
            "consolidation_time": t.get("mae_consolidation_time"),
        },
        "rmse": {
            "max_displacement": t.get("rmse_displacement"),
            "max_pressure": t.get("rmse_pressure"),
            "consolidation_time": t.get("rmse_consolidation_time"),
        },
        "training_time_seconds": summary.get("training", {}).get("total_time_s", 0),
        "inference_time_ms": round(inf_ms, 4) if inf_ms is not None else None,
        "speedup_vs_fem": speedup,
    }


def _load_cached_results() -> dict | None:
    """Load persisted surrogate results from disk if available."""
    import json
    import os
    if os.path.exists(_SURROGATE_CACHE):
        try:
            with open(_SURROGATE_CACHE) as f:
                results = json.load(f)
            # Also load FNO/PINN summaries
            for name, path in [("fno_neural_operator", "/app/data/models/fno_training_summary.json"),
                               ("pinn_physics_informed", "/app/data/models/pinn_training_summary.json")]:
                if os.path.exists(path):
                    try:
                        with open(path) as f:
                            summary = json.load(f)
                        results["models"][name] = _summary_to_model_entry(summary)
                    except Exception:
                        pass
            return results
        except Exception:
            pass
    return None

_cached = _load_cached_results()
_surrogate_state: dict[str, Any] = {
    "status": "completed" if _cached else "idle",
    "results": _cached,
    "error": None,
}


def _run_surrogate_training() -> None:
    """Run surrogate model training in background using solver/surrogate_model.py.
    Also includes FNO and PINN results if their training summaries exist."""
    import json
    import os
    import subprocess
    import sys
    _surrogate_state["status"] = "running"
    _surrogate_state["error"] = None
    try:
        result = subprocess.run(
            [sys.executable, "/app/solver/surrogate_model.py"],
            capture_output=True, text=True, timeout=300,
            cwd="/app/solver",
        )
        if result.returncode != 0:
            _surrogate_state["status"] = "failed"
            _surrogate_state["error"] = result.stderr[-500:] if result.stderr else "Unknown error"
            return

        results_file = "/app/solver/results/surrogate_results.json"
        if os.path.exists(results_file):
            with open(results_file) as f:
                results = json.load(f)
            # Also persist to mounted volume for next restart
            os.makedirs("/app/data/models", exist_ok=True)
            with open("/app/data/models/surrogate_results.json", "w") as f:
                json.dump(results, f)

            # Include FNO results if checkpoint exists
            fno_summary = "/app/data/models/fno_training_summary.json"
            pinn_summary = "/app/data/models/pinn_training_summary.json"

            if os.path.exists(fno_summary):
                try:
                    with open(fno_summary) as f:
                        fno = json.load(f)
                    results["models"]["fno_neural_operator"] = _summary_to_model_entry(fno)
                except Exception:
                    pass

            if os.path.exists(pinn_summary):
                try:
                    with open(pinn_summary) as f:
                        pinn = json.load(f)
                    results["models"]["pinn_physics_informed"] = _summary_to_model_entry(pinn)
                except Exception:
                    pass

            _surrogate_state["results"] = results
            _surrogate_state["status"] = "completed"
        else:
            _surrogate_state["status"] = "failed"
            _surrogate_state["error"] = "Results file not generated"
    except Exception as exc:
        _surrogate_state["status"] = "failed"
        _surrogate_state["error"] = str(exc)


@router.post(
    "/surrogates/train",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start surrogate model training",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def train_surrogate(
    background_tasks: BackgroundTasks,
    payload: SurrogateTrainingRunRequest | None = Body(default=None),  # noqa: ARG001
):
    """Launch surrogate model training (GP, MLP, RF) in background.

    The pipeline runs on a fixed dataset and takes no parameters, so the body
    must be empty (or absent); unknown fields are rejected with 422. Progress
    and results are reported by ``GET /api/v1/analytics/surrogates``.
    """
    if _surrogate_state["status"] == "running":
        raise HTTPException(
            status_code=409,
            detail=(
                "Surrogate training is already running. Poll "
                "GET /api/v1/analytics/surrogates until it reports 'completed'."
            ),
        )
    background_tasks.add_task(_run_surrogate_training)
    return {
        "status": "accepted",
        "message": (
            "Training started. Poll GET /api/v1/analytics/surrogates for "
            "progress and results."
        ),
        "status_endpoint": "/api/v1/analytics/surrogates",
    }


@router.get(
    "/surrogates",
    summary="List surrogate models / get training results",
)
async def list_surrogates(current_user: User = Depends(get_current_user)):
    """Return surrogate model training results."""
    if _surrogate_state["results"]:
        return {"status": "completed", **_surrogate_state["results"]}
    return {"status": _surrogate_state["status"], "error": _surrogate_state["error"], "models": {}}


@router.post(
    "/surrogates/{surrogate_id}/predict",
    response_model=PredictionResponse,
    summary="Run surrogate prediction",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def predict(
    surrogate_id: UUID,
    payload: PredictionRequest,
    service=Depends(_get_analytics_service),
) -> PredictionResponse:
    """Evaluate the surrogate model at the given input point."""
    try:
        result = await service.predict(surrogate_id, payload)
    except FileNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "No trained surrogate model is available. "
                "Train one first with POST /api/v1/analytics/surrogates/train."
            ),
        ) from None
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Prediction backend not available: {exc}",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Surrogate model not found")
    return result


# ---------------------------------------------------------------------------
# Sensitivity analysis
# ---------------------------------------------------------------------------

@router.post(
    "/sensitivity",
    response_model=SensitivityResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Run sensitivity analysis",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def run_sensitivity(
    payload: SensitivityRequest,
    service=Depends(_get_analytics_service),
) -> SensitivityResponse:
    """Launch a global sensitivity analysis (Sobol, Morris, or FAST)."""
    try:
        return await service.run_sensitivity(payload)
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Sensitivity analysis backend not available: {exc}",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Sensitivity analysis — Sobol adapter endpoints
# ---------------------------------------------------------------------------

@router.post(
    "/sensitivity/run",
    summary="Trigger a new Sobol sensitivity analysis",
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_sensitivity_run(
    background_tasks: BackgroundTasks,
    n_samples: int = Query(64, ge=16, description="Base Saltelli sample count"),
) -> dict[str, Any]:
    """Start a Sobol sensitivity analysis as a background task.

    Evaluates terzaghi_metrics across a Saltelli sample matrix and computes
    first-order (S1) and total-order (ST) Sobol indices for displacement,
    pressure, and consolidation time.
    """
    if _sensitivity_store.get("status") == "running":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A sensitivity analysis is already running.",
        )
    background_tasks.add_task(_run_sensitivity_bg, n_samples, None)
    return {"status": "accepted", "n_samples": n_samples}


@router.get(
    "/sensitivity/results",
    summary="Get latest Sobol sensitivity results",
)
async def get_sensitivity_results() -> dict[str, Any]:
    """Return the latest Sobol sensitivity analysis results.

    If a run is in progress, returns status='running'.
    If no analysis has been run, tries to load from the results file on disk.
    """
    if _sensitivity_store.get("status") == "running":
        return {"status": "running"}

    result = _sensitivity_store.get("result")
    if result is not None:
        return {"status": "completed", "data": result}

    # Try loading from disk
    adapter = _get_sobol_adapter()
    on_disk = adapter.get_latest_results()
    if on_disk is not None:
        return {"status": "completed", "data": on_disk}

    return {"status": "idle", "data": None}


@router.get(
    "/sensitivity/status",
    summary="Check sensitivity analysis status",
)
async def get_sensitivity_status() -> dict[str, Any]:
    """Return the current status of the sensitivity analysis."""
    return {
        "status": _sensitivity_store.get("status", "idle"),
        "error": _sensitivity_store.get("error"),
    }


# ---------------------------------------------------------------------------
# Multi-objective optimization
# ---------------------------------------------------------------------------

@router.post(
    "/optimization",
    response_model=OptimizationResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Run multi-objective optimization",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def run_optimization(
    payload: OptimizationRequest,
    service=Depends(_get_analytics_service),
) -> OptimizationResponse:
    """Launch a multi-objective optimization using NSGA-II/III or MOEA/D."""
    try:
        return await service.run_optimization(payload)
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Optimization backend not available: {exc}",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get(
    "/optimization/{optimization_id}/pareto",
    response_model=ParetoFrontResponse,
    summary="Get Pareto front",
)
async def get_pareto_front(
    optimization_id: UUID,
    service=Depends(_get_analytics_service),
    current_user: User = Depends(get_current_user),
) -> ParetoFrontResponse:
    """Retrieve the Pareto-optimal solution set for a completed optimization."""
    from src.analytics.service import OptimizationStillRunning

    try:
        result = await service.get_pareto_front(optimization_id)
    except OptimizationStillRunning:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "The optimization is still running. Wait for it to finish and "
                "request the Pareto front again."
            ),
        ) from None
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"The optimization failed: {exc}",
        ) from exc
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Optimization not found")
    return result


# ---------------------------------------------------------------------------
# Optimization — Optuna adapter endpoints
# ---------------------------------------------------------------------------

@router.post(
    "/optimization/run",
    summary="Trigger Optuna Bayesian optimization",
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_optimization_run(
    background_tasks: BackgroundTasks,
    n_trials: int = Query(100, ge=10, description="Number of Optuna trials"),
    n_objectives: int = Query(3, ge=1, le=3, description="1=single, 2=bi, 3=tri-objective"),
) -> dict[str, Any]:
    """Start an Optuna optimization as a background task.

    Supports single-objective (minimize displacement), bi-objective
    (minimize displacement + maximize consolidation time), and
    tri-objective (minimize displacement + pressure, maximize t90).
    """
    if _optimization_store.get("status") == "running":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An optimization run is already in progress.",
        )
    background_tasks.add_task(_run_optimization_bg, n_trials, n_objectives, None)
    return {"status": "accepted", "n_trials": n_trials, "n_objectives": n_objectives}


@router.get(
    "/optimization/results",
    summary="Get latest optimization results with Pareto front",
)
async def get_optimization_results() -> dict[str, Any]:
    """Return the latest Optuna optimization results.

    Includes Pareto front, best parameters, convergence history,
    and parameter importance.
    """
    if _optimization_store.get("status") == "running":
        return {"status": "running"}

    result = _optimization_store.get("result")
    if result is not None:
        return {"status": "completed", "data": result}

    # Try loading from disk
    optimizer = _get_optuna_optimizer()
    on_disk = optimizer.get_latest_results()
    if on_disk is not None:
        return {"status": "completed", "data": on_disk}

    return {"status": "idle", "data": None}


@router.get(
    "/optimization/status",
    summary="Check optimization status",
)
async def get_optimization_status() -> dict[str, Any]:
    """Return the current status of the optimization run."""
    return {
        "status": _optimization_store.get("status", "idle"),
        "error": _optimization_store.get("error"),
    }


# ---------------------------------------------------------------------------
# Explainability (SHAP / LIME)
# ---------------------------------------------------------------------------

@router.post(
    "/explainability/shap",
    response_model=SHAPResponse,
    summary="Compute KernelSHAP values",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def compute_shap(payload: SHAPRequest) -> SHAPResponse:
    """Compute SHAP values for a set of parameter vectors.

    Returns global feature importance and per-sample Shapley values
    for each surrogate output target.
    """
    import numpy as np

    from src.analytics.adapters.explainability import ExplainabilityAdapter

    adapter = ExplainabilityAdapter(model_dir=payload.model_dir)
    X = np.array(payload.parameter_vectors, dtype=np.float64)

    try:
        result = adapter.compute_shap(X, n_samples=payload.n_samples)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("SHAP computation failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"SHAP computation failed: {exc}",
        ) from exc

    return SHAPResponse(**result)


@router.post(
    "/explainability/lime",
    response_model=LIMEResponse,
    summary="Compute LIME explanation",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def compute_lime(payload: LIMERequest) -> LIMEResponse:
    """Compute a LIME local explanation for a single parameter vector."""
    import numpy as np

    from src.analytics.adapters.explainability import ExplainabilityAdapter

    adapter = ExplainabilityAdapter(model_dir=payload.model_dir)
    x = np.array(payload.parameter_vector, dtype=np.float64)

    try:
        result = adapter.compute_lime(
            x,
            target_idx=payload.target_idx,
            num_features=payload.num_features,
            num_samples=payload.num_samples,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("LIME computation failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"LIME computation failed: {exc}",
        ) from exc

    return LIMEResponse(**result)


# ---------------------------------------------------------------------------
# Uncertainty quantification
# ---------------------------------------------------------------------------

@router.post(
    "/uncertainty/{model_type}",
    response_model=UncertaintyResponse,
    summary="Predict with uncertainty estimates",
    dependencies=[Depends(require_any_role([Role.ADMIN, Role.ENGINEER]))],
)
async def predict_with_uncertainty(
    model_type: str,
    payload: UncertaintyRequest,
) -> UncertaintyResponse:
    """Return predictions together with uncertainty (GP posterior std or MC-Dropout).

    ``model_type`` must be ``gp`` (Gaussian Process) or ``fno``
    (Fourier Neural Operator with MC-Dropout).
    """
    import numpy as np

    if model_type not in ("gp", "fno"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported model_type '{model_type}'. Use 'gp' or 'fno'.",
        )

    X = np.array(payload.parameter_vectors, dtype=np.float64)

    try:
        if model_type == "gp":
            from src.analytics.adapters.uncertainty import GPUncertaintyAdapter

            gp_adapter = GPUncertaintyAdapter(model_dir=payload.model_dir)
            result = gp_adapter.predict_with_uncertainty(X)
        else:
            from src.analytics.adapters.uncertainty import FNOUncertaintyAdapter

            fno_adapter = FNOUncertaintyAdapter(model_path=payload.model_dir)
            # FNO expects per-sample dicts; simplify for the API
            result = fno_adapter.predict_with_uncertainty(
                params={},  # placeholder
                n_mc=payload.n_mc,
            )
            # Normalise placeholder output to match UncertaintyResponse
            result.setdefault("feature_names", [])
            result.setdefault("target_names", [])
            result.setdefault("predictions", {})
            result.setdefault("uncertainty", {})
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Uncertainty estimation failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Uncertainty estimation failed: {exc}",
        ) from exc

    return UncertaintyResponse(**result)
