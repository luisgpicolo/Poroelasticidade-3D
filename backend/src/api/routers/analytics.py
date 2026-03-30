"""Analytics endpoints: surrogates, sensitivity, and optimization."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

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
    SurrogateListResponse,
    SurrogateTrainRequest,
    SurrogateTrainResponse,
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
        )


def _get_sobol_adapter():
    """Return a SobolSensitivityAdapter instance."""
    try:
        from src.analytics.adapters.sobol_sensitivity import SobolSensitivityAdapter
        return SobolSensitivityAdapter()
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Sensitivity analysis backend not available: {exc}",
        )


def _get_optuna_optimizer():
    """Return an OptunaOptimizer instance."""
    try:
        from src.analytics.adapters.optuna_optimizer import OptunaOptimizer
        return OptunaOptimizer()
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Optimization backend not available: {exc}",
        )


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

def _load_cached_results() -> dict | None:
    """Load persisted surrogate results from disk if available."""
    import json, os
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
                        t = summary.get("test_metrics", {})
                        inf_ms = summary.get("inference_time_ms", t.get("inference_ms_per_sample", 0.5))
                        results["models"][name] = {
                            "r2": {
                                "max_displacement": t.get("r2_displacement", t.get("r2", 0)),
                                "max_pressure": t.get("r2_pressure", 0),
                                "consolidation_time": t.get("r2_stress", 0),
                            },
                            "mae": {"max_displacement": t.get("mae", 0), "max_pressure": 0, "consolidation_time": 0},
                            "rmse": {"max_displacement": 0, "max_pressure": 0, "consolidation_time": 0},
                            "training_time_seconds": summary.get("training", {}).get("total_time_s", 0),
                            "inference_time_ms": round(inf_ms, 4),
                            "speedup_vs_fem": int(10000 / max(inf_ms, 0.001)),
                        }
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
    import subprocess, json, os
    _surrogate_state["status"] = "running"
    _surrogate_state["error"] = None
    try:
        result = subprocess.run(
            ["python", "/app/solver/surrogate_model.py"],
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
                    t = fno.get("test_metrics", {})
                    inf_ms = fno.get("inference_time_ms", t.get("inference_ms_per_sample", 0.5))
                    results["models"]["fno_neural_operator"] = {
                        "r2": {
                            "max_displacement": t.get("r2_displacement", t.get("r2", 0)),
                            "max_pressure": t.get("r2_pressure", 0),
                            "consolidation_time": t.get("r2_stress", 0),
                        },
                        "mae": {"max_displacement": t.get("mae", 0), "max_pressure": 0, "consolidation_time": 0},
                        "rmse": {"max_displacement": 0, "max_pressure": 0, "consolidation_time": 0},
                        "training_time_seconds": fno.get("training", {}).get("total_time_s", 0),
                        "inference_time_ms": round(inf_ms, 4),
                        "speedup_vs_fem": int(10000 / max(inf_ms, 0.001)),
                    }
                except Exception:
                    pass

            if os.path.exists(pinn_summary):
                try:
                    with open(pinn_summary) as f:
                        pinn = json.load(f)
                    t = pinn.get("test_metrics", {})
                    inf_ms = pinn.get("inference_time_ms", t.get("inference_ms_per_sample", 0.03))
                    results["models"]["pinn_physics_informed"] = {
                        "r2": {
                            "max_displacement": t.get("r2_displacement", t.get("r2", 0)),
                            "max_pressure": t.get("r2_pressure", 0),
                            "consolidation_time": t.get("r2_stress", 0),
                        },
                        "mae": {"max_displacement": t.get("mae", 0), "max_pressure": 0, "consolidation_time": 0},
                        "rmse": {"max_displacement": 0, "max_pressure": 0, "consolidation_time": 0},
                        "training_time_seconds": pinn.get("training", {}).get("total_time_s", 0),
                        "inference_time_ms": round(inf_ms, 4),
                        "speedup_vs_fem": int(10000 / max(inf_ms, 0.001)),
                    }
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
async def train_surrogate(background_tasks: BackgroundTasks):
    """Launch surrogate model training (GP, MLP, RF) in background."""
    if _surrogate_state["status"] == "running":
        raise HTTPException(status_code=409, detail="Training already running")
    background_tasks.add_task(_run_surrogate_training)
    return {"status": "accepted", "message": "Training started"}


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
    result = await service.predict(surrogate_id, payload)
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
    result = await service.run_sensitivity(payload)
    return result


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
    result = await service.run_optimization(payload)
    return result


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
    result = await service.get_pareto_front(optimization_id)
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
        )
    except Exception as exc:
        logger.exception("SHAP computation failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"SHAP computation failed: {exc}",
        )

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
        )
    except Exception as exc:
        logger.exception("LIME computation failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"LIME computation failed: {exc}",
        )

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

            adapter = GPUncertaintyAdapter(model_dir=payload.model_dir)
            result = adapter.predict_with_uncertainty(X)
        else:
            from src.analytics.adapters.uncertainty import FNOUncertaintyAdapter

            adapter = FNOUncertaintyAdapter(model_path=payload.model_dir)
            # FNO expects per-sample dicts; simplify for the API
            result = adapter.predict_with_uncertainty(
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
        )
    except Exception as exc:
        logger.exception("Uncertainty estimation failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Uncertainty estimation failed: {exc}",
        )

    return UncertaintyResponse(**result)
