#!/usr/bin/env python3
"""
Sensitivity Analysis for 3D Poroelasticity (Terzaghi Analytical Solution).

Uses SALib (Sobol / Saltelli sampling) to compute first-order (S1) and
total-order (ST) sensitivity indices for three output metrics:
  - Maximum displacement at t_final
  - Maximum pressure at t_final
  - Time to 90% consolidation

Parameters varied (5):
  - Permeability k          [1e-16, 1e-12] m²   (log scale)
  - Young's modulus E       [1e8,   50e9]  Pa    (log scale)
  - Biot coefficient alpha  [0.3,   1.0]
  - Porosity phi            [0.05,  0.45]
  - Poisson's ratio nu      [0.1,   0.35]

Usage:
    C:\\Python314\\python.exe sensitivity_analysis.py
"""

import json
import math
import os
import sys
import time

# ---------------------------------------------------------------------------
# Ensure SALib (installed on D:\salib_env) is importable
# ---------------------------------------------------------------------------
SALIB_PATH = r"D:\salib_env"
if SALIB_PATH not in sys.path:
    sys.path.insert(0, SALIB_PATH)

try:
    import numpy as np
    from SALib.sample import sobol as sobol_sample
    from SALib.analyze import sobol as sobol_analyze
except ImportError as exc:
    print(f"ERROR: Missing dependency — {exc}")
    print("Install SALib with:")
    print('  C:\\Python314\\python.exe -m pip install --target D:\\salib_env SALib')
    sys.exit(1)

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_DIR = os.path.join(SCRIPT_DIR, "results")
RESULTS_FILE = os.path.join(RESULTS_DIR, "sensitivity_results.json")
PROGRESS_FILE = os.path.join(RESULTS_DIR, "sensitivity_progress.json")

os.makedirs(RESULTS_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Problem definition (SALib format)
# ---------------------------------------------------------------------------
N_SAMPLES = 64  # base sample count (power of 2 for Sobol sequence convergence)
                 # Saltelli/Sobol generates N*(2D+2) = 64*12 = 768 evaluations

PROBLEM = {
    "num_vars": 5,
    "names": ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"],
    "bounds": [
        [-16, -12],   # log10(k)
        [8, math.log10(50e9)],  # log10(E)  — 1e8 .. 5e10
        [0.3, 1.0],   # alpha
        [0.05, 0.45], # phi
        [0.1, 0.35],  # nu
    ],
}

# Indices 0 and 1 are sampled in log-space and converted below
LOG_SCALE_INDICES = {0, 1}


# ---------------------------------------------------------------------------
# Terzaghi analytical consolidation solver (vectorised per parameter set)
# ---------------------------------------------------------------------------
def terzaghi_metrics(k, E, alpha, phi, nu,
                     P0=1e6, H=1.0, mu_f=1e-3,
                     total_time=10.0, num_steps=10, n_fourier=20):
    """Return (max_displacement, max_pressure, consolidation_time_90).

    All scalars for a single parameter set.
    """
    # Elastic moduli
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))

    # Biot modulus
    K_f = 2.2e9
    K_s = 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)

    # Storage & consolidation coefficient
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)

    # Compressibility
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)

    # Fourier terms
    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]

    dt = total_time / num_steps
    times = [i * dt for i in range(num_steps + 1)]

    # --- Max displacement & pressure at t_final ---
    t_final = times[-1]
    T_final = cv * t_final / (H * H) if H > 0 else 0.0

    # Consolidation ratio at t_final
    U_final = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_final) for M in Ms)

    # Max displacement occurs at z=0 (bottom)
    max_settlement = mv * P0 * H
    max_disp = max_settlement * U_final  # at z=0, (1 - z/H)=1

    # Max pressure at t_final — peak is at z/H ~ 0.5 for mid-consolidation
    # Evaluate at several z values to find the true max
    max_pres = 0.0
    for zN in [i / 20.0 for i in range(21)]:
        p_val = sum(
            (2.0 / M) * math.sin(M * zN) * math.exp(-M ** 2 * T_final)
            for M in Ms
        ) * P0
        if abs(p_val) > abs(max_pres):
            max_pres = abs(p_val)

    # --- Time to 90 % consolidation ---
    # Binary-search for U(t) = 0.9
    t_low, t_high = 0.0, total_time * 100  # generous upper bound
    t90 = t_high
    for _ in range(80):  # bisection iterations (plenty for convergence)
        t_mid = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid / (H * H) if H > 0 else 0.0
        U_mid = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid) for M in Ms)
        if U_mid < 0.9:
            t_low = t_mid
        else:
            t_high = t_mid
            t90 = t_mid
    # If cv ~ 0 consolidation never reaches 90 %
    if cv < 1e-30:
        t90 = float("inf")

    return float(max_disp), float(max_pres), float(t90)


# ---------------------------------------------------------------------------
# Progress helper
# ---------------------------------------------------------------------------
def write_progress(current, total, status="running", extra=None):
    progress = {
        "status": status,
        "current_sample": current,
        "total_samples": total,
        "progress": round(current / total * 100, 1) if total > 0 else 0,
        "started_at": _start_iso,
    }
    if extra:
        progress.update(extra)
    try:
        with open(PROGRESS_FILE, "w") as f:
            json.dump(progress, f)
    except OSError:
        pass  # non-critical


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    global _start_iso
    _start_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    t0 = time.time()

    print(f"[sensitivity] Generating Saltelli samples (N={N_SAMPLES}, D={PROBLEM['num_vars']}) ...")
    param_values = sobol_sample.sample(PROBLEM, N_SAMPLES, calc_second_order=False)
    n_evals = param_values.shape[0]
    print(f"[sensitivity] Total evaluations: {n_evals}")

    # Convert log-scale columns back to real values
    for idx in LOG_SCALE_INDICES:
        param_values[:, idx] = 10.0 ** param_values[:, idx]

    # Storage for outputs
    Y_disp = np.zeros(n_evals)
    Y_pres = np.zeros(n_evals)
    Y_t90 = np.zeros(n_evals)

    write_progress(0, n_evals, "running")

    for i in range(n_evals):
        k_i = param_values[i, 0]
        E_i = param_values[i, 1]
        alpha_i = param_values[i, 2]
        phi_i = param_values[i, 3]
        nu_i = param_values[i, 4]

        try:
            d, p, t90 = terzaghi_metrics(k_i, E_i, alpha_i, phi_i, nu_i,
                                          num_steps=10)
            Y_disp[i] = d
            Y_pres[i] = p
            Y_t90[i] = t90
        except Exception as exc:
            # Fallback: mark as NaN — Sobol analysis can handle sparse failures
            print(f"  [warning] sample {i} failed: {exc}")
            Y_disp[i] = np.nan
            Y_pres[i] = np.nan
            Y_t90[i] = np.nan

        if (i + 1) % 20 == 0 or i == n_evals - 1:
            elapsed = round(time.time() - t0, 2)
            print(f"  [{i + 1}/{n_evals}] elapsed={elapsed}s")
            write_progress(i + 1, n_evals, "running", {"elapsed_seconds": elapsed})

    # Replace any inf/nan with large finite values so Sobol doesn't choke
    for Y in (Y_disp, Y_pres, Y_t90):
        bad = ~np.isfinite(Y)
        if bad.any():
            finite_max = np.nanmax(Y[np.isfinite(Y)]) if np.isfinite(Y).any() else 1.0
            Y[bad] = finite_max * 10

    # ---- Sobol analysis ----
    print("[sensitivity] Computing Sobol indices ...")
    outputs = {}
    for name, Y in [("max_displacement", Y_disp),
                     ("max_pressure", Y_pres),
                     ("consolidation_time", Y_t90)]:
        Si = sobol_analyze.analyze(PROBLEM, Y, calc_second_order=False, print_to_console=False)
        outputs[name] = {
            "S1": [round(float(v), 6) for v in Si["S1"]],
            "ST": [round(float(v), 6) for v in Si["ST"]],
            "S1_conf": [round(float(v), 6) for v in Si["S1_conf"]],
            "ST_conf": [round(float(v), 6) for v in Si["ST_conf"]],
        }

    elapsed_total = round(time.time() - t0, 2)

    # ---- Build result payload ----
    result = {
        "method": "sobol",
        "n_samples": N_SAMPLES,
        "n_evaluations": int(n_evals),
        "elapsed_seconds": elapsed_total,
        "parameters": list(PROBLEM["names"]),
        "outputs": outputs,
        "raw_data": {
            "parameter_sets": param_values.tolist(),
            "max_displacement": Y_disp.tolist(),
            "max_pressure": Y_pres.tolist(),
            "consolidation_time": Y_t90.tolist(),
        },
    }

    with open(RESULTS_FILE, "w") as f:
        json.dump(result, f, indent=2)
    print(f"[sensitivity] Results saved to {RESULTS_FILE}")

    # Final progress
    write_progress(n_evals, n_evals, "completed", {
        "elapsed_seconds": elapsed_total,
        "results_file": RESULTS_FILE,
    })

    # Quick summary
    print("\n=== Sobol Sensitivity Indices ===")
    for metric, data in outputs.items():
        print(f"\n  {metric}:")
        for j, pname in enumerate(PROBLEM["names"]):
            print(f"    {pname:20s}  S1={data['S1'][j]:+.4f}  ST={data['ST'][j]:+.4f}")

    print(f"\nDone in {elapsed_total}s.")


if __name__ == "__main__":
    main()
