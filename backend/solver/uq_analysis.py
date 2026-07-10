#!/usr/bin/env python3
"""Uncertainty quantification (UQ) for the FEM Biot surrogates -- Phase 2 / D2.

Models analysed
---------------
1. **FNO MC Dropout** -- checkpoint ``data/models/fem/fno_fem_mc_dropout.pt``
   (``FNO2dMCDropout``, dropout p=0.1 after each Fourier block).  Keeping the
   module in ``train()`` mode at inference leaves dropout active, so N_MC
   stochastic forward passes give a predictive mean and std per
   (sample, t, z, variable) -- MC Dropout epistemic UQ (Gal & Ghahramani,
   2016).  Stds are denormalised to physical units with the train-split
   z-score scalers stored in the checkpoint.
2. **GP posterior std** -- ``data/models/fem/gp_{fields,scalars}.joblib``
   (bundles from ``backend/solver/hpo_classical.py``).
   Fields: the multi-output GP predicts the 8 scaled PCA coefficients of each
   field; ``predict(X, return_std=True)`` gives the per-coefficient posterior
   std, propagated through the orthonormal PCA basis assuming posterior
   independence between coefficients (sklearn fits one shared-kernel GP with
   independent outputs):  Var(field_j) = sum_c (coef_scale*std_c)^2 * V[c,j]^2
   with V = ``pca.components_``.
   Scalars: per-target GPs trained on log10(y) with ``normalize_y=True``;
   mean and std live in log10-target space.

Project hypothesis (quantified)
-------------------------------
"A incerteza deve crescer perto das bordas do espaco parametrico."
In the min-max normalised sampling space u in [0,1]^5 (log10 for k and E,
bounds from the LHS design) we compute per sample: the Euclidean distance to
the hypercube centre and the minimum distance to the border
d_border = min_j min(u_j, 1-u_j) (negative outside the cube).  Spearman rank
correlations between those distances and the mean predictive std are reported
per model and per output variable.  An EXTRA extrapolation set is generated
OUTSIDE the training ranges (each range extended by 20% of its span per side
in sampling space, clamped to physical limits), with ANALYTICAL ground truth:
Terzaghi 1-D consolidation with the exact cv / p_init / time conventions of
``generate_fem_dataset.py`` (drained face at z=0, positive-compression
pressure, raw negative-settlement uz).  Analytical von Mises is not available
(the dataset one is the real DG0 FEM von Mises), so extrapolation errors are
only evaluated for pressure and displacement; predictive stds are evaluated
for all three variables.

Calibration
-----------
Empirical coverage of +-z*sigma intervals vs nominal level on the test split,
elementwise over the (sample, t, z) grid per field variable (and per scalar
target in log10 space for the GP).  The task-required nominal 95% (z=1.96)
and the +-2*sigma interval (nominal 95.45%) are both reported.

Acceptance criteria
-------------------
``docs/data-science/validation-benchmarks.md`` defines no UQ-specific
criteria, so we document and adopt: (i) the border hypothesis is considered
confirmed when the Spearman correlation between predictive std and the
distance beyond the border (test + extrapolation) is positive with p < 0.05;
(ii) calibration is reported descriptively (no pass/fail); (iii) the MC mean
prediction must keep the Phase-2 default R2 >= 0.90 / relative L2 <= 10% per
variable on the test split.

Outputs
-------
``resultados/ml/uq/*.png`` (300 dpi, pt-BR labels) and
``resultados/ml/uq/uq_summary.json``; MLflow experiment ``uq_fem``.

Usage (inside the poro3d-train container, repo mounted at /repo):
    python backend/solver/uq_analysis.py                 # full analysis
    python backend/solver/uq_analysis.py --skip-fno      # GP-only (no ckpt)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import h5py
import joblib
import numpy as np
from scipy import stats
from scipy.stats import qmc

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from solver.generate_fem_dataset import (  # noqa: E402
    MU_F,
    P0,
    H,
    consolidation_coefficient,
)
from solver.material import PoroelasticMaterial  # noqa: E402

SEED = 42
N_MC_DEFAULT = 50
TV_FINAL = 2.0
REPO_ROOT = Path(__file__).resolve().parents[2]
FIELD_NAMES = ["pressure", "displacement", "von_mises"]
SCALAR_TARGETS = ["settlement", "max_pressure", "t90"]
FIELD_LABELS_PT = {
    "pressure": "Pressão de poro [Pa]",
    "displacement": "Deslocamento $u_z$ [m]",
    "von_mises": "Tensão de von Mises [Pa]",
}
FIELD_TITLES_PT = {
    "pressure": "Pressão de poro",
    "displacement": "Deslocamento $u_z$",
    "von_mises": "Tensão de von Mises",
}
SCALAR_LABELS_PT = {
    "settlement": "Recalque máximo $|u_z|$",
    "max_pressure": "Pressão de poro máxima",
    "t90": "$t_{90}$",
}
# Physical clamps for the +-20% extended sampling box (sampling space):
# nu < 0.5 (elasticity), alpha <= 1 (Biot), phi > 0 (porosity).
PHYSICAL_CLAMPS = {
    "poisson_ratio": (0.01, 0.49),
    "biot_coefficient": (0.05, 1.0),
    "porosity": (0.01, 0.99),
}
NOMINAL_LEVELS = [0.50, 0.6827, 0.80, 0.90, 0.95, 0.9545, 0.99]


def set_seed(seed: int = SEED) -> None:
    np.random.seed(seed)


# ── Dataset ──────────────────────────────────────────────────────────────


def load_dataset(h5_path: Path) -> dict:
    """Fields, parameters, scalar targets, splits and conventions."""
    with h5py.File(h5_path, "r") as hf:
        params = np.array(hf["parameters"], dtype=np.float64)
        pressure = np.array(hf["pressure_fields"], dtype=np.float64)
        disp = np.array(hf["displacement_fields"], dtype=np.float64)
        von_mises = np.array(hf["von_mises_fields"], dtype=np.float64)
        z = np.array(hf["z_coords"], dtype=np.float64)
        t_norm = np.array(hf["t_normalized"], dtype=np.float64)
        sample_t_end = np.array(hf["sample_t_end"], dtype=np.float64)
        wall = np.array(hf["sample_wall_time_s"], dtype=np.float64)
        scalars = np.column_stack(
            [np.array(hf[f"targets_{t}"], dtype=np.float64) for t in SCALAR_TARGETS]
        )
        attrs = hf.attrs
        param_names = [str(p) for p in attrs["param_names"]]
        param_bounds = json.loads(attrs["param_bounds"])
        log_params = json.loads(attrs["log_scale_params"])
        splits = {
            "train": np.array(attrs["train_indices"], dtype=np.int64),
            "validation": np.array(attrs["validation_indices"], dtype=np.int64),
            "test": np.array(attrs["test_indices"], dtype=np.int64),
        }
    fields = np.stack([pressure, disp, von_mises], axis=-1)  # (N, T, Z, 3)
    if np.isnan(fields).any():
        raise ValueError("NaN in FEM fields")
    return {
        "params": params,
        "fields": fields,
        "scalars": scalars,
        "z": z,
        "t_norm": t_norm,
        "sample_t_end": sample_t_end,
        "param_names": param_names,
        "param_bounds": param_bounds,
        "log_params": log_params,
        "splits": splits,
        "fem_baseline_s": float(np.nanmean(wall)),
    }


def to_sampling_space(
    params: np.ndarray, param_names: list, log_params: list
) -> np.ndarray:
    """Physical parameters -> LHS sampling space (log10 for k and E)."""
    out = params.astype(np.float64).copy()
    for j, name in enumerate(param_names):
        if name in log_params:
            out[:, j] = np.log10(out[:, j])
    return out


def to_unit_cube(
    params: np.ndarray, param_names: list, param_bounds: dict, log_params: list
) -> np.ndarray:
    """Min-max normalise to the LHS unit cube (log10 space for k and E).

    Values outside the training bounds map linearly outside [0, 1] -- the
    normalisation is NOT clipped (same convention as train_fno.py).
    """
    smp = to_sampling_space(params, param_names, log_params)
    out = np.zeros_like(smp)
    for j, name in enumerate(param_names):
        lo, hi = param_bounds[name]
        if name in log_params:
            lo, hi = np.log10(lo), np.log10(hi)
        out[:, j] = (smp[:, j] - lo) / (hi - lo)
    return out


def border_distances(u: np.ndarray) -> dict:
    """Distance diagnostics in the normalised sampling cube.

    d_center: Euclidean distance to the centre (0.5, ..., 0.5).
    d_border: min_j min(u_j, 1 - u_j); positive inside, negative outside
              (magnitude = largest per-coordinate overshoot).
    """
    d_center = np.linalg.norm(u - 0.5, axis=1)
    d_border = np.minimum(u, 1.0 - u).min(axis=1)
    return {"d_center": d_center, "d_border": d_border}


# ── Analytical Terzaghi (dataset conventions) ────────────────────────────


def terzaghi_sample(
    k: float,
    e_mod: float,
    nu: float,
    alpha: float,
    phi: float,
    t_norm: np.ndarray,
    z: np.ndarray,
    n_fourier: int = 200,
) -> dict:
    """Analytical Terzaghi fields on the dataset (t_norm, z) grid.

    Same conventions as generate_fem_dataset.py: drained face at z=0,
    impermeable at z=H, undrained Skempton initial pressure
    p_init = alpha*M*P0 / (M_oed + alpha^2*M), cv from
    consolidation_coefficient(); pressure returned in the
    positive-compression convention, uz raw (settlement negative).
    Because t = t_norm * t_end with t_end = TV_FINAL*H^2/cv, the
    dimensionless time is Tv = TV_FINAL * t_norm for every sample.

    Displacement (exact coupled-Biot 1-D solution, includes the
    instantaneous undrained settlement): with the total stress constant
    (sigma_zz = P0) the oedometric strain is (P0 - alpha*p)/M_oed, so
        uz(z, t) = -(1/M_oed) * [P0*(H - z) - alpha * int_z^H p dz'],
    and the integral has the closed form
        int_z^H p dz' = p_init * H * sum_n (2/M_n^2) cos(M_n z/H) e^{-M_n^2 Tv}.
    At t=0+ this reduces to the undrained settlement
    -(H - z)*P0/(M_oed + alpha^2*M); at t=inf to -(H - z)*P0/M_oed.
    """
    mat = PoroelasticMaterial(E=e_mod, nu=nu, k=k, alpha=alpha, phi=phi, mu_f=MU_F)
    cv = consolidation_coefficient(mat)
    t_end = TV_FINAL * H**2 / cv
    m_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    m_biot = mat.biot_modulus
    p_init = alpha * m_biot * P0 / (m_oed + alpha**2 * m_biot)

    tv = TV_FINAL * t_norm
    ms = (2.0 * np.arange(n_fourier) + 1.0) * np.pi / 2.0
    exp_t = np.exp(-np.outer(tv, ms**2))  # (n_t, n_f)
    sin_z = np.sin(np.outer(z / H, ms))  # (n_z, n_f)
    cos_z = np.cos(np.outer(z / H, ms))  # (n_z, n_f)
    p = (exp_t * (2.0 / ms)) @ sin_z.T * p_init  # positive compression
    int_p = (exp_t * (2.0 / ms**2)) @ cos_z.T * (p_init * H)  # int_z^H p dz'
    uz = -(P0 * (H - z)[None, :] - alpha * int_p) / m_oed  # settlement < 0
    return {"p": p, "uz": uz, "cv": cv, "t_end": t_end, "p_init": p_init}


def build_extrapolation_set(
    data: dict, n_candidates: int, expand: float = 0.20
) -> dict:
    """LHS points in the +-20% extended box, kept only OUTSIDE the unit cube.

    The extension is per parameter, in sampling space (log10 for k and E):
    [lo - expand*(hi-lo), hi + expand*(hi-lo)], clamped to PHYSICAL_CLAMPS.
    Ground truth: analytical Terzaghi (pressure, uz) on the dataset grid.
    """
    names, bounds, logp = data["param_names"], data["param_bounds"], data["log_params"]
    ext_bounds_smp, ext_bounds_phys = {}, {}
    for name in names:
        lo, hi = bounds[name]
        if name in logp:
            lo, hi = np.log10(lo), np.log10(hi)
        width = hi - lo
        elo, ehi = lo - expand * width, hi + expand * width
        if name in PHYSICAL_CLAMPS:
            clo, chi = PHYSICAL_CLAMPS[name]
            elo, ehi = max(elo, clo), min(ehi, chi)
        ext_bounds_smp[name] = [float(elo), float(ehi)]
        if name in logp:
            ext_bounds_phys[name] = [float(10**elo), float(10**ehi)]
        else:
            ext_bounds_phys[name] = [float(elo), float(ehi)]

    sampler = qmc.LatinHypercube(d=len(names), seed=SEED)
    unit = sampler.random(n=n_candidates)
    lo_v = np.array([ext_bounds_smp[n][0] for n in names])
    hi_v = np.array([ext_bounds_smp[n][1] for n in names])
    smp = qmc.scale(unit, lo_v, hi_v)  # sampling space

    params_phys = smp.copy()
    for j, name in enumerate(names):
        if name in logp:
            params_phys[:, j] = 10 ** smp[:, j]

    u = to_unit_cube(params_phys, names, bounds, logp)
    outside = ((u < -1e-9) | (u > 1.0 + 1e-9)).any(axis=1)
    params_phys, u = params_phys[outside], u[outside]

    truth_p = np.zeros((len(params_phys), len(data["t_norm"]), len(data["z"])))
    truth_uz = np.zeros_like(truth_p)
    cvs, t_ends = np.zeros(len(params_phys)), np.zeros(len(params_phys))
    kk, ee, nn, aa, pp = (names.index(x) for x in (
        "permeability", "young_modulus", "poisson_ratio",
        "biot_coefficient", "porosity"))
    for i, row in enumerate(params_phys):
        res = terzaghi_sample(
            row[kk], row[ee], row[nn], row[aa], row[pp],
            data["t_norm"], data["z"],
        )
        truth_p[i], truth_uz[i] = res["p"], res["uz"]
        cvs[i], t_ends[i] = res["cv"], res["t_end"]

    dists = border_distances(u)
    return {
        "params": params_phys,
        "u": u,
        "truth_pressure": truth_p,
        "truth_displacement": truth_uz,
        "cv": cvs,
        "t_end": t_ends,
        "n": int(len(params_phys)),
        "n_candidates": int(n_candidates),
        "extended_bounds_sampling_space": ext_bounds_smp,
        "extended_bounds_physical": ext_bounds_phys,
        "clamps": {k: list(v) for k, v in PHYSICAL_CLAMPS.items()},
        **dists,
    }


def analytic_vs_fem_check(data: dict, n_check: int = 75) -> dict:
    """Rel. L2 between analytical Terzaghi and the stored FEM fields (test).

    Evidence that the analytical reference is a valid ground truth for the
    extrapolation set (expected: a few %, FEM mesh [4,4,32] is coarse).
    """
    names = data["param_names"]
    kk, ee, nn, aa, pp = (names.index(x) for x in (
        "permeability", "young_modulus", "poisson_ratio",
        "biot_coefficient", "porosity"))
    idx = data["splits"]["test"][:n_check]
    rel_p, rel_u = [], []
    for i in idx:
        row = data["params"][i]
        res = terzaghi_sample(
            row[kk], row[ee], row[nn], row[aa], row[pp],
            data["t_norm"], data["z"],
        )
        fem_p = data["fields"][i, :, :, 0]
        fem_u = data["fields"][i, :, :, 1]
        rel_p.append(np.linalg.norm(res["p"] - fem_p) / np.linalg.norm(fem_p))
        rel_u.append(np.linalg.norm(res["uz"] - fem_u) / np.linalg.norm(fem_u))
    return {
        "n_samples": int(len(idx)),
        "pressure_rel_l2_mean": float(np.mean(rel_p)),
        "pressure_rel_l2_max": float(np.max(rel_p)),
        "displacement_rel_l2_mean": float(np.mean(rel_u)),
        "displacement_rel_l2_max": float(np.max(rel_u)),
        "note": "Terzaghi analitico vs FEM armazenado (split de teste); "
                "valida o uso da referencia analitica na extrapolacao",
    }


# ── Metrics ──────────────────────────────────────────────────────────────


def metrics_block(pred: np.ndarray, true: np.ndarray) -> dict:
    """R2, relative L2 (per-sample mean + global), MAE, RMSE."""
    diff = pred - true
    ss_res = float(np.sum(diff**2))
    ss_tot = float(np.sum((true - true.mean()) ** 2))
    n = pred.shape[0]
    d = diff.reshape(n, -1)
    t = true.reshape(n, -1)
    rel = np.linalg.norm(d, axis=1) / (np.linalg.norm(t, axis=1) + 1e-30)
    return {
        "r2": 1.0 - ss_res / (ss_tot + 1e-30),
        "rel_l2": float(rel.mean()),
        "rel_l2_global": float(np.linalg.norm(d) / (np.linalg.norm(t) + 1e-30)),
        "mae": float(np.abs(diff).mean()),
        "rmse": float(np.sqrt((diff**2).mean())),
    }


def coverage_curve(err_abs: np.ndarray, sigma: np.ndarray) -> dict:
    """Empirical coverage of +-z(level)*sigma for the NOMINAL_LEVELS."""
    out = {}
    for level in NOMINAL_LEVELS:
        zq = float(stats.norm.ppf(0.5 + level / 2.0))
        out[f"{level:.4f}"] = float(np.mean(err_abs <= zq * sigma))
    return out


def spearman_dict(x: np.ndarray, y: np.ndarray) -> dict:
    rho, p = stats.spearmanr(x, y)
    return {"rho": float(rho), "p_value": float(p), "n": int(len(x))}


# ── FNO MC Dropout ───────────────────────────────────────────────────────


def build_fno_inputs(
    params: np.ndarray, data: dict, scalers: dict
) -> object:
    """(n, T, Z, 7) FNO input tensor using the checkpoint's normalisation."""
    import torch

    names = scalers["param_names"]
    bounds = scalers["param_bounds"]
    logp = scalers["log_scale_params"]
    u = to_unit_cube(params, names, bounds, logp).astype(np.float32)
    n_t, n_z = len(data["t_norm"]), len(data["z"])
    t_grid = np.tile(data["t_norm"][:, None], (1, n_z)).astype(np.float32)
    z_grid = np.tile(data["z"][None, :], (n_t, 1)).astype(np.float32)
    x = np.empty((len(params), n_t, n_z, 7), dtype=np.float32)
    x[..., :5] = u[:, None, None, :]
    x[..., 5] = t_grid[None]
    x[..., 6] = z_grid[None]
    return torch.from_numpy(x)


def load_fno_mc(ckpt_path: Path) -> dict:
    import torch

    from solver.fno_model import FNO2dMCDropout

    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    if not ckpt.get("mc_dropout", False):
        raise ValueError(f"{ckpt_path} is not an MC-Dropout checkpoint")
    model = FNO2dMCDropout(**ckpt["config"])
    model.load_state_dict(ckpt["model_state_dict"])
    return {"model": model, "ckpt": ckpt, "scalers": ckpt["scalers"]}


def mc_dropout_predict(
    model, x, n_passes: int, batch_size: int = 16
) -> tuple[np.ndarray, np.ndarray]:
    """N stochastic passes (dropout active) -> (mean, std) in normalised space."""
    import torch

    model.train()  # keep dropout active (never called with gradients)
    torch.manual_seed(SEED)
    outs = []
    with torch.no_grad():
        for _ in range(n_passes):
            preds = []
            for i in range(0, x.shape[0], batch_size):
                preds.append(model(x[i : i + batch_size]))
            outs.append(torch.cat(preds))
    stack = torch.stack(outs).double()  # (n_passes, n, T, Z, 3)
    mean = stack.mean(dim=0).numpy()
    std = stack.std(dim=0, unbiased=True).numpy()
    return mean, std


def measure_mc_inference(model, x, n_passes: int, n_samples: int = 10) -> dict:
    """Wall time of a full MC-Dropout UQ prediction (n_passes, batch=1)."""
    import torch

    model.train()
    times = []
    with torch.no_grad():
        for i in range(min(n_samples, x.shape[0])):
            xi = x[i : i + 1]
            t0 = time.perf_counter()
            for _ in range(n_passes):
                model(xi)
            times.append(time.perf_counter() - t0)
    arr = np.array(times)
    return {
        "ms_per_sample": float(arr.mean() * 1e3),
        "std_ms": float(arr.std() * 1e3),
        "n_passes": int(n_passes),
        "n_timed_samples": int(len(times)),
        "batch_size": 1,
        "device": "cpu",
        "note": "tempo de UMA predicao UQ completa (n_passes forwards)",
    }


# ── GP posterior ─────────────────────────────────────────────────────────


def gp_transform_x(params: np.ndarray, bundle: dict, data: dict) -> np.ndarray:
    """Physical params (generator order) -> scaled GP features (serving order)."""
    gen_names = data["param_names"]
    col = [gen_names.index(n) for n in bundle["feature_names"]]
    x = params[:, col].astype(np.float64).copy()
    for name in bundle["feature_log10"]:
        j = bundle["feature_names"].index(name)
        x[:, j] = np.log10(x[:, j])
    return bundle["scaler_X"].transform(x)


def gp_fields_predict(
    bundle: dict, xs: np.ndarray
) -> tuple[dict, dict, dict]:
    """GP field mean, std (physical units) and the raw coef std shape."""
    means, sigmas, info = {}, {}, {}
    n_t_z = int(np.prod(bundle["field_shape"]))
    for v in FIELD_NAMES:
        est = bundle["models"][v]
        coef_scaled, coef_std_scaled = est.predict(xs, return_std=True)
        scale = bundle["coef_scale"][v]
        pca = bundle["pca"][v]
        mean_flat = pca.inverse_transform(coef_scaled * scale)
        comp = pca.components_  # (n_pca, T*Z)
        if coef_std_scaled.ndim == 1:  # shared std across outputs
            coef_var = (coef_std_scaled * scale) ** 2  # (n,)
            var_flat = np.outer(coef_var, (comp**2).sum(axis=0))
        else:
            coef_var = (coef_std_scaled * scale) ** 2  # (n, n_pca)
            var_flat = coef_var @ comp**2
        shape = (len(xs), *bundle["field_shape"])
        means[v] = mean_flat.reshape(shape)
        sigmas[v] = np.sqrt(var_flat).reshape(shape)
        info[v] = {
            "coef_std_shape": list(np.shape(coef_std_scaled)),
            "n_flat": n_t_z,
        }
    return means, sigmas, info


def gp_scalars_predict(bundle: dict, xs: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Per-target GP mean/std in log10-target space, shape (n, 3)."""
    mean_cols, std_cols = [], []
    for t in bundle["target_names"]:
        m, s = bundle["models"][t].predict(xs, return_std=True)
        mean_cols.append(m)
        std_cols.append(s)
    return np.column_stack(mean_cols), np.column_stack(std_cols)


def measure_gp_inference(bundle_fl: dict, bundle_sc: dict, x_one: np.ndarray,
                         n_repeat: int = 30) -> dict:
    """Wall time of a single-sample GP UQ prediction (mean + std)."""
    t0 = time.perf_counter()
    for _ in range(n_repeat):
        gp_fields_predict(bundle_fl, x_one)
    fields_ms = (time.perf_counter() - t0) / n_repeat * 1e3
    t0 = time.perf_counter()
    for _ in range(n_repeat):
        gp_scalars_predict(bundle_sc, x_one)
    scalars_ms = (time.perf_counter() - t0) / n_repeat * 1e3
    return {
        "fields_ms_per_sample": float(fields_ms),
        "scalars_ms_per_sample": float(scalars_ms),
        "n_repeat": int(n_repeat),
        "batch_size": 1,
        "note": "predicao com return_std (media + desvio posterior)",
    }


# ── Plots (padrao TCC: 300 dpi, serif, sem grid, sem spines sup/dir) ─────


def _style() -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update(
        {
            "figure.dpi": 100,
            "savefig.dpi": 300,
            "savefig.bbox": "tight",
            "axes.spines.top": False,
            "axes.spines.right": False,
            "axes.grid": False,
            "font.size": 10,
            "font.family": "serif",
        }
    )


def plot_sigma_vs_distance(
    sig_test: dict, sig_extra: dict, d_test: dict, d_extra: dict,
    spearman: dict, out: Path,
) -> None:
    """2x3: linhas = FNO-MC / GP; colunas = variaveis; sigma vs d_border."""
    import matplotlib.pyplot as plt

    rows = [("fno_mc", "FNO MC Dropout"), ("gp_fields", "GP (posterior)")]
    fig, axes = plt.subplots(2, 3, figsize=(12.5, 7.2))
    for r, (mkey, mlabel) in enumerate(rows):
        for c, v in enumerate(FIELD_NAMES):
            ax = axes[r, c]
            ax.scatter(
                d_test["d_border"], sig_test[mkey][v], s=14, alpha=0.65,
                color="#1f77b4", label="Teste (dentro)", zorder=2,
            )
            ax.scatter(
                d_extra["d_border"], sig_extra[mkey][v], s=16, alpha=0.75,
                color="#d62728", marker="^", label="Extrapolação (fora)", zorder=3,
            )
            ax.axvline(0.0, color="black", lw=0.8, ls=":")
            ax.set_yscale("log")
            sp = spearman[mkey][v]
            ax.set_title(
                f"{mlabel} — {FIELD_TITLES_PT[v]}\n"
                rf"$\rho_S$(centro, teste) = {sp['test_dist_center']['rho']:.2f}"
                rf" | $\rho_S$($-d_{{borda}}$, todos) = "
                rf"{sp['all_neg_border']['rho']:.2f}",
                fontsize=9,
            )
            if r == 1:
                ax.set_xlabel("Distância à borda mais próxima (norm.)\n"
                              "(> 0 dentro, < 0 fora do domínio de treino)")
            if c == 0:
                ax.set_ylabel("Desvio-padrão preditivo médio\n(unid. físicas)")
            if r == 0 and c == 0:
                ax.legend(frameon=False, fontsize=8)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_sigma_vs_distance_scalars(
    sig_test: np.ndarray, sig_extra: np.ndarray, d_test: dict, d_extra: dict,
    spearman: dict, out: Path,
) -> None:
    """1x3 GP escalares: sigma (log10) vs distancia a borda."""
    import matplotlib.pyplot as plt

    fig, axes = plt.subplots(1, 3, figsize=(12.5, 3.8))
    for c, t in enumerate(SCALAR_TARGETS):
        ax = axes[c]
        ax.scatter(d_test["d_border"], sig_test[:, c], s=14, alpha=0.65,
                   color="#1f77b4", label="Teste (dentro)", zorder=2)
        ax.scatter(d_extra["d_border"], sig_extra[:, c], s=16, alpha=0.75,
                   color="#d62728", marker="^", label="Extrapolação (fora)",
                   zorder=3)
        ax.axvline(0.0, color="black", lw=0.8, ls=":")
        ax.set_yscale("log")
        sp = spearman[t]
        ax.set_title(
            f"GP — {SCALAR_LABELS_PT[t]}\n"
            rf"$\rho_S$(centro, teste) = {sp['test_dist_center']['rho']:.2f}"
            rf" | $\rho_S$($-d_{{borda}}$, todos) = {sp['all_neg_border']['rho']:.2f}",
            fontsize=9,
        )
        ax.set_xlabel("Distância à borda mais próxima (norm.)")
        if c == 0:
            ax.set_ylabel(r"$\sigma$ posterior ($\log_{10}$ do alvo)")
            ax.legend(frameon=False, fontsize=8)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_profiles_with_bands(
    mean_test: np.ndarray, sig_test: np.ndarray, true_test: np.ndarray,
    mean_extra: np.ndarray, sig_extra: np.ndarray, truth_extra: dict,
    data: dict, extra: dict, model_label: str, out: Path,
) -> None:
    """3 variaveis x 3 colunas (2 amostras de teste + 1 extrapolacao).

    Perfis em z para dois instantes adimensionais, banda = media +- 2 sigma.
    """
    import matplotlib.pyplot as plt

    rng = np.random.default_rng(SEED)
    test_cols = rng.choice(mean_test.shape[0], size=2, replace=False)
    extra_col = int(np.argmin(extra["d_border"]))  # deepest extrapolation
    t_fracs = [0.1, 0.5]
    t_ids = [int(np.argmin(np.abs(data["t_norm"] - f))) for f in t_fracs]
    colors = ["#1f77b4", "#d62728"]
    z = data["z"]

    fig, axes = plt.subplots(3, 3, figsize=(12.5, 10.5))
    for row, v in enumerate(FIELD_NAMES):
        for col in range(3):
            ax = axes[row, col]
            if col < 2:
                ex = test_cols[col]
                mean_s, sig_s = mean_test[ex, :, :, row], sig_test[ex, :, :, row]
                true_s = true_test[ex, :, :, row]
                head = f"Teste #{int(data['splits']['test'][ex])}"
                truth_lab = "FEM"
            else:
                ex = extra_col
                mean_s, sig_s = mean_extra[ex, :, :, row], sig_extra[ex, :, :, row]
                true_s = truth_extra.get(v)
                true_s = None if true_s is None else true_s[ex]
                head = f"Extrapolação ($d_{{borda}}$ = {extra['d_border'][ex]:.2f})"
                truth_lab = "Analítico (Terzaghi)"
            for ti, color in zip(t_ids, colors):
                tv = TV_FINAL * data["t_norm"][ti]
                ax.fill_betweenx(
                    z, mean_s[ti] - 2 * sig_s[ti], mean_s[ti] + 2 * sig_s[ti],
                    color=color, alpha=0.22, lw=0,
                )
                ax.plot(mean_s[ti], z, color=color, lw=1.3,
                        label=f"{model_label}, $T_v$ = {tv:.1f}")
                if true_s is not None:
                    ax.plot(true_s[ti], z, color=color, lw=0, marker="o",
                            ms=3.2, mfc="none",
                            label=f"{truth_lab}, $T_v$ = {tv:.1f}")
            if row == 2 and col == 2 and true_s is None:
                ax.text(0.03, 0.05, "sem referência analítica\n(von Mises)",
                        transform=ax.transAxes, fontsize=8, color="gray")
            ax.ticklabel_format(style="sci", axis="x", scilimits=(-3, 4))
            ax.set_xlabel(FIELD_LABELS_PT[v])
            if col == 0:
                ax.set_ylabel("Profundidade z [m]")
            if row == 0:
                ax.set_title(head, fontsize=10)
            if row == 0 and col == 0:
                ax.legend(frameon=False, fontsize=7)
    fig.suptitle(
        f"Perfis com bandas de incerteza (média ± 2σ) — {model_label}",
        fontsize=12, y=1.005,
    )
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_calibration(cal: dict, out: Path) -> None:
    """Cobertura empirica vs nominal: FNO campos, GP campos, GP escalares."""
    import matplotlib.pyplot as plt

    panels = [
        ("fno_fields", "FNO MC Dropout — campos", FIELD_NAMES, FIELD_TITLES_PT),
        ("gp_fields", "GP — campos", FIELD_NAMES, FIELD_TITLES_PT),
        ("gp_scalars", "GP — escalares ($\\log_{10}$)", SCALAR_TARGETS,
         SCALAR_LABELS_PT),
    ]
    panels = [p for p in panels if p[0] in cal]
    colors = ["#1f77b4", "#d62728", "#2ca02c"]
    fig, axes = plt.subplots(1, len(panels), figsize=(4.2 * len(panels), 4.0))
    axes = np.atleast_1d(axes)
    for ax, (key, title, names, labels) in zip(axes, panels):
        ax.plot([0, 1], [0, 1], color="black", lw=0.9, ls="--",
                label="Calibração perfeita")
        for name, color in zip(names, colors):
            curve = cal[key][name]
            xs = [float(k) for k in curve]
            ys = [curve[k] for k in curve]
            ax.plot(xs, ys, marker="o", ms=3.5, lw=1.2, color=color,
                    label=labels[name].replace(" [Pa]", "").replace(" [m]", ""))
        ax.axvline(0.9545, color="gray", lw=0.7, ls=":")
        ax.text(0.9545, 0.02, r"$\pm 2\sigma$", fontsize=8, color="gray",
                ha="right", rotation=90)
        ax.set_xlim(0.45, 1.0)
        ax.set_ylim(0.0, 1.02)
        ax.set_title(title, fontsize=10)
        ax.set_xlabel("Cobertura nominal")
        if key == panels[0][0]:
            ax.set_ylabel("Cobertura empírica (teste)")
        ax.legend(frameon=False, fontsize=7.5, loc="upper left")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_inside_outside(sig_test: dict, sig_extra: dict, out: Path) -> None:
    """Boxplots do sigma medio por amostra: dentro (teste) vs fora (extra)."""
    import matplotlib.pyplot as plt

    models = [("fno_mc", "FNO MC Dropout"), ("gp_fields", "GP (posterior)")]
    fig, axes = plt.subplots(1, 2, figsize=(11.0, 4.2))
    for ax, (mkey, mlabel) in zip(axes, models):
        data_box, positions, labels = [], [], []
        for i, v in enumerate(FIELD_NAMES):
            data_box += [sig_test[mkey][v], sig_extra[mkey][v]]
            positions += [3 * i + 1, 3 * i + 2]
            labels.append(FIELD_TITLES_PT[v])
        bp = ax.boxplot(
            data_box, positions=positions, widths=0.75, patch_artist=True,
            medianprops={"color": "black", "lw": 1.1},
            flierprops={"marker": ".", "ms": 3, "alpha": 0.5},
        )
        for j, box in enumerate(bp["boxes"]):
            box.set_facecolor("#1f77b4" if j % 2 == 0 else "#d62728")
            box.set_alpha(0.65)
        ax.set_yscale("log")
        ax.set_xticks([3 * i + 1.5 for i in range(len(FIELD_NAMES))])
        ax.set_xticklabels(labels, fontsize=9)
        ax.set_title(mlabel, fontsize=10)
        if mkey == "fno_mc":
            ax.set_ylabel("Desvio-padrão preditivo médio\n(unid. físicas)")
        handles = [
            plt.Rectangle((0, 0), 1, 1, fc="#1f77b4", alpha=0.65),
            plt.Rectangle((0, 0), 1, 1, fc="#d62728", alpha=0.65),
        ]
        ax.legend(handles, ["Dentro (teste)", "Fora (extrapolação ±20%)"],
                  frameon=False, fontsize=8)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


# ── MLflow ───────────────────────────────────────────────────────────────


def setup_mlflow(experiment: str = "uq_fem") -> tuple:
    try:
        import mlflow

        uri = os.environ.get("MLFLOW_TRACKING_URI", "")
        if uri:
            mlflow.set_tracking_uri(uri)
            mlflow.set_experiment(experiment)
            return mlflow, True, ""
        raise RuntimeError("MLFLOW_TRACKING_URI not set")
    except Exception as exc:  # noqa: BLE001
        problem = f"MLflow server unavailable ({exc}); using file: fallback"
        print(f"[mlflow] {problem}")
        try:
            import mlflow

            os.environ.setdefault("MLFLOW_ALLOW_FILE_STORE", "true")
            mlflow.set_tracking_uri(
                f"file:{REPO_ROOT / 'data' / 'models' / 'fem' / 'mlruns_local'}"
            )
            mlflow.set_experiment(experiment)
            return mlflow, False, problem
        except Exception as exc2:  # noqa: BLE001
            return None, False, f"{problem}; file fallback failed ({exc2})"


def mlflow_safe(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except Exception as exc:  # noqa: BLE001
        print(f"[mlflow] call failed: {exc}")
        return None


# ── Analysis blocks ──────────────────────────────────────────────────────


def sigma_per_sample(sig_fields: np.ndarray | dict) -> dict:
    """Mean predictive std over the (t, z) grid, per sample and variable."""
    out = {}
    for c, v in enumerate(FIELD_NAMES):
        arr = sig_fields[v] if isinstance(sig_fields, dict) else sig_fields[..., c]
        out[v] = arr.mean(axis=(1, 2))
    return out


def hypothesis_block(
    sig_test: dict, sig_extra: dict, d_test: dict, d_extra: dict
) -> dict:
    """Spearman correlations + inside/outside comparison per variable."""
    out = {}
    d_border_all = np.concatenate([d_test["d_border"], d_extra["d_border"]])
    for v in FIELD_NAMES:
        s_in, s_out = sig_test[v], sig_extra[v]
        s_all = np.concatenate([s_in, s_out])
        mw = stats.mannwhitneyu(s_out, s_in, alternative="greater")
        out[v] = {
            "test_dist_center": spearman_dict(d_test["d_center"], s_in),
            "test_neg_border": spearman_dict(-d_test["d_border"], s_in),
            "all_neg_border": spearman_dict(-d_border_all, s_all),
            "sigma_mean_inside": float(np.mean(s_in)),
            "sigma_mean_outside": float(np.mean(s_out)),
            "sigma_ratio_out_in": float(np.mean(s_out) / np.mean(s_in)),
            "mannwhitney_out_gt_in_p": float(mw.pvalue),
        }
    return out


def scalars_hypothesis_block(
    sig_test: np.ndarray, sig_extra: np.ndarray, d_test: dict, d_extra: dict
) -> dict:
    out = {}
    d_border_all = np.concatenate([d_test["d_border"], d_extra["d_border"]])
    for c, t in enumerate(SCALAR_TARGETS):
        s_in, s_out = sig_test[:, c], sig_extra[:, c]
        s_all = np.concatenate([s_in, s_out])
        mw = stats.mannwhitneyu(s_out, s_in, alternative="greater")
        out[t] = {
            "test_dist_center": spearman_dict(d_test["d_center"], s_in),
            "test_neg_border": spearman_dict(-d_test["d_border"], s_in),
            "all_neg_border": spearman_dict(-d_border_all, s_all),
            "sigma_mean_inside": float(np.mean(s_in)),
            "sigma_mean_outside": float(np.mean(s_out)),
            "sigma_ratio_out_in": float(np.mean(s_out) / np.mean(s_in)),
            "mannwhitney_out_gt_in_p": float(mw.pvalue),
        }
    return out


# ── Main ─────────────────────────────────────────────────────────────────


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--h5", type=Path,
                        default=REPO_ROOT / "data/training/fem/training_data.h5")
    parser.add_argument("--models-dir", type=Path,
                        default=REPO_ROOT / "data/models/fem")
    parser.add_argument("--out-dir", type=Path,
                        default=REPO_ROOT / "resultados/ml/uq")
    parser.add_argument("--n-mc", type=int, default=N_MC_DEFAULT,
                        help="stochastic MC-Dropout forward passes")
    parser.add_argument("--n-extra-candidates", type=int, default=120,
                        help="LHS candidates in the extended box")
    parser.add_argument("--skip-fno", action="store_true",
                        help="run the GP-only analysis (no FNO checkpoint yet)")
    args = parser.parse_args()

    set_seed(SEED)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    print(f"[data] loading {args.h5}")
    data = load_dataset(args.h5)
    test_idx = data["splits"]["test"]
    params_test = data["params"][test_idx]
    fields_test = data["fields"][test_idx]  # physical units
    scalars_test = data["scalars"][test_idx]
    u_test = to_unit_cube(params_test, data["param_names"],
                          data["param_bounds"], data["log_params"])
    d_test = border_distances(u_test)
    print(f"[data] test split n={len(test_idx)}; "
          f"d_border in [{d_test['d_border'].min():.3f}, "
          f"{d_test['d_border'].max():.3f}]")

    print(f"[extra] building extrapolation set (+-20%, {args.n_extra_candidates} "
          "LHS candidates)")
    extra = build_extrapolation_set(data, args.n_extra_candidates)
    d_extra = {"d_center": extra["d_center"], "d_border": extra["d_border"]}
    print(f"[extra] kept n={extra['n']} points outside the training box; "
          f"d_border in [{extra['d_border'].min():.3f}, "
          f"{extra['d_border'].max():.3f}]")

    print("[extra] validating the analytical reference against FEM (test split)")
    analytic_check = analytic_vs_fem_check(data)
    print(f"[extra] Terzaghi vs FEM rel L2: pressure mean="
          f"{analytic_check['pressure_rel_l2_mean']:.4f}, displacement mean="
          f"{analytic_check['displacement_rel_l2_mean']:.4f}")

    mlflow_mod, tracking_ok, mlflow_problem = setup_mlflow()

    summary: dict = {
        "task": "D2 -- quantificacao de incerteza (MC Dropout FNO + GP posterior)",
        "generated_at": datetime.now(UTC).isoformat(),
        "seed": SEED,
        "dataset": {
            "h5": str(args.h5),
            "n_test": int(len(test_idx)),
            "split_source": "HDF5 attrs / metadata.json 70/15/15 (seed 42)",
        },
        "acceptance_criteria": {
            "source": "docs/data-science/validation-benchmarks.md nao define "
                      "criterios de UQ; adotado e documentado: hipotese da "
                      "borda confirmada se Spearman(sigma, -d_borda) > 0 com "
                      "p < 0.05 (teste+extrapolacao); calibracao reportada "
                      "descritivamente; media MC deve manter R2 >= 0.90 e "
                      "L2 relativo <= 10% por variavel no teste.",
            "r2_min": 0.90,
            "rel_l2_max": 0.10,
            "spearman_p_max": 0.05,
        },
        "fem_baseline": {
            "s_per_sample_measured": data["fem_baseline_s"],
            "source": "media de sample_wall_time_s no training_data.h5 -- "
                      "FEM [4,4,32], 50 passos, 1 processo",
            "task_reference_s": 11.98,
            "note": "o enunciado cita 11,98 s/amostra (progress.json de uma "
                    "execucao anterior); o valor medido no H5 atual e "
                    f"{data['fem_baseline_s']:.3f} s -- os speedups usam o "
                    "valor medido (conservador)",
        },
        "distance_definitions": {
            "space": "cubo unitario da amostragem LHS (min-max; log10 em k e E)",
            "d_center": "distancia euclidiana ao centro (0.5,...,0.5)",
            "d_border": "min_j min(u_j, 1-u_j): >0 dentro, <0 fora "
                        "(modulo = maior excedente por coordenada)",
        },
        "extrapolation_set": {
            k: extra[k]
            for k in ("n", "n_candidates", "extended_bounds_sampling_space",
                      "extended_bounds_physical", "clamps")
        },
        "analytic_reference_check": analytic_check,
        "mlflow": {
            "experiment": "uq_fem",
            "server_tracking_ok": tracking_ok,
            "problem": mlflow_problem or None,
        },
    }
    summary["extrapolation_set"]["method"] = (
        "LHS (scipy qmc, seed 42) na caixa estendida em espaco de amostragem; "
        "mantidos apenas pontos fora do cubo de treino; verdade analitica "
        "Terzaghi (mesma convencao de cv, p_init e tempo adimensional do "
        "gerador FEM); von Mises sem referencia analitica"
    )

    models_sigma_test: dict = {}
    models_sigma_extra: dict = {}

    # ── GP posterior ─────────────────────────────────────────────────
    print("\n[gp] loading bundles and predicting with return_std")
    bundle_fl = joblib.load(args.models_dir / "gp_fields.joblib")
    bundle_sc = joblib.load(args.models_dir / "gp_scalars.joblib")
    xs_test = gp_transform_x(params_test, bundle_fl, data)
    xs_extra = gp_transform_x(extra["params"], bundle_fl, data)

    gp_mean_test, gp_sig_test, gp_info = gp_fields_predict(bundle_fl, xs_test)
    gp_mean_extra, gp_sig_extra, _ = gp_fields_predict(bundle_fl, xs_extra)
    gp_sc_mean_test, gp_sc_sig_test = gp_scalars_predict(bundle_sc, xs_test)
    gp_sc_mean_extra, gp_sc_sig_extra = gp_scalars_predict(bundle_sc, xs_extra)
    gp_timing = measure_gp_inference(bundle_fl, bundle_sc, xs_test[:1])

    gp_test_metrics = {}
    for c, v in enumerate(FIELD_NAMES):
        gp_test_metrics[v] = metrics_block(gp_mean_test[v], fields_test[..., c])
    gp_scalar_metrics = {}
    pred_sc_orig = 10.0**gp_sc_mean_test
    for c, t in enumerate(SCALAR_TARGETS):
        gp_scalar_metrics[t] = metrics_block(
            pred_sc_orig[:, c][:, None], scalars_test[:, c][:, None]
        )

    models_sigma_test["gp_fields"] = sigma_per_sample(gp_sig_test)
    models_sigma_extra["gp_fields"] = sigma_per_sample(gp_sig_extra)

    # GP extrapolation error (analytic reference; pressure/displacement only)
    gp_extra_err = {
        "pressure": metrics_block(gp_mean_extra["pressure"],
                                  extra["truth_pressure"]),
        "displacement": metrics_block(gp_mean_extra["displacement"],
                                      extra["truth_displacement"]),
    }

    # GP calibration (fields elementwise; scalars in log10 space)
    gp_cal_fields = {}
    for c, v in enumerate(FIELD_NAMES):
        err = np.abs(gp_mean_test[v] - fields_test[..., c])
        gp_cal_fields[v] = coverage_curve(err, gp_sig_test[v])
    gp_cal_scalars = {}
    log_true = np.log10(scalars_test)
    for c, t in enumerate(SCALAR_TARGETS):
        err = np.abs(gp_sc_mean_test[:, c] - log_true[:, c])
        gp_cal_scalars[t] = coverage_curve(err, gp_sc_sig_test[:, c])

    summary["gp"] = {
        "bundles": {
            "fields": str(args.models_dir / "gp_fields.joblib"),
            "scalars": str(args.models_dir / "gp_scalars.joblib"),
        },
        "uq_method": "variancia posterior exata do GP (predict(return_std=True)); "
                     "campos: std por coeficiente PCA propagado pela base "
                     "ortonormal (coeficientes independentes a posteriori)",
        "coef_std_shape": gp_info,
        "test_metrics_fields_mean_prediction": gp_test_metrics,
        "test_metrics_scalars_mean_prediction": gp_scalar_metrics,
        "inference": {
            **gp_timing,
            "fem_baseline_s_per_sample": data["fem_baseline_s"],
            "speedup_vs_fem_fields": data["fem_baseline_s"]
            / (gp_timing["fields_ms_per_sample"] / 1e3),
        },
        "extrapolation_error_analytic_ref": gp_extra_err,
    }

    # ── FNO MC Dropout ───────────────────────────────────────────────
    fno_block = None
    fno_sigma_avail = False
    ckpt_path = args.models_dir / "fno_fem_mc_dropout.pt"
    if args.skip_fno:
        print("\n[fno] --skip-fno: skipping the MC Dropout analysis")
        summary["fno_mc_dropout"] = {
            "skipped": True,
            "reason": "--skip-fno (checkpoint indisponivel no momento da "
                      "execucao parcial)",
        }
    else:
        import torch

        torch.set_num_threads(int(os.environ.get("OMP_NUM_THREADS", "2")))
        print(f"\n[fno] loading {ckpt_path}")
        fno = load_fno_mc(ckpt_path)
        scalers = fno["scalers"]
        fmean = np.array(scalers["field_mean"], dtype=np.float64)
        fstd = np.array(scalers["field_std"], dtype=np.float64)

        x_test = build_fno_inputs(params_test, data, scalers)
        x_extra = build_fno_inputs(extra["params"], data, scalers)

        print(f"[fno] {args.n_mc} stochastic passes on the test split "
              f"(n={len(test_idx)})")
        mc_mean_n, mc_std_n = mc_dropout_predict(fno["model"], x_test, args.n_mc)
        print(f"[fno] {args.n_mc} stochastic passes on the extrapolation set "
              f"(n={extra['n']})")
        mc_mean_extra_n, mc_std_extra_n = mc_dropout_predict(
            fno["model"], x_extra, args.n_mc
        )
        mc_mean = mc_mean_n * fstd + fmean  # physical units
        mc_sig = mc_std_n * fstd
        mc_mean_extra = mc_mean_extra_n * fstd + fmean
        mc_sig_extra = mc_std_extra_n * fstd

        fno_metrics = {}
        for c, v in enumerate(FIELD_NAMES):
            fno_metrics[v] = metrics_block(mc_mean[..., c], fields_test[..., c])
            fno_metrics[v]["passes_acceptance"] = bool(
                fno_metrics[v]["r2"] >= 0.90 and fno_metrics[v]["rel_l2"] <= 0.10
            )

        timing = measure_mc_inference(fno["model"], x_test, args.n_mc)
        speedup = data["fem_baseline_s"] / (timing["ms_per_sample"] / 1e3)

        fno_extra_err = {
            "pressure": metrics_block(mc_mean_extra[..., 0],
                                      extra["truth_pressure"]),
            "displacement": metrics_block(mc_mean_extra[..., 1],
                                          extra["truth_displacement"]),
        }

        fno_cal = {}
        for c, v in enumerate(FIELD_NAMES):
            err = np.abs(mc_mean[..., c] - fields_test[..., c])
            fno_cal[v] = coverage_curve(err, mc_sig[..., c])

        models_sigma_test["fno_mc"] = sigma_per_sample(mc_sig)
        models_sigma_extra["fno_mc"] = sigma_per_sample(mc_sig_extra)
        fno_sigma_avail = True

        fno_block = {
            "checkpoint": str(ckpt_path),
            "arch": fno["ckpt"]["arch"],
            "config": fno["ckpt"]["config"],
            "best_epoch": fno["ckpt"].get("best_epoch"),
            "best_val_loss": fno["ckpt"].get("best_val_loss"),
            "n_mc_passes": int(args.n_mc),
            "uq_method": "MC Dropout (Gal & Ghahramani, 2016): dropout ativo "
                         "em model.train(), n passes estocasticos -> media e "
                         "desvio por predicao; desvios desnormalizados com os "
                         "scalers z-score do treino",
            "test_metrics_mean_prediction": fno_metrics,
            "inference": {
                **timing,
                "fem_baseline_s_per_sample": data["fem_baseline_s"],
                "speedup_vs_fem": speedup,
            },
            "extrapolation_error_analytic_ref": fno_extra_err,
        }
        summary["fno_mc_dropout"] = fno_block

    # ── Hypothesis: uncertainty vs border ────────────────────────────
    print("\n[hypothesis] Spearman correlations (sigma vs distancias)")
    hyp: dict = {}
    if fno_sigma_avail:
        hyp["fno_mc"] = hypothesis_block(
            models_sigma_test["fno_mc"], models_sigma_extra["fno_mc"],
            d_test, d_extra,
        )
    hyp["gp_fields"] = hypothesis_block(
        models_sigma_test["gp_fields"], models_sigma_extra["gp_fields"],
        d_test, d_extra,
    )
    hyp["gp_scalars"] = scalars_hypothesis_block(
        gp_sc_sig_test, gp_sc_sig_extra, d_test, d_extra
    )
    verdicts = {}
    for mkey, block in hyp.items():
        ok = all(
            v["all_neg_border"]["rho"] > 0 and v["all_neg_border"]["p_value"] < 0.05
            for v in block.values()
        )
        verdicts[mkey] = bool(ok)
    summary["hypothesis_border"] = {
        "statement": "a incerteza deve crescer perto das bordas do espaco "
                     "parametrico",
        "per_model": hyp,
        "confirmed_all_variables": verdicts,
    }
    for mkey, block in hyp.items():
        for v, s in block.items():
            print(f"  {mkey:<10} {v:<13} rho(centro,teste)="
                  f"{s['test_dist_center']['rho']:+.3f} "
                  f"(p={s['test_dist_center']['p_value']:.2e})  "
                  f"rho(-d_borda,todos)={s['all_neg_border']['rho']:+.3f} "
                  f"(p={s['all_neg_border']['p_value']:.2e})  "
                  f"sigma out/in={s['sigma_ratio_out_in']:.2f}")

    # ── Calibration ──────────────────────────────────────────────────
    cal = {"gp_fields": gp_cal_fields, "gp_scalars": gp_cal_scalars}
    if fno_sigma_avail:
        cal["fno_fields"] = fno_cal
    summary["calibration"] = {
        "nominal_levels": NOMINAL_LEVELS,
        "note": "cobertura empirica elementwise |erro| <= z(nivel)*sigma no "
                "teste; z(0.95)=1.96, +-2sigma -> nominal 0.9545; escalares "
                "GP avaliados em espaco log10 (onde o posterior e gaussiano)",
        **cal,
    }
    for key, block in cal.items():
        for v, curve in block.items():
            print(f"  [cal] {key:<11} {v:<13} 95%={curve['0.9500']:.3f}  "
                  f"+-2sigma(95.45%)={curve['0.9545']:.3f}")

    # ── Figures ──────────────────────────────────────────────────────
    print("\n[plots] rendering figures")
    _style()
    figures = []
    if fno_sigma_avail:
        f1 = args.out_dir / "uq_incerteza_vs_distancia_campos.png"
        plot_sigma_vs_distance(models_sigma_test, models_sigma_extra,
                               d_test, d_extra,
                               {"fno_mc": hyp["fno_mc"],
                                "gp_fields": hyp["gp_fields"]}, f1)
        figures.append(f1)
    f2 = args.out_dir / "uq_incerteza_vs_distancia_gp_escalares.png"
    plot_sigma_vs_distance_scalars(gp_sc_sig_test, gp_sc_sig_extra,
                                   d_test, d_extra, hyp["gp_scalars"], f2)
    figures.append(f2)
    if fno_sigma_avail:
        f3 = args.out_dir / "uq_perfis_bandas_fno.png"
        plot_profiles_with_bands(
            mc_mean, mc_sig, fields_test, mc_mean_extra, mc_sig_extra,
            {"pressure": extra["truth_pressure"],
             "displacement": extra["truth_displacement"]},
            data, extra, "FNO MC Dropout", f3,
        )
        figures.append(f3)
    gp_mean_test_arr = np.stack([gp_mean_test[v] for v in FIELD_NAMES], axis=-1)
    gp_sig_test_arr = np.stack([gp_sig_test[v] for v in FIELD_NAMES], axis=-1)
    gp_mean_extra_arr = np.stack([gp_mean_extra[v] for v in FIELD_NAMES], axis=-1)
    gp_sig_extra_arr = np.stack([gp_sig_extra[v] for v in FIELD_NAMES], axis=-1)
    f4 = args.out_dir / "uq_perfis_bandas_gp.png"
    plot_profiles_with_bands(
        gp_mean_test_arr, gp_sig_test_arr, fields_test,
        gp_mean_extra_arr, gp_sig_extra_arr,
        {"pressure": extra["truth_pressure"],
         "displacement": extra["truth_displacement"]},
        data, extra, "GP", f4,
    )
    figures.append(f4)
    f5 = args.out_dir / "uq_calibracao.png"
    plot_calibration(cal, f5)
    figures.append(f5)
    if fno_sigma_avail:
        f6 = args.out_dir / "uq_sigma_dentro_fora.png"
        plot_inside_outside(models_sigma_test, models_sigma_extra, f6)
        figures.append(f6)
    summary["figures"] = [str(f) for f in figures]

    # per-sample sigma arrays (compact evidence for the TCC tables)
    summary["per_sample"] = {
        "test_indices": [int(i) for i in test_idx],
        "test_d_center": [round(float(x), 6) for x in d_test["d_center"]],
        "test_d_border": [round(float(x), 6) for x in d_test["d_border"]],
        "extra_d_border": [round(float(x), 6) for x in extra["d_border"]],
        "sigma_mean_per_sample": {
            mkey: {v: [float(f"{x:.6g}") for x in arr]
                   for v, arr in block.items()}
            for mkey, block in models_sigma_test.items()
        },
        "sigma_mean_per_sample_extra": {
            mkey: {v: [float(f"{x:.6g}") for x in arr]
                   for v, arr in block.items()}
            for mkey, block in models_sigma_extra.items()
        },
    }

    # ── MLflow logging ───────────────────────────────────────────────
    run_id = None
    if mlflow_mod is not None:
        with mlflow_mod.start_run(run_name="uq_analysis"):
            run_id = mlflow_mod.active_run().info.run_id
            mlflow_safe(mlflow_mod.log_params, {
                "seed": SEED,
                "n_mc_passes": args.n_mc if not args.skip_fno else 0,
                "n_test": len(test_idx),
                "n_extrapolation": extra["n"],
                "expand_fraction": 0.20,
                "skip_fno": args.skip_fno,
            })
            flat = {}
            for mkey, block in hyp.items():
                for v, s in block.items():
                    flat[f"spearman_all_negborder_{mkey}_{v}"] = (
                        s["all_neg_border"]["rho"])
                    flat[f"sigma_ratio_out_in_{mkey}_{v}"] = (
                        s["sigma_ratio_out_in"])
            for key, block in cal.items():
                for v, curve in block.items():
                    flat[f"cov95_{key}_{v}"] = curve["0.9500"]
                    flat[f"cov2sigma_{key}_{v}"] = curve["0.9545"]
            if fno_block is not None:
                for v, m in fno_block["test_metrics_mean_prediction"].items():
                    flat[f"fno_mc_test_r2_{v}"] = m["r2"]
                    flat[f"fno_mc_test_rel_l2_{v}"] = m["rel_l2"]
                flat["fno_mc_ms_per_sample"] = (
                    fno_block["inference"]["ms_per_sample"])
            flat["gp_fields_ms_per_sample"] = gp_timing["fields_ms_per_sample"]
            mlflow_safe(mlflow_mod.log_metrics, flat)
            summary_path = args.out_dir / "uq_summary.json"
            summary["mlflow"]["run_id"] = run_id
            summary_path.write_text(json.dumps(summary, indent=2))
            mlflow_safe(mlflow_mod.log_artifact, str(summary_path))
            for f in figures:
                mlflow_safe(mlflow_mod.log_artifact, str(f))
    else:
        summary_path = args.out_dir / "uq_summary.json"
        summary_path.write_text(json.dumps(summary, indent=2))

    summary_path = args.out_dir / "uq_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2))
    print(f"\n[done] summary: {summary_path}")
    print(f"[done] mlflow run_id: {run_id}")


if __name__ == "__main__":
    main()
