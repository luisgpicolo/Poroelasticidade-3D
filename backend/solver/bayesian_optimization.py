#!/usr/bin/env python3
"""
Multi-Objective Bayesian Optimization using BoTorch.

Gaussian Process surrogate with Matern 5/2 kernel and qNEHVI
(Noisy Expected Hypervolume Improvement) acquisition function for
3D poroelastic reservoir parameter optimization.

Decision variables (5), matching params.yaml training_data.parameter_ranges:
  - Permeability k          [1e-15, 1e-12] m^2   (log scale)
  - Young's modulus E       [1e9,   5e10]  Pa    (log scale)
  - Biot coefficient alpha  [0.5,   1.0]
  - Porosity phi            [0.05,  0.4]
  - Poisson's ratio nu      [0.1,   0.4]

Objectives (3):
  1. Minimize maximum surface displacement (subsidence)
  2. Minimize maximum pore pressure at production time
  3. Maximize consolidation stability (time to 90% consolidation)
     (internally negated to minimise)

Sequential loop:
  1. Fit GP model to observed data
  2. Optimise qNEHVI acquisition function
  3. Evaluate objective (Terzaghi analytical)
  4. Update dataset

Usage:
    python bayesian_optimization.py --config config.json --id bo-123 --output-dir results
"""

import argparse
import json
import math
import os
import sys
import time
from typing import Any

# ---------------------------------------------------------------------------
# Imports
# ---------------------------------------------------------------------------
try:
    import numpy as np
    import torch
    from botorch.acquisition.multi_objective.monte_carlo import (
        qNoisyExpectedHypervolumeImprovement,
    )
    from botorch.fit import fit_gpytorch_mll
    from botorch.models.gp_regression import SingleTaskGP
    from botorch.models.model_list_gp_regression import ModelListGP
    from botorch.models.transforms.outcome import Standardize
    from botorch.optim import optimize_acqf
    from botorch.utils.multi_objective.hypervolume import Hypervolume
    from botorch.utils.multi_objective.pareto import is_non_dominated
    from botorch.utils.sampling import draw_sobol_samples
    from botorch.utils.transforms import normalize, unnormalize
    from gpytorch.kernels import MaternKernel, ScaleKernel
    from gpytorch.means import ConstantMean
    from gpytorch.mlls.sum_marginal_log_likelihood import SumMarginalLogLikelihood
except ImportError as exc:
    print(f"ERROR: Missing dependency - {exc}")
    print("Install with: pip install botorch gpytorch torch")
    sys.exit(1)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
PARAM_BOUNDS_RAW = {
    "permeability_log10": (-15.0, -12.0),
    "young_modulus_log10": (9.0, 10.69897),
    "biot_coefficient":   (0.5, 1.0),
    "porosity":           (0.05, 0.4),
    "poisson_ratio":      (0.1, 0.4),
}

PARAM_NAMES = list(PARAM_BOUNDS_RAW.keys())
N_PARAMS = len(PARAM_NAMES)

# Torch bounds tensor: shape (2, N_PARAMS)
BOUNDS = torch.tensor(
    [[v[0] for v in PARAM_BOUNDS_RAW.values()],
     [v[1] for v in PARAM_BOUNDS_RAW.values()]],
    dtype=torch.double,
)

DEFAULT_N_EVALS = 200
DEFAULT_N_INITIAL = 20   # Sobol initial sample
N_OBJECTIVES = 3
MC_SAMPLES = 128
RAW_SAMPLES = 512
NUM_RESTARTS = 10

# Terzaghi defaults
DEFAULT_P0 = 1e6
DEFAULT_H = 1.0
DEFAULT_MU_F = 1e-3
DEFAULT_TOTAL_TIME = 10.0
DEFAULT_N_FOURIER = 20


# ---------------------------------------------------------------------------
# Terzaghi analytical solver (same physics as optimization.py)
# ---------------------------------------------------------------------------
def terzaghi_metrics(
    k: float, E: float, alpha: float, phi: float, nu: float,
    P0: float = DEFAULT_P0, H: float = DEFAULT_H, mu_f: float = DEFAULT_MU_F,
    total_time: float = DEFAULT_TOTAL_TIME, n_fourier: int = DEFAULT_N_FOURIER,
):
    """Return (max_displacement, max_pore_pressure, consolidation_time_90)."""
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))

    K_f = 2.2e9
    K_s = 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)

    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e) if S_e > 0 else 0.0

    mv = 1.0 / (K_dr + 4.0 * G / 3.0)
    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]

    t_final = total_time
    T_final = cv * t_final / (H * H) if H > 0 else 0.0
    U_final = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_final) for M in Ms)

    max_settlement = mv * P0 * H
    max_disp = max_settlement * U_final

    # Pore pressure at production snapshot
    t_prod = total_time * 0.1
    T_prod = cv * t_prod / (H * H) if H > 0 else 0.0
    p_initial = alpha * M_biot * P0 / (K_dr + alpha ** 2 * M_biot)
    z_mid = H / 2.0
    p_mid = p_initial * sum(
        (2.0 / M) * math.sin(M * z_mid / H) * math.exp(-M ** 2 * T_prod)
        for M in Ms
    )
    max_pressure = abs(p_mid)

    # t90 via bisection
    t_low, t_high = 0.0, total_time * 100
    t90 = t_high
    for _ in range(80):
        t_mid_val = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid_val / (H * H) if H > 0 else 0.0
        U_mid = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid) for M in Ms)
        if U_mid < 0.9:
            t_low = t_mid_val
        else:
            t_high = t_mid_val
            t90 = t_mid_val

    if cv < 1e-30:
        t90 = float("inf")

    return float(max_disp), float(max_pressure), float(t90)


# ---------------------------------------------------------------------------
# Objective evaluation (batch)
# ---------------------------------------------------------------------------
def evaluate_objectives(X: torch.Tensor, config: dict | None = None) -> torch.Tensor:
    """Evaluate objectives for a batch of parameter vectors.

    Args:
        X: (n, N_PARAMS) tensor in the raw parameter space.
        config: optional physics configuration.

    Returns:
        Y: (n, N_OBJECTIVES) tensor. All objectives are to be MINIMISED.
           Column 0: displacement, Column 1: pressure, Column 2: -t90
    """
    cfg = config or {}
    results = []
    for i in range(X.shape[0]):
        x = X[i].detach().cpu().numpy()
        k = 10.0 ** x[0]
        E = 10.0 ** x[1]
        alpha = x[2]
        phi = x[3]
        nu = x[4]

        try:
            disp, pressure, t90 = terzaghi_metrics(
                k=k, E=E, alpha=alpha, phi=phi, nu=nu,
                P0=cfg.get("P0", DEFAULT_P0),
                H=cfg.get("H", DEFAULT_H),
                mu_f=cfg.get("mu_f", DEFAULT_MU_F),
                total_time=cfg.get("total_time", DEFAULT_TOTAL_TIME),
            )
            if not math.isfinite(disp):
                disp = 1e10
            if not math.isfinite(pressure):
                pressure = 1e10
            if not math.isfinite(t90):
                t90 = 1e10
            results.append([disp, pressure, -t90])
        except Exception:
            results.append([1e10, 1e10, 0.0])

    return torch.tensor(results, dtype=torch.double)


# ---------------------------------------------------------------------------
# GP Model construction
# ---------------------------------------------------------------------------
def build_gp_model(train_X: torch.Tensor, train_Y: torch.Tensor):
    """Build a ModelListGP with Matern 5/2 kernel for each objective.

    Args:
        train_X: (n, d) normalised inputs in [0,1]^d
        train_Y: (n, m) objective values

    Returns:
        model: ModelListGP
        mll: SumMarginalLogLikelihood
    """
    models = []
    for i in range(train_Y.shape[-1]):
        y_i = train_Y[..., i : i + 1]
        covar_module = ScaleKernel(
            MaternKernel(nu=2.5, ard_num_dims=train_X.shape[-1])
        )
        model_i = SingleTaskGP(
            train_X, y_i,
            covar_module=covar_module,
            mean_module=ConstantMean(),
            outcome_transform=Standardize(m=1),
        )
        models.append(model_i)

    model = ModelListGP(*models)
    mll = SumMarginalLogLikelihood(model.likelihood, model)
    return model, mll


# ---------------------------------------------------------------------------
# Bayesian Optimizer
# ---------------------------------------------------------------------------
class BayesianOptimizer:
    """Multi-objective Bayesian optimizer with BoTorch (qNEHVI)."""

    def __init__(
        self,
        config: dict | None = None,
        n_evals: int = DEFAULT_N_EVALS,
        n_initial: int = DEFAULT_N_INITIAL,
        run_id: str = "bo",
        output_dir: str = "results",
    ):
        self.config = config or {}
        self.n_evals = n_evals
        self.n_initial = n_initial
        self.run_id = run_id
        self.output_dir = output_dir
        os.makedirs(output_dir, exist_ok=True)

        self.progress_file = os.path.join(output_dir, f"bayesian_progress_{run_id}.json")
        self.results_file = os.path.join(output_dir, f"bayesian_results_{run_id}.json")
        self.convergence_history: list[dict] = []
        self._start_time = 0.0
        self._start_iso = ""

        self.dtype = torch.double
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    def _write_progress(self, iteration: int, status: str = "running",
                        extra: dict | None = None):
        """Write progress JSON for polling."""
        elapsed = round(time.time() - self._start_time, 2)
        progress = {
            "status": status,
            "current_iteration": iteration,
            "total_iterations": self.n_evals,
            "progress": round(iteration / self.n_evals * 100, 1) if self.n_evals > 0 else 0,
            "elapsed_seconds": elapsed,
            "started_at": self._start_iso,
            "run_id": self.run_id,
            "optimizer": "BoTorch (qNEHVI)",
        }
        if extra:
            progress.update(extra)
        try:
            with open(self.progress_file, "w") as f:
                json.dump(progress, f, indent=2)
        except OSError:
            pass

    def run(self) -> dict[str, Any]:
        """Execute Bayesian optimisation loop."""
        self._start_time = time.time()
        self._start_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        self._write_progress(0, "running", {"phase": "initial_sampling"})

        torch.manual_seed(42)
        np.random.seed(42)

        bounds = BOUNDS.to(dtype=self.dtype, device=self.device)
        standard_bounds = torch.zeros(2, N_PARAMS, dtype=self.dtype, device=self.device)
        standard_bounds[1] = 1.0

        # --- Initial Sobol sampling ---
        print(f"[BoTorch] Generating {self.n_initial} initial Sobol samples...")
        sobol = draw_sobol_samples(
            bounds=standard_bounds,
            n=self.n_initial,
            q=1,
        ).squeeze(1)  # (n_initial, N_PARAMS)

        # Unnormalize to raw space
        train_X_raw = unnormalize(sobol, bounds)
        train_Y = evaluate_objectives(train_X_raw, self.config)

        # Normalise X for GP
        train_X = normalize(train_X_raw, bounds)

        all_evaluations: list[dict] = []
        self._record_evaluations(all_evaluations, train_X_raw, train_Y, iteration=0)

        # --- Sequential BO loop ---
        n_bo_iterations = self.n_evals - self.n_initial
        print(f"[BoTorch] Starting {n_bo_iterations} BO iterations...")

        for iteration in range(1, n_bo_iterations + 1):
            total_iter = self.n_initial + iteration

            try:
                # 1. Fit GP model
                model, mll = build_gp_model(train_X, train_Y)
                fit_gpytorch_mll(mll)

                # 2. Compute reference point (worst observed * 1.1)
                ref_point = (train_Y.max(dim=0).values * 1.1).tolist()

                # 3. Define qNEHVI acquisition function
                acq_func = qNoisyExpectedHypervolumeImprovement(
                    model=model,
                    ref_point=ref_point,
                    X_baseline=train_X,
                    prune_baseline=True,
                    cache_root=True,
                )

                # 4. Optimise acquisition function
                candidates, acq_value = optimize_acqf(
                    acq_function=acq_func,
                    bounds=standard_bounds,
                    q=1,
                    num_restarts=NUM_RESTARTS,
                    raw_samples=RAW_SAMPLES,
                )

                # 5. Unnormalize candidate and evaluate
                new_X_raw = unnormalize(candidates, bounds)
                new_Y = evaluate_objectives(new_X_raw, self.config)

                # 6. Update dataset
                train_X_raw = torch.cat([train_X_raw, new_X_raw], dim=0)
                train_Y = torch.cat([train_Y, new_Y], dim=0)
                train_X = normalize(train_X_raw, bounds)

                self._record_evaluations(all_evaluations, new_X_raw, new_Y, iteration=total_iter)

                # Compute hypervolume of current Pareto front
                pareto_mask = is_non_dominated(-train_Y)  # negate because we minimise
                pareto_Y = train_Y[pareto_mask]
                ref_pt_tensor = torch.tensor(ref_point, dtype=self.dtype)
                try:
                    hv_indicator = Hypervolume(ref_point=ref_pt_tensor)
                    hv_value = hv_indicator.compute(pareto_Y)
                except Exception:
                    hv_value = 0.0

                acq_val_float = float(acq_value.item()) if acq_value.numel() == 1 else float(acq_value.max().item())

                self.convergence_history.append({
                    "iteration": total_iter,
                    "hypervolume": float(hv_value),
                    "acquisition_value": acq_val_float,
                    "n_pareto": int(pareto_mask.sum().item()),
                    "best_displacement": float(train_Y[:, 0].min().item()),
                    "best_pressure": float(train_Y[:, 1].min().item()),
                    "best_neg_t90": float(train_Y[:, 2].min().item()),
                })

                # Progress
                if iteration % 10 == 0 or iteration == 1 or iteration == n_bo_iterations:
                    elapsed = round(time.time() - self._start_time, 2)
                    print(f"  [Iter {total_iter:3d}/{self.n_evals}] "
                          f"HV={float(hv_value):.6e} "
                          f"acq={acq_val_float:.4e} "
                          f"Pareto={int(pareto_mask.sum().item())} "
                          f"elapsed={elapsed}s")
                    self._write_progress(total_iter, "running", {
                        "hypervolume": float(hv_value),
                        "acquisition_value": acq_val_float,
                        "n_pareto": int(pareto_mask.sum().item()),
                        "best_displacement": float(train_Y[:, 0].min().item()),
                        "best_pressure": float(train_Y[:, 1].min().item()),
                        "best_consolidation_time": float(-train_Y[:, 2].max().item()),
                    })

            except Exception as exc:
                print(f"  [Iter {total_iter}] WARNING: {exc}")
                # Fall back to random sample
                rand_X = torch.rand(1, N_PARAMS, dtype=self.dtype, device=self.device)
                new_X_raw = unnormalize(rand_X, bounds)
                new_Y = evaluate_objectives(new_X_raw, self.config)
                train_X_raw = torch.cat([train_X_raw, new_X_raw], dim=0)
                train_Y = torch.cat([train_Y, new_Y], dim=0)
                train_X = normalize(train_X_raw, bounds)
                self._record_evaluations(all_evaluations, new_X_raw, new_Y, iteration=total_iter)

        # --- Extract final Pareto front ---
        pareto_mask = is_non_dominated(-train_Y)
        pareto_X = train_X_raw[pareto_mask]
        pareto_Y = train_Y[pareto_mask]

        pareto_results = []
        for i in range(pareto_X.shape[0]):
            x = pareto_X[i].cpu().numpy()
            y = pareto_Y[i].cpu().numpy()
            pareto_results.append({
                "params": {
                    "permeability": float(10.0 ** x[0]),
                    "young_modulus": float(10.0 ** x[1]),
                    "biot_coefficient": float(x[2]),
                    "porosity": float(x[3]),
                    "poisson_ratio": float(x[4]),
                },
                "displacement": float(y[0]),
                "pore_pressure": float(y[1]),
                "consolidation_time": float(-y[2]),
            })
        pareto_results.sort(key=lambda x: x["displacement"])

        # Model uncertainty: compute posterior std at Pareto points
        uncertainty_info = []
        try:
            model.eval()
            with torch.no_grad():
                pareto_X_norm = normalize(pareto_X, bounds)
                for i, m in enumerate(model.models):
                    posterior = m.posterior(pareto_X_norm)
                    std = posterior.variance.sqrt().squeeze(-1).cpu().numpy()
                    obj_name = ["displacement", "pore_pressure", "neg_t90"][i]
                    uncertainty_info.append({
                        "objective": obj_name,
                        "mean_std": float(np.mean(std)),
                        "max_std": float(np.max(std)),
                        "min_std": float(np.min(std)),
                    })
        except Exception:
            pass

        elapsed_total = round(time.time() - self._start_time, 2)

        result: dict[str, Any] = {
            "optimizer": "BoTorch (qNEHVI)",
            "run_id": self.run_id,
            "n_evaluations": self.n_evals,
            "n_initial": self.n_initial,
            "elapsed_seconds": elapsed_total,
            "pareto_front": pareto_results,
            "n_pareto": len(pareto_results),
            "convergence_history": self.convergence_history,
            "all_evaluations": all_evaluations,
            "model_uncertainty": uncertainty_info,
            "configuration": {
                "surrogate": "Gaussian Process (Matern 5/2)",
                "acquisition": "qNEHVI (Noisy Expected Hypervolume Improvement)",
                "mc_samples": MC_SAMPLES,
                "num_restarts": NUM_RESTARTS,
                "raw_samples": RAW_SAMPLES,
                "device": str(self.device),
                "param_bounds": {k: list(v) for k, v in PARAM_BOUNDS_RAW.items()},
            },
            "best_min_displacement": min(pareto_results, key=lambda x: x["displacement"])
            if pareto_results else None,
            "best_min_pressure": min(pareto_results, key=lambda x: x["pore_pressure"])
            if pareto_results else None,
            "best_max_consolidation": max(
                pareto_results, key=lambda x: x["consolidation_time"]
            ) if pareto_results else None,
        }

        with open(self.results_file, "w") as f:
            json.dump(result, f, indent=2)
        print(f"[BoTorch] Results saved to {self.results_file}")

        self._write_progress(self.n_evals, "completed", {
            "elapsed_seconds": elapsed_total,
            "results_file": self.results_file,
            "n_pareto": len(pareto_results),
        })

        return result

    def _record_evaluations(self, records: list, X: torch.Tensor,
                            Y: torch.Tensor, iteration: int):
        """Record evaluations."""
        for i in range(X.shape[0]):
            x = X[i].cpu().numpy()
            y = Y[i].cpu().numpy()
            records.append({
                "iteration": iteration,
                "params": {
                    "permeability": float(10.0 ** x[0]),
                    "young_modulus": float(10.0 ** x[1]),
                    "biot_coefficient": float(x[2]),
                    "porosity": float(x[3]),
                    "poisson_ratio": float(x[4]),
                },
                "displacement": float(y[0]),
                "pore_pressure": float(y[1]),
                "consolidation_time": float(-y[2]),
            })


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def parse_args():
    parser = argparse.ArgumentParser(
        description="Bayesian optimization (BoTorch qNEHVI) for 3D poroelasticity"
    )
    parser.add_argument("--config", type=str, default=None,
                        help="Path to JSON configuration file")
    parser.add_argument("--id", type=str, default="bo",
                        help="Run identifier (default: bo)")
    parser.add_argument("--output-dir", type=str, default="results",
                        help="Output directory (default: results)")
    parser.add_argument("--n-evals", type=int, default=DEFAULT_N_EVALS,
                        help=f"Total evaluation budget (default: {DEFAULT_N_EVALS})")
    parser.add_argument("--n-initial", type=int, default=DEFAULT_N_INITIAL,
                        help=f"Initial Sobol samples (default: {DEFAULT_N_INITIAL})")
    return parser.parse_args()


def main():
    args = parse_args()

    config = {}
    if args.config:
        with open(args.config) as f:
            config = json.load(f)

    print("[BoTorch] Starting Bayesian optimization")
    print(f"  Run ID: {args.id}")
    print(f"  Budget: {args.n_evals} evaluations ({args.n_initial} initial)")
    print(f"  Output: {args.output_dir}")

    optimizer = BayesianOptimizer(
        config=config,
        n_evals=args.n_evals,
        n_initial=args.n_initial,
        run_id=args.id,
        output_dir=args.output_dir,
    )

    result = optimizer.run()

    print("\n=== BoTorch Results ===")
    print(f"  Pareto front solutions: {result['n_pareto']}")
    if result.get("best_min_displacement"):
        print(f"  Best min displacement: {result['best_min_displacement']['displacement']:.4e}")
    if result.get("best_min_pressure"):
        print(f"  Best min pressure: {result['best_min_pressure']['pore_pressure']:.4e}")
    if result.get("best_max_consolidation"):
        print(f"  Best max t90: {result['best_max_consolidation']['consolidation_time']:.4f}")
    print(f"  Elapsed: {result['elapsed_seconds']}s")
    if result.get("model_uncertainty"):
        print("  Model uncertainty:")
        for u in result["model_uncertainty"]:
            print(f"    {u['objective']}: mean_std={u['mean_std']:.4e}")


if __name__ == "__main__":
    main()
