"""Adapter wrapping Optuna for Bayesian optimization.

Provides both single-objective and multi-objective optimization using
the Terzaghi analytical consolidation solver, with TPE or NSGA-II
samplers depending on the number of objectives.
"""

from __future__ import annotations

import json
import math
import os
import time
from typing import Any

try:
    import optuna
    from optuna.importance import get_param_importances
    from optuna.samplers import NSGAIISampler, TPESampler
except ImportError:
    optuna = None  # type: ignore[assignment]

# ---------------------------------------------------------------------------
# Reuse terzaghi_metrics from the solver sensitivity module
# ---------------------------------------------------------------------------
from src.analytics.adapters.sobol_sensitivity import terzaghi_metrics

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
# Bounds match params.yaml training_data.parameter_ranges
PARAM_RANGES: dict[str, tuple[float, float]] = {
    "permeability": (-15, -12),           # log10(k)
    "young_modulus": (9, math.log10(5e10)),  # log10(E) ~10.7
    "biot_coefficient": (0.5, 1.0),
    "porosity": (0.05, 0.4),
    "poisson_ratio": (0.1, 0.4),
}
LOG_SCALE_PARAMS = {"permeability", "young_modulus"}

_SOLVER_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), os.pardir, os.pardir, os.pardir, "solver")
)
RESULTS_DIR = os.path.join(_SOLVER_DIR, "results")
RESULTS_FILE = os.path.join(RESULTS_DIR, "optimization_results.json")


class OptunaOptimizer:
    """Multi-objective or single-objective optimizer backed by Optuna."""

    def __init__(self) -> None:
        if optuna is None:
            raise ImportError(
                "Optuna is required for Bayesian optimization. "
                "Install with: pip install optuna"
            )
        # Suppress Optuna's noisy default logs
        optuna.logging.set_verbosity(optuna.logging.WARNING)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------
    def optimize(
        self,
        n_trials: int = 100,
        n_objectives: int = 3,
        parameter_ranges: dict[str, tuple[float, float]] | None = None,
        seed: int = 42,
    ) -> dict[str, Any]:
        """Run Bayesian optimization.

        Args:
            n_trials: Number of Optuna trials.
            n_objectives: 1 = single-objective (minimize consolidation time),
                          2 = bi-objective (minimize displacement, maximize t90),
                          3 = tri-objective (minimize displacement + pressure,
                              maximize stability/t90).
            parameter_ranges: Optional overrides for parameter bounds.
            seed: Random seed for reproducibility.

        Returns:
            Structured dict with Pareto front, best parameters, convergence
            history, and parameter importance.
        """
        ranges = dict(PARAM_RANGES)
        if parameter_ranges:
            ranges.update(parameter_ranges)

        t0 = time.time()
        started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        trial_records: list[dict[str, Any]] = []

        if n_objectives == 1:
            result = self._run_single_objective(
                n_trials, ranges, seed, trial_records,
            )
        elif n_objectives == 2:
            result = self._run_bi_objective(
                n_trials, ranges, seed, trial_records,
            )
        else:
            result = self._run_tri_objective(
                n_trials, ranges, seed, trial_records,
            )

        elapsed = round(time.time() - t0, 2)
        result["elapsed_seconds"] = elapsed
        result["started_at"] = started_at
        result["n_trials"] = n_trials
        result["n_objectives"] = n_objectives
        result["all_trials"] = trial_records

        # Build convergence history (best displacement over trials)
        best_disp_so_far = float("inf")
        convergence: list[dict[str, Any]] = []
        for rec in sorted(trial_records, key=lambda r: r["number"]):
            d = rec.get("displacement")
            if d is not None and math.isfinite(d) and d < best_disp_so_far:
                best_disp_so_far = d
            convergence.append({
                "trial": rec["number"],
                "best_displacement": best_disp_so_far if math.isfinite(best_disp_so_far) else None,
            })
        result["convergence_history"] = convergence

        # Persist
        os.makedirs(RESULTS_DIR, exist_ok=True)
        with open(RESULTS_FILE, "w") as f:
            json.dump(result, f, indent=2)

        return result

    def get_latest_results(self) -> dict[str, Any] | None:
        """Load the most recent optimization results from disk."""
        if not os.path.isfile(RESULTS_FILE):
            return None
        with open(RESULTS_FILE) as f:
            return json.load(f)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    @staticmethod
    def _suggest_params(
        trial: optuna.Trial,
        ranges: dict[str, tuple[float, float]],
    ) -> dict[str, float]:
        """Suggest parameters from trial, converting log-scale ones."""
        params: dict[str, float] = {}
        for name, (lo, hi) in ranges.items():
            if name in LOG_SCALE_PARAMS:
                log_val = trial.suggest_float(name, lo, hi)
                params[name] = 10.0 ** log_val
            else:
                val = trial.suggest_float(name, lo, hi)
                params[name] = val
        return params

    @staticmethod
    def _evaluate(params: dict[str, float]) -> tuple[float, float, float]:
        """Evaluate terzaghi_metrics for a parameter dict."""
        d, p, t90 = terzaghi_metrics(
            k=params["permeability"],
            E=params["young_modulus"],
            alpha=params["biot_coefficient"],
            phi=params["porosity"],
            nu=params["poisson_ratio"],
        )
        if not math.isfinite(d):
            d = 1e10
        if not math.isfinite(p):
            p = 1e10
        if not math.isfinite(t90):
            t90 = 1e10
        return d, p, t90

    # ------------------------------------------------------------------
    # Single-objective: minimize consolidation time
    # ------------------------------------------------------------------
    def _run_single_objective(
        self,
        n_trials: int,
        ranges: dict[str, tuple[float, float]],
        seed: int,
        trial_records: list[dict[str, Any]],
    ) -> dict[str, Any]:
        def objective(trial: optuna.Trial) -> float:
            params = self._suggest_params(trial, ranges)
            d, p, t90 = self._evaluate(params)
            trial_records.append({
                "number": trial.number,
                "params": {k: float(v) for k, v in params.items()},
                "displacement": d,
                "pressure": p,
                "consolidation_time": t90,
                "state": "COMPLETE",
            })
            return d  # minimize displacement

        study = optuna.create_study(
            direction="minimize",
            sampler=TPESampler(seed=seed),
            study_name="poroelastic-single-objective",
        )
        study.optimize(objective, n_trials=n_trials, show_progress_bar=False)

        best = study.best_trial
        importance = self._safe_importance(study)

        return {
            "mode": "single_objective",
            "best_parameters": {k: float(v) for k, v in best.params.items()},
            "best_value": float(best.value) if best.value is not None else None,
            "parameter_importance": importance,
            "pareto_front": [],
        }

    # ------------------------------------------------------------------
    # Bi-objective: minimize displacement, maximize t90
    # ------------------------------------------------------------------
    def _run_bi_objective(
        self,
        n_trials: int,
        ranges: dict[str, tuple[float, float]],
        seed: int,
        trial_records: list[dict[str, Any]],
    ) -> dict[str, Any]:
        def objective(trial: optuna.Trial) -> tuple[float, float]:
            params = self._suggest_params(trial, ranges)
            d, p, t90 = self._evaluate(params)
            trial_records.append({
                "number": trial.number,
                "params": {k: float(v) for k, v in params.items()},
                "displacement": d,
                "pressure": p,
                "consolidation_time": t90,
                "state": "COMPLETE",
            })
            return d, t90  # minimize displacement, maximize t90

        study = optuna.create_study(
            directions=["minimize", "maximize"],
            sampler=NSGAIISampler(seed=seed),
            study_name="poroelastic-bi-objective",
        )
        study.optimize(objective, n_trials=n_trials, show_progress_bar=False)

        pareto_front = self._extract_pareto(study, n_objectives=2)
        importance_disp = self._safe_importance(study, target_idx=0)
        importance_t90 = self._safe_importance(study, target_idx=1)

        return {
            "mode": "bi_objective",
            "pareto_front": pareto_front,
            "n_pareto": len(pareto_front),
            "parameter_importance": {
                "displacement": importance_disp,
                "consolidation_time": importance_t90,
            },
            "best_min_displacement": min(pareto_front, key=lambda x: x["displacement"])
            if pareto_front else None,
            "best_max_consolidation": max(
                pareto_front, key=lambda x: x["consolidation_time"]
            ) if pareto_front else None,
        }

    # ------------------------------------------------------------------
    # Tri-objective: minimize displacement + pressure, maximize t90
    # ------------------------------------------------------------------
    def _run_tri_objective(
        self,
        n_trials: int,
        ranges: dict[str, tuple[float, float]],
        seed: int,
        trial_records: list[dict[str, Any]],
    ) -> dict[str, Any]:
        def objective(trial: optuna.Trial) -> tuple[float, float, float]:
            params = self._suggest_params(trial, ranges)
            d, p, t90 = self._evaluate(params)
            trial_records.append({
                "number": trial.number,
                "params": {k: float(v) for k, v in params.items()},
                "displacement": d,
                "pressure": p,
                "consolidation_time": t90,
                "state": "COMPLETE",
            })
            return d, p, t90  # minimize disp, minimize pressure, maximize t90

        study = optuna.create_study(
            directions=["minimize", "minimize", "maximize"],
            sampler=NSGAIISampler(seed=seed),
            study_name="poroelastic-tri-objective",
        )
        study.optimize(objective, n_trials=n_trials, show_progress_bar=False)

        pareto_front = self._extract_pareto(study, n_objectives=3)
        importance_disp = self._safe_importance(study, target_idx=0)
        importance_pres = self._safe_importance(study, target_idx=1)
        importance_t90 = self._safe_importance(study, target_idx=2)

        return {
            "mode": "tri_objective",
            "pareto_front": pareto_front,
            "n_pareto": len(pareto_front),
            "parameter_importance": {
                "displacement": importance_disp,
                "pressure": importance_pres,
                "consolidation_time": importance_t90,
            },
            "best_min_displacement": min(pareto_front, key=lambda x: x["displacement"])
            if pareto_front else None,
            "best_min_pressure": min(pareto_front, key=lambda x: x["pressure"])
            if pareto_front else None,
            "best_max_consolidation": max(
                pareto_front, key=lambda x: x["consolidation_time"]
            ) if pareto_front else None,
        }

    # ------------------------------------------------------------------
    @staticmethod
    def _extract_pareto(
        study: optuna.Study,
        n_objectives: int,
    ) -> list[dict[str, Any]]:
        """Extract Pareto-optimal trials from a multi-objective study."""
        pareto: list[dict[str, Any]] = []
        for trial in study.best_trials:
            entry: dict[str, Any] = {
                "params": {k: float(v) for k, v in trial.params.items()},
                "displacement": float(trial.values[0]),
                "trial_number": trial.number,
            }
            if n_objectives >= 2:
                entry["consolidation_time"] = float(trial.values[1])
            if n_objectives >= 3:
                entry["pressure"] = float(trial.values[1])
                entry["consolidation_time"] = float(trial.values[2])
            pareto.append(entry)
        pareto.sort(key=lambda x: x["displacement"])
        return pareto

    @staticmethod
    def _safe_importance(
        study: optuna.Study,
        target_idx: int | None = None,
    ) -> dict[str, float]:
        """Compute parameter importance, returning empty dict on failure."""
        try:
            if target_idx is not None:
                imp = get_param_importances(
                    study,
                    target=lambda t: t.values[target_idx],
                )
            else:
                imp = get_param_importances(study)
            return {k: round(float(v), 4) for k, v in imp.items()}
        except Exception:
            return {}
