"""Adapter wrapping the solver's Sobol sensitivity analysis.

Provides a clean interface for the API layer and Dagster assets to run
SALib-based Sobol variance decomposition without touching the standalone
script's CLI or global state.
"""

from __future__ import annotations

import json
import math
import os
import time
from typing import Any

import numpy as np

try:
    from SALib.analyze import sobol as sobol_analyze
    from SALib.sample import sobol as sobol_sample
except ImportError:
    sobol_sample = None  # type: ignore[assignment]
    sobol_analyze = None  # type: ignore[assignment]

# ---------------------------------------------------------------------------
# Reuse terzaghi_metrics from the solver module
# ---------------------------------------------------------------------------
_SOLVER_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), os.pardir, os.pardir, os.pardir, "solver")
)

# Import the canonical implementation
import importlib.util as _ilu

_spec = _ilu.spec_from_file_location(
    "solver_sensitivity", os.path.join(_SOLVER_DIR, "sensitivity_analysis.py")
)
if _spec and _spec.loader:
    _mod = _ilu.module_from_spec(_spec)
    # Prevent the module-level sys.path mutation and sys.exit on missing deps
    import sys as _sys

    _orig_exit = _sys.exit
    _sys.exit = lambda *a, **kw: None  # type: ignore[assignment]
    try:
        _spec.loader.exec_module(_mod)  # type: ignore[union-attr]
    except SystemExit:
        pass
    finally:
        _sys.exit = _orig_exit  # type: ignore[assignment]
    terzaghi_metrics = _mod.terzaghi_metrics  # type: ignore[union-attr]
else:
    # Fallback: inline copy (same physics)
    def terzaghi_metrics(  # type: ignore[misc]
        k, E, alpha, phi, nu,
        P0=1e6, H=1.0, mu_f=1e-3,
        total_time=10.0, num_steps=10, n_fourier=20,
    ):
        G = E / (2.0 * (1.0 + nu))
        K_dr = E / (3.0 * (1.0 - 2.0 * nu))
        K_f, K_s = 2.2e9, 36.0e9
        M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
        S_e = alpha ** 2 / K_dr + 1.0 / M_biot
        cv = k / (mu_f * S_e)
        mv = 1.0 / (K_dr + 4.0 * G / 3.0)
        Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]
        t_final = total_time
        T_final = cv * t_final / (H * H) if H > 0 else 0.0
        U_final = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_final) for M in Ms)
        max_disp = mv * P0 * H * U_final
        max_pres = 0.0
        for zN in [i / 20.0 for i in range(21)]:
            p_val = sum(
                (2.0 / M) * math.sin(M * zN) * math.exp(-M ** 2 * T_final) for M in Ms
            ) * P0
            if abs(p_val) > abs(max_pres):
                max_pres = abs(p_val)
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
        return float(max_disp), float(max_pres), float(t90)

# ---------------------------------------------------------------------------
# Default problem definition (matches solver/sensitivity_analysis.py)
# ---------------------------------------------------------------------------
DEFAULT_PROBLEM: dict[str, Any] = {
    "num_vars": 5,
    "names": ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"],
    "bounds": [
        [-15, -12],                    # log10(k)
        [9, math.log10(5e10)],         # log10(E)
        [0.5, 1.0],                    # alpha
        [0.05, 0.4],                   # phi
        [0.1, 0.4],                    # nu
    ],
}

LOG_SCALE_INDICES = {0, 1}

RESULTS_DIR = os.path.join(_SOLVER_DIR, "results")
RESULTS_FILE = os.path.join(RESULTS_DIR, "sensitivity_results.json")


class SobolSensitivityAdapter:
    """Run SALib Sobol sensitivity analysis using terzaghi_metrics."""

    def __init__(self) -> None:
        if sobol_sample is None or sobol_analyze is None:
            raise ImportError(
                "SALib is required for Sobol sensitivity analysis. "
                "Install with: pip install SALib"
            )

    # ------------------------------------------------------------------
    def run_analysis(
        self,
        n_samples: int = 64,
        parameter_ranges: dict[str, tuple[float, float]] | None = None,
    ) -> dict[str, Any]:
        """Run full Sobol analysis.

        Args:
            n_samples: Base Saltelli sample count (power of 2 recommended).
                       Total evaluations = n_samples * (2 * D + 2).
            parameter_ranges: Optional overrides for parameter bounds.
                              Keys must be from DEFAULT_PROBLEM["names"].

        Returns:
            Structured dict with S1/ST indices, confidence intervals,
            and metadata.  Also persisted to ``sensitivity_results.json``.
        """
        problem = self._build_problem(parameter_ranges)

        t0 = time.time()
        started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        # 1. Generate Saltelli samples
        param_values = sobol_sample.sample(problem, n_samples, calc_second_order=False)
        n_evals = param_values.shape[0]

        # Convert log-scale columns
        for idx in LOG_SCALE_INDICES:
            param_values[:, idx] = 10.0 ** param_values[:, idx]

        # 2. Evaluate model at each sample
        Y_disp = np.zeros(n_evals)
        Y_pres = np.zeros(n_evals)
        Y_t90 = np.zeros(n_evals)

        for i in range(n_evals):
            k_i = param_values[i, 0]
            E_i = param_values[i, 1]
            alpha_i = param_values[i, 2]
            phi_i = param_values[i, 3]
            nu_i = param_values[i, 4]

            try:
                d, p, t90 = terzaghi_metrics(k_i, E_i, alpha_i, phi_i, nu_i, num_steps=10)
                Y_disp[i] = d
                Y_pres[i] = p
                Y_t90[i] = t90
            except Exception:
                Y_disp[i] = np.nan
                Y_pres[i] = np.nan
                Y_t90[i] = np.nan

        # Replace inf/nan so Sobol doesn't choke
        for Y in (Y_disp, Y_pres, Y_t90):
            bad = ~np.isfinite(Y)
            if bad.any():
                finite_max = np.nanmax(Y[np.isfinite(Y)]) if np.isfinite(Y).any() else 1.0
                Y[bad] = finite_max * 10

        # 3. Sobol analysis per QoI
        # Re-build problem with log-scale bounds (SALib needs the original space)
        problem_for_analysis = self._build_problem(parameter_ranges)
        outputs: dict[str, dict[str, Any]] = {}
        for name, Y in [
            ("max_displacement", Y_disp),
            ("max_pressure", Y_pres),
            ("consolidation_time", Y_t90),
        ]:
            Si = sobol_analyze.analyze(
                problem_for_analysis, Y, calc_second_order=False, print_to_console=False,
            )
            outputs[name] = {
                "S1": [round(float(v), 6) for v in Si["S1"]],
                "ST": [round(float(v), 6) for v in Si["ST"]],
                "S1_conf": [round(float(v), 6) for v in Si["S1_conf"]],
                "ST_conf": [round(float(v), 6) for v in Si["ST_conf"]],
            }

        elapsed = round(time.time() - t0, 2)

        result: dict[str, Any] = {
            "method": "sobol",
            "n_samples": n_samples,
            "n_evaluations": int(n_evals),
            "elapsed_seconds": elapsed,
            "started_at": started_at,
            "parameters": list(problem["names"]),
            "outputs": outputs,
            "raw_data": {
                "parameter_sets": [[round(float(v), 8) for v in row] for row in param_values[:200].tolist()],
                "max_displacement": [round(float(v), 8) for v in Y_disp[:200].tolist()],
                "max_pressure": [round(float(v), 4) for v in Y_pres[:200].tolist()],
                "consolidation_time": [round(float(v), 4) for v in Y_t90[:200].tolist()],
            },
        }

        # Persist to disk
        os.makedirs(RESULTS_DIR, exist_ok=True)
        with open(RESULTS_FILE, "w") as f:
            json.dump(result, f, indent=2)

        return result

    # ------------------------------------------------------------------
    def get_latest_results(self) -> dict[str, Any] | None:
        """Load the most recent sensitivity results from disk."""
        if not os.path.isfile(RESULTS_FILE):
            return None
        with open(RESULTS_FILE) as f:
            return json.load(f)

    # ------------------------------------------------------------------
    @staticmethod
    def _build_problem(
        parameter_ranges: dict[str, tuple[float, float]] | None = None,
    ) -> dict[str, Any]:
        """Build SALib problem dict, optionally overriding bounds."""
        problem = {
            "num_vars": DEFAULT_PROBLEM["num_vars"],
            "names": list(DEFAULT_PROBLEM["names"]),
            "bounds": [list(b) for b in DEFAULT_PROBLEM["bounds"]],
        }
        if parameter_ranges:
            name_to_idx = {n: i for i, n in enumerate(problem["names"])}
            for name, (lo, hi) in parameter_ranges.items():
                if name in name_to_idx:
                    problem["bounds"][name_to_idx[name]] = [lo, hi]
        return problem
