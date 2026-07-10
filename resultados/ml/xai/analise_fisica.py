#!/usr/bin/env python3
"""Analytic physics reference for the XAI task (D3).

Computes closed-form 1-D consolidation proxies with the EXACT constitutive
formulas of the FEM generator (backend/solver/material.py,
generate_fem_dataset.py):

    M_oed = lambda + 2 mu                     (constrained modulus)
    M     = 1 / (phi/K_f + (alpha-phi)/K_s)   (Biot modulus)
    S_eff = 1/M + alpha^2 / M_oed
    cv    = (k / mu_f) / S_eff
    s_inf = q0 * H / M_oed                    (final drained settlement)
    p0    = q0 * alpha * M / (M_oed + alpha^2 M)   (undrained response)

with K_f = 2.2 GPa, K_s = 36 GPa, mu_f = 1e-3 Pa.s, q0 = 1 MPa, H = 1 m
(metadata.json / material.py defaults used by the dataset).

For t90 TWO proxies are computed:

* ``t90_ideal``   = 0.848 * H^2 / cv (classical Terzaghi consolidation
  degree, measured from s0 to s_inf);
* ``t90_fem_def`` reproduces the DATASET definition
  (generate_fem_dataset.compute_t90): U(t) = s(t)/s(t_end) INCLUDING the
  immediate undrained settlement s0 = q0 H / (M_oed + alpha^2 M).  With
  r = s0/s_inf = M_oed / (M_oed + alpha^2 M) and the Terzaghi degree
  Ud(Tv), s(t)/s_inf = r + (1-r) Ud(Tv); the 0.9 s(t_end) crossing gives
  Ud* = 0.9 Ud(2) - 0.1 r/(1-r), inverted by bisection and clipped at the
  first time step Tv = 2/50 (the generator returns times[0] when the
  crossing happens before the first stored step).  This term explains why
  t90 in this dataset also depends on E and alpha (through r), not only
  on cv: stiff/low-alpha samples have r ~ 0.9 and t90 collapses to the
  first time step.

It then (1) checks how faithful each proxy is to the FEM scalar target on
the test split (R2 in log10 space) and (2) runs KernelSHAP on the ANALYTIC
functions with the same background/test rows as run_xai_fem.py, giving the
physics-derived importance ranking against which the surrogate SHAP
rankings are compared in interpretacao.md.

Usage (inside the poro3d-train container):
    python resultados/ml/xai/analise_fisica.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np

SEED = 42
REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "resultados" / "ml" / "xai"))

from run_xai_fem import (  # noqa: E402
    FEATURE_NAMES_ASCII,
    FEATURE_ORDER,
    SCALAR_TARGETS,
    load_data,
)

K_F = 2.2e9
K_S = 36.0e9
MU_F = 1.0e-3
Q0 = 1.0e6
H = 1.0
TV90 = 0.848


TV_FINAL = 2.0
N_STEPS = 50


def _consolidation_degree(tv: np.ndarray) -> np.ndarray:
    """Terzaghi average consolidation degree Ud(Tv), 2000-term series."""
    n = np.arange(2000)
    m_n = np.pi * (2 * n + 1) / 2.0
    tv = np.atleast_1d(np.asarray(tv, dtype=np.float64))
    terms = (2.0 / m_n**2)[None, :] * np.exp(
        -np.outer(tv, m_n**2))
    return 1.0 - terms.sum(axis=1)


# Monotone lookup table Ud(Tv) on [1e-6, TV_FINAL] for O(1) inversion
# (the exact value below Tv = TV_FINAL/N_STEPS is irrelevant: the result
# is clipped at the first stored time step, mirroring compute_t90).
_TV_TABLE = np.logspace(-6, np.log10(TV_FINAL), 20001)
_UD_TABLE = _consolidation_degree(_TV_TABLE)


def _invert_degree(u_target: np.ndarray) -> np.ndarray:
    """Invert the monotone Ud(Tv) via interpolation on the dense table."""
    return np.interp(u_target, _UD_TABLE, _TV_TABLE)


def analytic_scalars(x_log: np.ndarray) -> np.ndarray:
    """[s_inf, p0, t90_fem_def, t90_ideal] from features
    [log10 k, log10 E, alpha, phi, nu]."""
    x_log = np.atleast_2d(x_log)
    k = 10.0 ** x_log[:, 0]
    e = 10.0 ** x_log[:, 1]
    alpha = x_log[:, 2]
    phi = x_log[:, 3]
    nu = x_log[:, 4]

    lam = e * nu / ((1 + nu) * (1 - 2 * nu))
    mu = e / (2 * (1 + nu))
    m_oed = lam + 2 * mu
    m_biot = 1.0 / (phi / K_F + (alpha - phi) / K_S)
    s_eff = 1.0 / m_biot + alpha**2 / m_oed
    cv = (k / MU_F) / s_eff

    s_inf = Q0 * H / m_oed
    p0 = Q0 * alpha * m_biot / (m_oed + alpha**2 * m_biot)
    t90_ideal = TV90 * H**2 / cv

    # Dataset definition (see module docstring)
    r = m_oed / (m_oed + alpha**2 * m_biot)          # s0 / s_inf
    u_end = _consolidation_degree(np.array([TV_FINAL]))[0]
    u_star = 0.9 * u_end - 0.1 * r / (1.0 - r)
    tv_star = np.where(u_star <= 0.0, 0.0, _invert_degree(
        np.clip(u_star, 1e-12, 0.999999)))
    tv_star = np.maximum(tv_star, TV_FINAL / N_STEPS)  # first stored step
    t90_fem_def = tv_star * H**2 / cv
    return np.column_stack([s_inf, p0, t90_fem_def, t90_ideal])


def main() -> None:
    import shap
    from sklearn.metrics import r2_score

    out_dir = REPO_ROOT / "resultados/ml/xai"
    data = load_data(REPO_ROOT / "data/training/fem")
    tr, te = data["splits"]["train"], data["splits"]["test"]

    rng = np.random.RandomState(SEED)
    bg_idx = rng.choice(len(tr), size=100, replace=False)
    background = data["x_log"][tr][bg_idx]
    x_test = data["x_log"][te]

    proxies = analytic_scalars(x_test)
    result: dict = {
        "constants": {"K_f_Pa": K_F, "K_s_Pa": K_S, "mu_f_Pa_s": MU_F,
                      "q0_Pa": Q0, "H_m": H, "Tv90": TV90,
                      "tv_final": TV_FINAL, "n_steps": N_STEPS},
        "proxy_definitions": {
            "settlement": "s_inf = q0 H / M_oed",
            "max_pressure": "p0 = q0 alpha M / (M_oed + alpha^2 M)",
            "t90": "FEM definition: 0.9 s(t_end) crossing incl. undrained "
                   "settlement (see docstring)",
            "t90_ideal": "0.848 H^2 / cv (classical consolidation degree)",
        },
        "proxy_vs_fem_test_log10_r2": {},
        "shap_analytic": {},
        "seed": SEED,
        "background": "same 100 train rows as run_xai_fem.py (seed 42)",
    }
    names = [*SCALAR_TARGETS, "t90_ideal"]
    truth_col = {"settlement": 0, "max_pressure": 1, "t90": 2,
                 "t90_ideal": 2}
    for j, t in enumerate(names):
        r2 = float(r2_score(np.log10(data["y"][te][:, truth_col[t]]),
                            np.log10(proxies[:, j])))
        result["proxy_vs_fem_test_log10_r2"][t] = r2
        print(f"[proxy] {t}: R2(log10, analitico vs FEM) = {r2:.4f}",
              flush=True)

    for j, t in enumerate(names):
        def f(x, _j=j):
            return np.log10(analytic_scalars(x)[:, _j])

        np.random.seed(SEED)
        t0 = time.perf_counter()
        explainer = shap.KernelExplainer(f, background)
        sv = np.asarray(explainer.shap_values(
            x_test, nsamples="auto", l1_reg="num_features(5)", silent=True))
        mean_abs = np.abs(sv).mean(axis=0)
        order = np.argsort(mean_abs)[::-1]
        result["shap_analytic"][t] = {
            "mean_abs_shap": {FEATURE_NAMES_ASCII[i]: float(mean_abs[i])
                              for i in range(len(FEATURE_ORDER))},
            "ranking": [FEATURE_NAMES_ASCII[i] for i in order],
            "runtime_s": round(time.perf_counter() - t0, 2),
        }
        print(f"[shap-analitico] {t}: {result['shap_analytic'][t]['ranking']}",
              flush=True)

    with open(out_dir / "fisica_referencia.json", "w",
              encoding="utf-8") as fh:
        json.dump(result, fh, indent=2, ensure_ascii=False)
    print(f"[done] {out_dir / 'fisica_referencia.json'}", flush=True)


if __name__ == "__main__":
    main()
