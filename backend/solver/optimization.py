#!/usr/bin/env python3
"""
Bayesian Optimization for 3D Poroelasticity (Terzaghi Analytical Solution).

Uses Optuna with TPESampler for multi-objective Bayesian optimization to find
optimal reservoir parameters on a Pareto front:
  - Objective 1: MINIMIZE max_displacement (minimize subsidence/settlement)
  - Objective 2: MAXIMIZE consolidation_time (slower consolidation = more stable)

Also runs single-objective optimizations:
  - Minimize displacement (subsidence minimization)
  - Maximize consolidation time (stability maximization)

Parameters optimized (5), matching params.yaml training_data.parameter_ranges:
  - Permeability k          [1e-15, 1e-12] m^2   (log scale)
  - Young's modulus E       [1e9,   5e10]  Pa    (log scale)
  - Biot coefficient alpha  [0.5,   1.0]
  - Porosity phi            [0.05,  0.4]
  - Poisson's ratio nu      [0.1,   0.4]

Usage:
    D:\\fenicsx\\python.exe optimization.py
"""

import json
import math
import os
import sys
import time

# ---------------------------------------------------------------------------
# Ensure optuna is importable (D:\fenicsx env)
# ---------------------------------------------------------------------------
try:
    import optuna
    from optuna.importance import get_param_importances
    from optuna.samplers import TPESampler
except ImportError as exc:
    print(f"ERROR: Missing dependency - {exc}")
    print("Install optuna with:")
    print("  D:\\fenicsx\\python.exe -m pip install optuna")
    sys.exit(1)

# Suppress Optuna's default logging (too noisy for 200 trials)
optuna.logging.set_verbosity(optuna.logging.WARNING)

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_DIR = os.path.join(SCRIPT_DIR, "results")
RESULTS_FILE = os.path.join(RESULTS_DIR, "optimization_results.json")
PROGRESS_FILE = os.path.join(RESULTS_DIR, "optimization_progress.json")

PROJECT_ROOT = os.path.normpath(os.path.join(SCRIPT_DIR, "..", ".."))
PARAMS_YAML = os.path.join(PROJECT_ROOT, "params.yaml")

os.makedirs(RESULTS_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
N_TRIALS = 200
DEFAULT_SEED = 42


def load_optimization_params(params_file=None):
    """Read the `optimization` section of params.yaml, with safe defaults."""
    defaults = {"n_trials": N_TRIALS, "seed": DEFAULT_SEED}
    path = params_file or (PARAMS_YAML if os.path.exists(PARAMS_YAML) else None)
    if not path or not os.path.exists(path):
        return defaults
    try:
        import yaml
    except ImportError:
        print("[optimization] PyYAML not installed, using defaults")
        return defaults

    with open(path) as f:
        cfg = (yaml.safe_load(f) or {}).get("optimization", {})

    defaults["n_trials"] = cfg.get("n_trials", defaults["n_trials"])
    defaults["seed"] = cfg.get("seed", defaults["seed"])
    return defaults

PARAM_RANGES = {
    "permeability":     (-15, -12),    # log10(k)
    "young_modulus":    (9, math.log10(5e10)),  # log10(E) ~ 9..10.7
    "biot_coefficient": (0.5, 1.0),
    "porosity":         (0.05, 0.4),
    "poisson_ratio":    (0.1, 0.4),
}

LOG_SCALE_PARAMS = {"permeability", "young_modulus"}

# ---------------------------------------------------------------------------
# Terzaghi analytical consolidation solver
# ---------------------------------------------------------------------------
def terzaghi_metrics(k, E, alpha, phi, nu,
                     P0=1e6, H=1.0, mu_f=1e-3,
                     total_time=10.0, num_steps=10, n_fourier=20):
    """Return (max_displacement, consolidation_time_90)."""
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))

    K_f = 2.2e9
    K_s = 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)

    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)

    mv = 1.0 / (K_dr + 4.0 * G / 3.0)

    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]

    t_final = total_time
    T_final = cv * t_final / (H * H) if H > 0 else 0.0

    U_final = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_final) for M in Ms)

    max_settlement = mv * P0 * H
    max_disp = max_settlement * U_final

    # Time to 90% consolidation via bisection
    t_low, t_high = 0.0, total_time * 100
    t90 = t_high
    for _ in range(80):
        t_mid = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid / (H * H) if H > 0 else 0.0
        U_mid = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid) for M in Ms)
        if U_mid < 0.9:
            t_low = t_mid
        else:
            t_high = t_mid
            t90 = t_mid

    if cv < 1e-30:
        t90 = float("inf")

    return float(max_disp), float(t90)


# ---------------------------------------------------------------------------
# Suggest parameters helper
# ---------------------------------------------------------------------------
def suggest_params(trial):
    """Suggest parameters from the trial, handling log-scale conversion."""
    params = {}
    raw = {}
    for name, (lo, hi) in PARAM_RANGES.items():
        if name in LOG_SCALE_PARAMS:
            log_val = trial.suggest_float(name, lo, hi)
            params[name] = 10.0 ** log_val
            raw[name] = log_val
        else:
            val = trial.suggest_float(name, lo, hi)
            params[name] = val
            raw[name] = val
    return params, raw


# ---------------------------------------------------------------------------
# Progress helper
# ---------------------------------------------------------------------------
_start_iso = ""

def write_progress(current, total, status="running", extra=None):
    progress = {
        "status": status,
        "current_trial": current,
        "total_trials": total,
        "progress": round(current / total * 100, 1) if total > 0 else 0,
        "started_at": _start_iso,
    }
    if extra:
        progress.update(extra)
    try:
        with open(PROGRESS_FILE, "w") as f:
            json.dump(progress, f)
    except OSError:
        pass


# ---------------------------------------------------------------------------
# Multi-objective study
# ---------------------------------------------------------------------------
def run_multi_objective(seed=DEFAULT_SEED):
    """Run multi-objective optimization: minimize displacement, maximize consolidation_time."""
    print(f"[optimization] Running multi-objective optimization ({N_TRIALS} trials)...")

    trial_records = []

    def objective(trial):
        params, _ = suggest_params(trial)
        try:
            disp, t90 = terzaghi_metrics(
                k=params["permeability"],
                E=params["young_modulus"],
                alpha=params["biot_coefficient"],
                phi=params["porosity"],
                nu=params["poisson_ratio"],
            )
            # Handle inf
            if not math.isfinite(disp):
                disp = 1e10
            if not math.isfinite(t90):
                t90 = 1e10

            trial_records.append({
                "number": trial.number,
                "params": {k: float(v) for k, v in params.items()},
                "displacement": disp,
                "consolidation_time": t90,
                "state": "COMPLETE",
            })

            # Write progress every 10 trials
            if (trial.number + 1) % 10 == 0 or trial.number == 0:
                elapsed = round(time.time() - _t0, 2)
                print(f"  [{trial.number + 1}/{N_TRIALS}] disp={disp:.4e} t90={t90:.4f} elapsed={elapsed}s")
                write_progress(trial.number + 1, N_TRIALS, "running", {
                    "elapsed_seconds": elapsed,
                    "phase": "multi_objective",
                })

            return disp, t90

        except Exception as exc:
            trial_records.append({
                "number": trial.number,
                "params": {k: float(v) for k, v in params.items()},
                "displacement": None,
                "consolidation_time": None,
                "state": f"FAIL: {exc}",
            })
            return float("inf"), 0.0

    study = optuna.create_study(
        directions=["minimize", "maximize"],
        sampler=TPESampler(seed=seed),
        study_name="poroelasticity_pareto",
    )
    study.optimize(objective, n_trials=N_TRIALS, show_progress_bar=False)

    return study, trial_records


# ---------------------------------------------------------------------------
# Single-objective studies
# ---------------------------------------------------------------------------
def run_single_objective_min_disp(seed=123):
    """Find parameters that minimize displacement."""
    print("[optimization] Running single-objective: minimize displacement...")

    def objective(trial):
        params, _ = suggest_params(trial)
        try:
            disp, _ = terzaghi_metrics(
                k=params["permeability"],
                E=params["young_modulus"],
                alpha=params["biot_coefficient"],
                phi=params["porosity"],
                nu=params["poisson_ratio"],
            )
            return disp if math.isfinite(disp) else 1e10
        except Exception:
            return 1e10

    study = optuna.create_study(
        direction="minimize",
        sampler=TPESampler(seed=seed),
        study_name="min_displacement",
    )
    study.optimize(objective, n_trials=N_TRIALS, show_progress_bar=False)
    return study


def run_single_objective_max_t90(seed=456):
    """Find parameters that maximize consolidation time."""
    print("[optimization] Running single-objective: maximize consolidation time...")

    def objective(trial):
        params, _ = suggest_params(trial)
        try:
            _, t90 = terzaghi_metrics(
                k=params["permeability"],
                E=params["young_modulus"],
                alpha=params["biot_coefficient"],
                phi=params["porosity"],
                nu=params["poisson_ratio"],
            )
            return t90 if math.isfinite(t90) else 0.0
        except Exception:
            return 0.0

    study = optuna.create_study(
        direction="maximize",
        sampler=TPESampler(seed=seed),
        study_name="max_consolidation",
    )
    study.optimize(objective, n_trials=N_TRIALS, show_progress_bar=False)
    return study


# ---------------------------------------------------------------------------
# Parameter importance
# ---------------------------------------------------------------------------
def compute_importance(study, target_idx=None):
    """Compute parameter importance for a study."""
    try:
        if target_idx is not None:
            # Multi-objective: specify target
            imp = get_param_importances(
                study,
                target=lambda t: t.values[target_idx],
            )
        else:
            imp = get_param_importances(study)
        return {k: round(float(v), 4) for k, v in imp.items()}
    except Exception as exc:
        print(f"  [warning] Could not compute importance: {exc}")
        return {}


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main(params_file=None):
    global _start_iso, _t0, N_TRIALS
    _start_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    _t0 = time.time()

    cfg = load_optimization_params(params_file)
    N_TRIALS = cfg["n_trials"]
    seed = cfg["seed"]

    write_progress(0, N_TRIALS, "running", {"phase": "starting"})

    # 1. Multi-objective Pareto optimization
    mo_study, trial_records = run_multi_objective(seed=seed)

    # 2. Single-objective optimizations
    write_progress(N_TRIALS, N_TRIALS, "running", {
        "phase": "single_objective",
        "elapsed_seconds": round(time.time() - _t0, 2),
    })

    min_disp_study = run_single_objective_min_disp(seed=seed + 1)
    max_t90_study = run_single_objective_max_t90(seed=seed + 2)

    # 3. Extract Pareto front
    pareto_trials = mo_study.best_trials
    pareto_front = []
    for t in pareto_trials:
        pareto_front.append({
            "params": {k: float(v) for k, v in t.params.items()},
            "displacement": float(t.values[0]),
            "consolidation_time": float(t.values[1]),
        })
    # Sort by displacement ascending
    pareto_front.sort(key=lambda x: x["displacement"])

    # 4. Best single-objective results
    best_min_disp_trial = min_disp_study.best_trial
    best_max_t90_trial = max_t90_study.best_trial

    best_min_displacement = {
        "params": {k: float(v) for k, v in best_min_disp_trial.params.items()},
        "value": float(best_min_disp_trial.value),
        "trial_number": best_min_disp_trial.number,
    }

    best_max_consolidation = {
        "params": {k: float(v) for k, v in best_max_t90_trial.params.items()},
        "value": float(best_max_t90_trial.value),
        "trial_number": best_max_t90_trial.number,
    }

    # 5. Parameter importance
    print("[optimization] Computing parameter importance...")
    importance_disp = compute_importance(mo_study, target_idx=0)
    importance_t90 = compute_importance(mo_study, target_idx=1)

    parameter_importance = {
        "displacement": importance_disp,
        "consolidation_time": importance_t90,
    }

    # 6. Optimization history (best value over trials for convergence plot)
    # For each trial, track the best displacement so far
    best_disp_history = []
    best_so_far = float("inf")
    for rec in sorted(trial_records, key=lambda r: r["number"]):
        d = rec.get("displacement")
        if d is not None and math.isfinite(d) and d < best_so_far:
            best_so_far = d
        best_disp_history.append({
            "trial": rec["number"],
            "best_displacement": best_so_far if math.isfinite(best_so_far) else None,
        })

    elapsed_total = round(time.time() - _t0, 2)

    # 7. Build result payload
    result = {
        "n_trials": N_TRIALS,
        "elapsed_seconds": elapsed_total,
        "pareto_front": pareto_front,
        "best_min_displacement": best_min_displacement,
        "best_max_consolidation": best_max_consolidation,
        "all_trials": trial_records,
        "optimization_history": best_disp_history,
        "parameter_importance": parameter_importance,
    }

    with open(RESULTS_FILE, "w") as f:
        json.dump(result, f, indent=2)
    print(f"[optimization] Results saved to {RESULTS_FILE}")

    # Final progress
    write_progress(N_TRIALS, N_TRIALS, "completed", {
        "elapsed_seconds": elapsed_total,
        "results_file": RESULTS_FILE,
        "n_pareto": len(pareto_front),
    })

    # Quick summary
    print("\n=== Optimization Results ===")
    print(f"  Pareto front solutions: {len(pareto_front)}")
    print(f"  Best min displacement: {best_min_displacement['value']:.4e}")
    print(f"  Best max consolidation time: {best_max_consolidation['value']:.4f}")
    print(f"\n  Parameter importance (displacement): {importance_disp}")
    print(f"  Parameter importance (consolidation): {importance_t90}")
    print(f"\nDone in {elapsed_total}s.")


if __name__ == "__main__":
    main()
