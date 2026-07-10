#!/usr/bin/env python3
"""Unified evaluation of the five FEM-trained surrogate models (task D1).

Loads the five final surrogates trained on the real FEniCSx FEM dataset
(``data/training/fem/training_data.h5``, 500 samples, split 70/15/15 from
``metadata.json['splits']``, seed 42) and produces the master comparison
table on the OFFICIAL 75-sample test split:

    gp    Gaussian Process       data/models/fem/gp_fields.joblib
    mlp   MLP neural network     data/models/fem/mlp_fields.joblib
    rf    Random Forest          data/models/fem/rf_fields.joblib
    pinn  PINN (DeepXDE)         data/models/fem/pinn_fem.pt
    fno   FNO2d                  data/models/fem/fno_fem.pt

Every metric reported here is RECOMPUTED by this script from actual model
predictions on the test split -- nothing is copied from the training
summaries (golden rule: no invented numbers).  All five models predict the
same product: the three space-time fields (pore pressure, vertical
displacement uz, real von Mises stress) on the 50 x 33 (t, z) grid, in
physical units, which makes the comparison uniform.

Metrics (per output variable AND aggregated)
--------------------------------------------
- R^2 (coefficient of determination over all flattened test points)
- relative L2 error, two definitions reported explicitly:
    * ``rel_l2``      global  : ||pred - true|| / ||true|| over the whole
                                test tensor of the variable (headline metric,
                                used for the acceptance criteria)
    * ``rel_l2_mean`` per-sample: mean over the 75 test samples of the
                                per-sample relative L2 (the FNO training
                                loss convention, reported for transparency)
- MAE, RMSE in physical units (Pa, m, Pa)
- inference time per sample (batch=1, full pipeline from raw parameters to
  physical fields, 10 warm-up + 50 timed runs; mean, std and median) and
  speedup vs the FEM baseline of 11.98 s/sample ("FEM [4,4,32], 50 passos,
  1 processo", measured during dataset generation, progress.json).  The
  mean of ``sample_wall_time_s`` stored in the HDF5 is also reported as a
  cross-check of the baseline.
- aggregate = unweighted mean of the per-variable metrics (MAE/RMSE
  aggregates mix physical units -- flagged in the JSON).

Acceptance criteria (documented)
--------------------------------
``docs/data-science/validation-benchmarks.md`` only defines tolerances for
the solver/surrogate vs ANALYTICAL benchmark protocol (FEM < 1-2%,
FNO < 5-10%, PINN < 3-5% depending on the benchmark); it does not define
test-split criteria for surrogates trained on this dataset.  Following the
Phase-2 protocol we therefore adopt and document:

    R^2 >= 0.90  AND  global relative L2 <= 10%
    on the test split, PER OUTPUT VARIABLE (pressure, displacement,
    von Mises).  The project requires >= 2 of the 5 models to pass.

Analytical (Terzaghi) validation of the surrogates
--------------------------------------------------
The FEM dataset solves the full 3-D Biot system on a laterally confined
1 x 1 x 1 m column, which under uniaxial-strain conditions is EXACTLY the
Terzaghi 1-D consolidation problem.  For every test sample the analytical
pore-pressure series (``terzaghi_analytical`` reused from
``backend/solver/benchmarks/run_terzaghi.py``, 200 terms, per-sample cv and
undrained initial pressure p_init) is evaluated on the same (t, z) grid and
compared DIRECTLY against each surrogate's pressure prediction (not only
against the FEM).  The FEM-vs-analytical error on the same subset isolates
how much of each surrogate's analytical error is inherited from the FEM
training data.  Traceability chain (documented in the JSON):
surrogates -> FEM solver -> {Terzaghi, Mandel, Cryer} benchmark validation
(resultados/terzaghi, resultados/mandel, resultados/cryer; L2 < 2%).
Mandel and Cryer have different geometries from the training data, so the
surrogates cannot be evaluated on them; they validate the GENERATING
solver, not the surrogates.

Outputs
-------
- resultados/ml/comparacao/comparacao_modelos.json   master table + analytical
  validation + acceptance verdicts
- resultados/ml/comparacao/comparacao_modelos.csv    flat table (model x variable)
- resultados/ml/comparacao/comparacao_tabela.png     rendered master table (TCC)
- resultados/ml/comparacao/figura_sintese.png        grouped R2/L2 bars +
  accuracy x inference-time scatter with the Pareto frontier
- resultados/ml/comparacao/validacao_terzaghi.png    surrogate/FEM vs analytical
- MLflow experiment ``fem_model_comparison`` (metrics per model + artifacts;
  file-store fallback if the server is unreachable)

Running (inside the poro3d-train container, repo mounted at /repo)
------------------------------------------------------------------
    docker run --rm --network poroelasticidade-3d_poroelastic-net \
        -e MLFLOW_TRACKING_URI=http://mlflow:5000 \
        -e MLFLOW_S3_ENDPOINT_URL=http://minio:9000 \
        -e AWS_ACCESS_KEY_ID=minioadmin -e AWS_SECRET_ACCESS_KEY=minioadmin \
        -e OMP_NUM_THREADS=2 -e MKL_NUM_THREADS=2 \
        -v /mnt/d/Projetos/Poroelasticidade-3D:/repo -w /repo \
        poro3d-train python backend/solver/evaluate_all_models.py
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = Path(__file__).resolve().parents[1]
for p in (str(BACKEND_DIR), str(BACKEND_DIR / "solver")):
    if p not in sys.path:
        sys.path.insert(0, p)

from solver.benchmarks.run_terzaghi import terzaghi_analytical  # noqa: E402

SEED = 42
H = 1.0                       # column height [m]
P0 = 1.0e6                    # applied load [Pa]
MU_F = 1.0e-3                 # fluid viscosity [Pa.s]
K_F = 2.2e9                   # fluid bulk modulus [Pa]
K_S = 36.0e9                  # solid grain bulk modulus [Pa]

# Task-mandated baseline: measured during dataset generation (progress.json).
FEM_BASELINE_S = 11.98
FEM_BASELINE_DESC = "FEM [4,4,32], 50 passos, 1 processo"

FIELD_VARS = ("pressure", "displacement", "von_mises")
FIELD_DATASETS = {"pressure": "pressure_fields",
                  "displacement": "displacement_fields",
                  "von_mises": "von_mises_fields"}
FIELD_LABELS_PT = {"pressure": "Pressão de poro",
                   "displacement": "Deslocamento $u_z$",
                   "von_mises": "Tensão de von Mises"}
FIELD_UNITS = {"pressure": "Pa", "displacement": "m", "von_mises": "Pa"}

MODEL_ORDER = ("gp", "mlp", "rf", "pinn", "fno")
MODEL_LABELS_PT = {"gp": "Processo Gaussiano",
                   "mlp": "Rede Neural MLP",
                   "rf": "Floresta Aleatória",
                   "pinn": "PINN (DeepXDE)",
                   "fno": "FNO 2D"}
MODEL_COLORS = {"gp": "#1f77b4", "mlp": "#ff7f0e", "rf": "#2ca02c",
                "pinn": "#d62728", "fno": "#9467bd"}

ACCEPTANCE = {
    "r2_min": 0.90,
    "rel_l2_max": 0.10,
    "scope": "per output variable (pressure, displacement, von Mises) on "
             "the official test split; rel L2 = global norm ratio",
    "min_models_required": 2,
    "source": "docs/data-science/validation-benchmarks.md only defines "
              "solver/surrogate-vs-analytical benchmark tolerances; Phase-2 "
              "default adopted and documented: R2 >= 0.90 and relative L2 "
              "<= 10% on test, per output variable.",
}

N_TIMING_WARMUP = 10
N_TIMING_RUNS = 50


# ---------------------------------------------------------------------------
# Dataset
# ---------------------------------------------------------------------------
def load_dataset(data_dir: Path) -> dict:
    import h5py

    with h5py.File(data_dir / "training_data.h5", "r") as f:
        params = f["parameters"][:]                          # (N, 5) float64
        param_names = [str(n) for n in np.asarray(f.attrs["param_names"])]
        param_bounds = json.loads(f.attrs["param_bounds"])
        log_scale = json.loads(f.attrs["log_scale_params"])
        tv_final = float(f.attrs["tv_final"])
        fields = {v: f[FIELD_DATASETS[v]][:].astype(np.float64)
                  for v in FIELD_VARS}                       # (N, 50, 33)
        z_coords = f["z_coords"][:]
        t_normalized = f["t_normalized"][:]
        sample_cv = f["sample_cv"][:]
        sample_times = f["sample_times"][:]
        wall = f["sample_wall_time_s"][:]
        scalars = {t: f[f"targets_{t}"][:]
                   for t in ("settlement", "max_pressure", "t90")}

    with open(data_dir / "metadata.json") as fh:
        meta = json.load(fh)
    splits = {k: np.asarray(v, dtype=int) for k, v in meta["splits"].items()}

    return {"params": params, "param_names": param_names,
            "param_bounds": param_bounds, "log_scale_params": log_scale,
            "tv_final": tv_final, "fields": fields, "z_coords": z_coords,
            "t_normalized": t_normalized, "sample_cv": sample_cv,
            "sample_times": sample_times, "splits": splits,
            "scalars": scalars,
            "fem_wall_mean_s": float(np.mean(wall[np.isfinite(wall)]))}


def physics_scales(params: np.ndarray) -> dict[str, np.ndarray]:
    """cv, p_init, s_inf for parameters (N, 5) = [k, E, nu, alpha, phi].

    Identical formulas to backend/solver/material.py, benchmarks/run_terzaghi
    (compute_cv / compute_initial_pressure) and data/training/train_pinn.py.
    """
    k, e_mod, nu, alpha, phi = (params[:, i] for i in range(5))
    lam = e_mod * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))
    mu = e_mod / (2.0 * (1.0 + nu))
    m_oed = lam + 2.0 * mu
    m_biot = 1.0 / (phi / K_F + (alpha - phi) / K_S)
    cv = (k / MU_F) / (1.0 / m_biot + alpha**2 / m_oed)
    p_init = alpha * m_biot * P0 / (m_oed + alpha**2 * m_biot)
    s_inf = P0 * H / m_oed
    return {"cv": cv, "p_init": p_init, "s_inf": s_inf}


def normalize_params_minmax(params: np.ndarray, names: list[str],
                            bounds: dict, log_params: list[str]) -> np.ndarray:
    """Min-max to [0, 1] in the LHS sampling space (log10 for k, E)."""
    out = np.empty_like(params, dtype=np.float64)
    for j, name in enumerate(names):
        lo, hi = bounds[name]
        col = params[:, j].astype(np.float64)
        if name in log_params:
            col, lo, hi = np.log10(col), np.log10(lo), np.log10(hi)
        out[:, j] = (col - lo) / (hi - lo)
    return out


# ---------------------------------------------------------------------------
# Model adapters -- each returns predictions (n, n_t, n_z, 3) in physical
# units plus a `predict_one(params_row)` closure used for timing.
# ---------------------------------------------------------------------------
def load_classical(models_dir: Path, name: str, data: dict):
    import joblib

    bundle = joblib.load(models_dir / f"{name}_fields.joblib")
    feat_order = bundle["feature_names"]
    log_feats = set(bundle["feature_log10"])
    scaler_x = bundle["scaler_X"]
    pca = bundle["pca"]
    coef_scale = bundle["coef_scale"]
    models = bundle["models"]
    col = [data["param_names"].index(n) for n in feat_order]

    def transform(params_rows: np.ndarray) -> np.ndarray:
        x = params_rows[:, col].astype(np.float64).copy()
        for j, fname in enumerate(feat_order):
            if fname in log_feats:
                x[:, j] = np.log10(x[:, j])
        return scaler_x.transform(x)

    n_t = data["t_normalized"].size
    n_z = data["z_coords"].size

    def predict(params_rows: np.ndarray) -> np.ndarray:
        xs = transform(params_rows)
        out = np.empty((len(params_rows), n_t, n_z, 3))
        for j, v in enumerate(FIELD_VARS):
            coef = models[v].predict(xs) * coef_scale[v]
            out[..., j] = pca[v].inverse_transform(coef).reshape(-1, n_t, n_z)
        return out

    return {"predict": predict, "bundle": bundle,
            "info": {"artifact": str(models_dir / f"{name}_fields.joblib"),
                     "hyperparameters": bundle.get("hyperparameters"),
                     "sklearn_version": bundle.get("sklearn_version")}}


def load_classical_scalars(models_dir: Path, name: str, data: dict):
    """Scalar-target predictions (settlement, max_pressure, t90) -- extra
    block for the classical models (PINN/FNO predict fields only)."""
    import joblib

    bundle = joblib.load(models_dir / f"{name}_scalars.joblib")
    feat_order = bundle["feature_names"]
    log_feats = set(bundle["feature_log10"])
    scaler_x = bundle["scaler_X"]
    targets = bundle["target_names"]
    col = [data["param_names"].index(n) for n in feat_order]

    def predict(params_rows: np.ndarray) -> np.ndarray:
        x = params_rows[:, col].astype(np.float64).copy()
        for j, fname in enumerate(feat_order):
            if fname in log_feats:
                x[:, j] = np.log10(x[:, j])
        xs = scaler_x.transform(x)
        if bundle["model_type"] == "gp":
            pred_log = np.column_stack(
                [bundle["models"][t].predict(xs) for t in targets])
        elif bundle["model_type"] == "mlp":
            pred_log = bundle["scaler_Y"].inverse_transform(
                bundle["models"]["mlp"].predict(xs))
        else:
            pred_log = bundle["models"]["rf"].predict(xs)
        return 10.0 ** pred_log

    return {"predict": predict, "target_names": targets}


def load_pinn(models_dir: Path, data: dict):
    os.environ.setdefault("DDE_BACKEND", "pytorch")
    import deepxde as dde
    import torch

    ckpt = torch.load(models_dir / "pinn_fem.pt", map_location="cpu",
                      weights_only=False)
    net = dde.nn.FNN(ckpt["layers"], ckpt["activation"], ckpt["initializer"])
    net.load_state_dict(ckpt["net_state_dict"])
    net.eval()

    scalers = ckpt["scalers"]
    const = scalers["constants"]
    for key, expected in (("P0", P0), ("H", H), ("MU_F", MU_F),
                          ("K_F", K_F), ("K_S", K_S)):
        if not np.isclose(const[key], expected):
            raise RuntimeError(f"PINN constant {key} mismatch: "
                               f"{const[key]} != {expected}")

    params_norm = normalize_params_minmax(
        data["params"], data["param_names"], data["param_bounds"],
        data["log_scale_params"])
    scales = physics_scales(data["params"])
    if not np.allclose(scales["cv"], data["sample_cv"], rtol=1e-8):
        raise RuntimeError("physics_scales cv does not match dataset "
                           "sample_cv -- convention drift")

    zeta = data["z_coords"] / H
    tv = data["tv_final"] * data["t_normalized"]
    zz, tt = np.meshgrid(zeta, tv)                     # (n_t, n_z)
    n_t, n_z = tv.size, zeta.size

    def grid_x(theta_norm: np.ndarray) -> np.ndarray:
        x = np.empty((zz.size, 7), dtype=np.float32)
        x[:, 0] = zz.ravel()
        x[:, 1:6] = theta_norm.astype(np.float32)
        x[:, 6] = tt.ravel()
        return x

    def predict_indices(indices: np.ndarray) -> np.ndarray:
        out = np.empty((len(indices), n_t, n_z, 3))
        factors = np.stack([scales["p_init"], scales["s_inf"],
                            np.full(len(data["params"]), P0)], axis=1)
        with torch.no_grad():
            for row, i in enumerate(indices):
                x = torch.from_numpy(grid_x(params_norm[i]))
                y = net(x).numpy().reshape(n_t, n_z, 3)
                out[row] = y * factors[i][None, None, :]
        return out

    def predict_one_factory(i: int):
        f_i = np.array([scales["p_init"][i], scales["s_inf"][i], P0])

        def one():
            with torch.no_grad():
                x = torch.from_numpy(grid_x(params_norm[i]))
                return net(x).numpy().reshape(n_t, n_z, 3) * f_i

        return one

    return {"predict_indices": predict_indices,
            "predict_one_factory": predict_one_factory,
            "info": {"artifact": str(models_dir / "pinn_fem.pt"),
                     "layers": ckpt["layers"],
                     "w_pde": ckpt.get("w_pde"),
                     "deepxde_version": ckpt.get("deepxde_version")}}


def load_fno(models_dir: Path, data: dict):
    import torch
    from fno_model import FNO2d, FNO2dMCDropout

    ckpt = torch.load(models_dir / "fno_fem.pt", map_location="cpu",
                      weights_only=False)
    cls = FNO2dMCDropout if ckpt.get("mc_dropout") else FNO2d
    model = cls(**ckpt["config"])
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()

    sc = ckpt["scalers"]
    if sc["field_order"] != list(FIELD_VARS):
        raise RuntimeError(f"FNO field order {sc['field_order']} != "
                           f"{list(FIELD_VARS)}")
    field_mean = np.asarray(sc["field_mean"], dtype=np.float64)
    field_std = np.asarray(sc["field_std"], dtype=np.float64)
    params_norm = normalize_params_minmax(
        data["params"], sc["param_names"], sc["param_bounds"],
        sc["log_scale_params"]).astype(np.float32)

    n_t = data["t_normalized"].size
    n_z = data["z_coords"].size
    t_grid = np.tile(data["t_normalized"][:, None], (1, n_z)).astype(np.float32)
    z_grid = np.tile(data["z_coords"][None, :], (n_t, 1)).astype(np.float32)

    def build_x(indices: np.ndarray) -> torch.Tensor:
        x = np.empty((len(indices), n_t, n_z, 7), dtype=np.float32)
        x[..., :5] = params_norm[indices][:, None, None, :]
        x[..., 5] = t_grid[None]
        x[..., 6] = z_grid[None]
        return torch.from_numpy(x)

    def predict_indices(indices: np.ndarray) -> np.ndarray:
        xt = build_x(indices)
        preds = []
        with torch.no_grad():
            for i in range(0, len(indices), 16):
                preds.append(model(xt[i:i + 16]).numpy())
        y = np.concatenate(preds).astype(np.float64)
        return y * field_std + field_mean

    def predict_one_factory(i: int):
        def one():
            with torch.no_grad():
                xt = build_x(np.array([i]))
                y = model(xt).numpy().astype(np.float64)
                return y * field_std + field_mean

        return one

    return {"predict_indices": predict_indices,
            "predict_one_factory": predict_one_factory,
            "info": {"artifact": str(models_dir / "fno_fem.pt"),
                     "arch": ckpt.get("arch"),
                     "config": ckpt.get("config"),
                     "best_epoch": ckpt.get("best_epoch")}}


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------
def regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """R2, global rel L2, per-sample mean rel L2, MAE, RMSE.

    y_true/y_pred: (n_samples, ...) in physical units.
    """
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    err = yp - yt
    ss_res = float(np.sum(err**2))
    ss_tot = float(np.sum((yt - yt.mean()) ** 2))
    n = yt.shape[0]
    d = err.reshape(n, -1)
    t = yt.reshape(n, -1)
    per_sample = (np.linalg.norm(d, axis=1)
                  / (np.linalg.norm(t, axis=1) + 1e-30))
    return {
        "r2": 1.0 - ss_res / (ss_tot + 1e-30),
        "rel_l2": float(np.linalg.norm(d) / (np.linalg.norm(t) + 1e-30)),
        "rel_l2_mean": float(per_sample.mean()),
        "rel_l2_max": float(per_sample.max()),
        "mae": float(np.abs(err).mean()),
        "rmse": float(np.sqrt(np.mean(err**2))),
    }


def evaluate_fields(pred: np.ndarray, true: np.ndarray) -> dict:
    per_var = {}
    for j, v in enumerate(FIELD_VARS):
        m = regression_metrics(true[..., j], pred[..., j])
        m["units"] = FIELD_UNITS[v]
        per_var[v] = m
    agg = {k: float(np.mean([per_var[v][k] for v in FIELD_VARS]))
           for k in ("r2", "rel_l2", "rel_l2_mean", "mae", "rmse")}
    agg["note"] = ("aggregate = unweighted mean over the 3 field variables; "
                   "MAE/RMSE aggregates mix physical units (Pa, m, Pa)")
    return {"per_variable": per_var, "aggregate": agg}


def check_acceptance(per_var: dict) -> dict:
    out = {"per_variable": {}, "all_passed": True}
    for v, m in per_var.items():
        ok = (m["r2"] >= ACCEPTANCE["r2_min"]
              and m["rel_l2"] <= ACCEPTANCE["rel_l2_max"])
        out["per_variable"][v] = {"passed": bool(ok), "r2": m["r2"],
                                  "rel_l2": m["rel_l2"]}
        out["all_passed"] &= ok
    out["all_passed"] = bool(out["all_passed"])
    return out


def measure_timing(predict_one) -> dict:
    """Batch=1 full-pipeline timing: warm-up + timed runs."""
    for _ in range(N_TIMING_WARMUP):
        predict_one()
    times = []
    for _ in range(N_TIMING_RUNS):
        t0 = time.perf_counter()
        predict_one()
        times.append(time.perf_counter() - t0)
    times = np.asarray(times)
    t_mean = float(times.mean())
    return {
        "t_per_sample_ms_mean": t_mean * 1e3,
        "t_per_sample_ms_std": float(times.std()) * 1e3,
        "t_per_sample_ms_median": float(np.median(times)) * 1e3,
        "n_warmup": N_TIMING_WARMUP,
        "n_runs": N_TIMING_RUNS,
        "batch_size": 1,
        "pipeline": "raw parameters -> physical fields (50 x 33 x 3)",
        "fem_baseline_s_per_sample": FEM_BASELINE_S,
        "fem_baseline_source": f"{FEM_BASELINE_DESC} (progress.json da "
                               "geracao do dataset)",
        "speedup_vs_fem": FEM_BASELINE_S / t_mean,
    }


# ---------------------------------------------------------------------------
# Terzaghi analytical validation
# ---------------------------------------------------------------------------
def terzaghi_reference(data: dict, indices: np.ndarray) -> np.ndarray:
    """Analytical pore pressure (n, n_t, n_z) for the given samples.

    Series solution with per-sample cv and undrained initial pressure
    p_init; the dataset BCs match the analytical convention directly
    (z=0 drained, z=H impermeable).
    """
    scales = physics_scales(data["params"])
    if not np.allclose(scales["cv"], data["sample_cv"], rtol=1e-8):
        raise RuntimeError("cv mismatch between physics_scales and dataset")
    z = data["z_coords"]
    out = np.empty((len(indices), data["t_normalized"].size, z.size))
    for row, i in enumerate(indices):
        p0_i = scales["p_init"][i]
        cv_i = data["sample_cv"][i]
        for ti, t_phys in enumerate(data["sample_times"][i]):
            out[row, ti] = terzaghi_analytical(z, t_phys, H, cv_i, p0_i,
                                               n_terms=200)
    return out


def rel_l2_per_timestep(p_ana: np.ndarray, p_hat: np.ndarray) -> list[float]:
    """Global relative L2 vs analytical, resolved per time step.

    p_ana/p_hat: (n_samples, n_t, n_z).  The relative error grows at late
    Tv because the analytical pressure decays to ~1% of p_init at Tv = 2
    (denominator vanishes); the global metric is dominated by early times.
    """
    num = np.sum((p_hat - p_ana) ** 2, axis=(0, 2))
    den = np.sum(p_ana ** 2, axis=(0, 2))
    return [float(v) for v in np.sqrt(num / (den + 1e-300))]


# ---------------------------------------------------------------------------
# Figures (padrao TCC: serif, 300 dpi, sem grid, sem spines sup/dir, pt-BR)
# ---------------------------------------------------------------------------
def _style():
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update({
        "figure.dpi": 100,
        "savefig.dpi": 300,
        "savefig.bbox": "tight",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": False,
        "font.size": 10,
        "font.family": "serif",
    })
    return plt


def plot_master_table(results: dict, model_list: list[str], out: Path):
    plt = _style()

    row_defs = []
    for v in FIELD_VARS:
        u = FIELD_UNITS[v]
        row_defs += [
            (f"{FIELD_LABELS_PT[v]} — $R^2$", v, "r2", "{:.4f}"),
            (f"{FIELD_LABELS_PT[v]} — L2 rel. [%]", v, "rel_l2",
             "{:.2%}".replace("%", "")),
            (f"{FIELD_LABELS_PT[v]} — MAE [{u}]", v, "mae", "{:.3g}"),
            (f"{FIELD_LABELS_PT[v]} — RMSE [{u}]", v, "rmse", "{:.3g}"),
        ]

    cells, row_labels = [], []
    for label, v, key, fmt in row_defs:
        row_labels.append(label)
        row = []
        for m in model_list:
            val = results[m]["fields_test"]["per_variable"][v][key]
            if key == "rel_l2":
                row.append(f"{100 * val:.2f}")
            else:
                row.append(fmt.format(val))
        cells.append(row)

    extra = [
        ("Agregado — $R^2$",
         lambda r: f"{r['fields_test']['aggregate']['r2']:.4f}"),
        ("Agregado — L2 rel. [%]",
         lambda r: f"{100 * r['fields_test']['aggregate']['rel_l2']:.2f}"),
        ("Tempo de inferência [ms/amostra]",
         lambda r: f"{r['timing']['t_per_sample_ms_mean']:.2f}"),
        ("Speedup vs. FEM (11,98 s) [×]",
         lambda r: f"{r['timing']['speedup_vs_fem']:,.0f}".replace(",", " ")),
        ("Aprovado (R² ≥ 0,90 e L2 ≤ 10%)",
         lambda r: "SIM" if r["acceptance"]["all_passed"] else "NÃO"),
    ]
    for label, fn in extra:
        row_labels.append(label)
        cells.append([fn(results[m]) for m in model_list])

    col_labels = [MODEL_LABELS_PT[m] for m in model_list]
    fig, ax = plt.subplots(figsize=(2.1 + 1.9 * len(model_list),
                                    0.34 * len(row_labels) + 1.2))
    ax.axis("off")
    table = ax.table(cellText=cells, rowLabels=row_labels,
                     colLabels=col_labels, loc="center",
                     cellLoc="center")
    table.auto_set_font_size(False)
    table.set_fontsize(8.5)
    table.scale(1.0, 1.35)
    for (r, c), cell in table.get_celld().items():
        if r == 0:
            cell.set_text_props(weight="bold")
            cell.set_facecolor("#e8e8e8")
        if c == -1:
            cell.set_text_props(ha="right")
    n_var_rows = len(row_defs)
    for (r, _c), cell in table.get_celld().items():
        if 1 <= r <= n_var_rows and ((r - 1) // 4) % 2 == 1:
            cell.set_facecolor("#f5f5f5")
    ax.set_title("Comparação dos surrogates no conjunto de teste FEM "
                 "(75 amostras)\nMétricas em unidades físicas; campos "
                 "50×33 (t, z)", fontsize=11, pad=14)
    fig.savefig(out)
    plt.close(fig)


def plot_synthesis(results: dict, model_list: list[str], out: Path):
    plt = _style()

    fig, axes = plt.subplots(1, 3, figsize=(15.0, 4.6))
    x = np.arange(len(FIELD_VARS))
    width = 0.8 / len(model_list)
    tick_labels = {"pressure": "Pressão\nde poro",
                   "displacement": "Deslocamento\n$u_z$",
                   "von_mises": "Tensão de\nvon Mises"}

    # (a) grouped R2 bars
    ax = axes[0]
    for i, m in enumerate(model_list):
        vals = [results[m]["fields_test"]["per_variable"][v]["r2"]
                for v in FIELD_VARS]
        ax.bar(x + (i - (len(model_list) - 1) / 2) * width, vals, width,
               label=MODEL_LABELS_PT[m], color=MODEL_COLORS[m])
    ax.axhline(ACCEPTANCE["r2_min"], color="black", ls=":", lw=1)
    ax.text(0.99, ACCEPTANCE["r2_min"] - 0.02, "critério R² = 0,90 ",
            fontsize=7.5, va="top", ha="right", transform=ax.get_yaxis_transform())
    ax.set_xticks(x)
    ax.set_xticklabels([tick_labels[v] for v in FIELD_VARS], fontsize=9)
    ax.set_ylabel("$R^2$ (teste)")
    ax.set_ylim(0.0, 1.05)
    ax.set_title("(a) $R^2$ por variável de saída")

    # (b) grouped rel-L2 bars (log scale)
    ax = axes[1]
    for i, m in enumerate(model_list):
        vals = [100 * results[m]["fields_test"]["per_variable"][v]["rel_l2"]
                for v in FIELD_VARS]
        ax.bar(x + (i - (len(model_list) - 1) / 2) * width, vals, width,
               label=MODEL_LABELS_PT[m], color=MODEL_COLORS[m])
    ax.axhline(100 * ACCEPTANCE["rel_l2_max"], color="black", ls=":", lw=1)
    ax.text(0.99, 100 * ACCEPTANCE["rel_l2_max"] * 1.12,
            "critério L2 = 10% ", fontsize=7.5, va="bottom", ha="right",
            transform=ax.get_yaxis_transform())
    ax.set_yscale("log")
    ax.set_xticks(x)
    ax.set_xticklabels([tick_labels[v] for v in FIELD_VARS], fontsize=9)
    ax.set_ylabel("Erro L2 relativo (teste) [%]")
    ax.set_title("(b) Erro L2 relativo por variável de saída")
    ax.legend(frameon=False, fontsize=8, loc="upper left",
              bbox_to_anchor=(-0.35, -0.18), ncol=5)

    # (c) accuracy x inference time (Pareto frontier)
    ax = axes[2]
    pts = []
    for m in model_list:
        t_ms = results[m]["timing"]["t_per_sample_ms_mean"]
        err = 100 * results[m]["fields_test"]["aggregate"]["rel_l2"]
        pts.append((t_ms, err, m))
        ax.scatter(t_ms, err, s=70, color=MODEL_COLORS[m], zorder=3)
        ax.annotate(MODEL_LABELS_PT[m], (t_ms, err), fontsize=8,
                    xytext=(6, 5), textcoords="offset points")
    # Pareto frontier: non-dominated in (min time, min error)
    frontier = []
    for t_ms, err, m in sorted(pts):
        if not frontier or err < frontier[-1][1]:
            frontier.append((t_ms, err, m))
    ax.plot([p[0] for p in frontier], [p[1] for p in frontier],
            "--", color="gray", lw=1.2, zorder=2,
            label="Fronteira de Pareto")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.margins(x=0.25, y=0.2)
    ax.set_xlabel("Tempo de inferência [ms/amostra] (lote = 1)")
    ax.set_ylabel("Erro L2 relativo agregado (teste) [%]")
    ax.set_title("(c) Acurácia × tempo de inferência\n"
                 f"(FEM: {FEM_BASELINE_S:.2f} s/amostra)")
    ax.legend(frameon=False, fontsize=8)

    fig.suptitle(f"Síntese da comparação dos {len(model_list)} surrogates — "
                 "dataset FEM, conjunto de teste (75 amostras)",
                 y=1.04, fontsize=12)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_terzaghi_validation(val_block: dict, model_list: list[str],
                             out: Path):
    plt = _style()

    labels = ["FEM (dados de treino)"] + [MODEL_LABELS_PT[m]
                                          for m in model_list]
    vals = [100 * val_block["fem_vs_analitico"]["rel_l2"]]
    colors = ["#7f7f7f"]
    for m in model_list:
        vals.append(100 * val_block["modelos"][m]["rel_l2"])
        colors.append(MODEL_COLORS[m])

    fig, ax = plt.subplots(figsize=(7.5, 4.2))
    bars = ax.bar(np.arange(len(vals)), vals, color=colors, width=0.62)
    for b, v in zip(bars, vals):
        ax.text(b.get_x() + b.get_width() / 2, v * 1.05, f"{v:.2f}%",
                ha="center", fontsize=8.5)
    ax.set_yscale("log")
    ax.set_xticks(np.arange(len(vals)))
    ax.set_xticklabels(labels, fontsize=8.5, rotation=12)
    ax.set_ylabel("Erro L2 relativo global vs. analítico [%]")
    ax.set_title("Validação analítica (Terzaghi, série com $c_v$ por amostra)\n"
                 "Pressão de poro no subconjunto de teste (75 amostras, "
                 "grade 50×33)")
    fig.savefig(out)
    plt.close(fig)


# ---------------------------------------------------------------------------
# MLflow
# ---------------------------------------------------------------------------
def setup_mlflow(experiment: str):
    try:
        import mlflow
    except ImportError as exc:
        return None, f"mlflow import failed: {exc}"
    uri = os.environ.get("MLFLOW_TRACKING_URI", "")
    try:
        if uri:
            mlflow.set_tracking_uri(uri)
        mlflow.set_experiment(experiment)
        return mlflow, f"tracking at {mlflow.get_tracking_uri()}"
    except Exception as exc:  # noqa: BLE001 -- degrade to local sqlite store
        fallback = f"sqlite:///{REPO_ROOT / 'mlflow.db'}"
        try:
            mlflow.set_tracking_uri(fallback)
            mlflow.set_experiment(experiment)
            return mlflow, f"server unreachable ({exc}); fallback {fallback}"
        except Exception as exc2:  # noqa: BLE001
            return None, f"mlflow disabled: {exc} / {exc2}"


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main() -> None:
    parser = argparse.ArgumentParser(
        description="Unified evaluation of the 5 FEM surrogates (task D1)")
    parser.add_argument("--data-dir", default=str(
        REPO_ROOT / "data" / "training" / "fem"))
    parser.add_argument("--models-dir", default=str(
        REPO_ROOT / "data" / "models" / "fem"))
    parser.add_argument("--out-dir", default=str(
        REPO_ROOT / "resultados" / "ml" / "comparacao"))
    parser.add_argument("--models", default="gp,mlp,rf,pinn,fno",
                        help="comma-separated subset of gp,mlp,rf,pinn,fno")
    parser.add_argument("--experiment", default="fem_model_comparison")
    args = parser.parse_args()

    np.random.seed(SEED)
    models_dir = Path(args.models_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    model_list = [m.strip() for m in args.models.split(",") if m.strip()]
    unknown = set(model_list) - set(MODEL_ORDER)
    if unknown:
        raise SystemExit(f"unknown models: {sorted(unknown)}")
    model_list = [m for m in MODEL_ORDER if m in model_list]

    print(f"[eval] loading dataset from {args.data_dir}", flush=True)
    data = load_dataset(Path(args.data_dir))
    test_idx = data["splits"]["test"]
    true_fields = np.stack([data["fields"][v][test_idx]
                            for v in FIELD_VARS], axis=-1)   # (75, 50, 33, 3)
    print(f"[eval] test split: {len(test_idx)} samples | "
          f"FEM wall mean (h5): {data['fem_wall_mean_s']:.3f} s | "
          f"baseline (task): {FEM_BASELINE_S} s", flush=True)

    # -- load + predict + time each model ---------------------------------
    results: dict = {}
    predictions: dict = {}
    for name in model_list:
        t0 = time.time()
        print(f"[eval] === {MODEL_LABELS_PT[name]} ({name}) ===", flush=True)
        if name in ("gp", "mlp", "rf"):
            adapter = load_classical(models_dir, name, data)
            pred = adapter["predict"](data["params"][test_idx])
            first = test_idx[0:1]

            def predict_one(a=adapter, rows=data["params"][first]):
                return a["predict"](rows)

            timing = measure_timing(predict_one)
            sc = load_classical_scalars(models_dir, name, data)
            sc_pred = sc["predict"](data["params"][test_idx])
            sc_true = np.column_stack(
                [data["scalars"][t][test_idx] for t in sc["target_names"]])
            # regression_metrics expects (n_samples, ...); scalars are
            # (75,) per target -> reshape to (75, 1)
            scalars_block = {
                t: regression_metrics(sc_true[:, j].reshape(-1, 1),
                                      sc_pred[:, j].reshape(-1, 1))
                for j, t in enumerate(sc["target_names"])}
        else:
            adapter = (load_pinn(models_dir, data) if name == "pinn"
                       else load_fno(models_dir, data))
            pred = adapter["predict_indices"](test_idx)
            timing = measure_timing(
                adapter["predict_one_factory"](int(test_idx[0])))
            scalars_block = None

        fields_test = evaluate_fields(pred, true_fields)
        acceptance = check_acceptance(fields_test["per_variable"])
        predictions[name] = pred
        results[name] = {
            "label": MODEL_LABELS_PT[name],
            "info": adapter["info"],
            "fields_test": fields_test,
            "scalars_test": scalars_block,
            "timing": timing,
            "acceptance": acceptance,
        }
        agg = fields_test["aggregate"]
        print(f"    R2(agg)={agg['r2']:.4f}  relL2(agg)={agg['rel_l2']:.4f}  "
              f"t={timing['t_per_sample_ms_mean']:.2f} ms  "
              f"speedup={timing['speedup_vs_fem']:.0f}x  "
              f"{'PASS' if acceptance['all_passed'] else 'FAIL'}  "
              f"({time.time() - t0:.0f}s)", flush=True)
        for v in FIELD_VARS:
            m = fields_test["per_variable"][v]
            print(f"      {v:13s} R2={m['r2']:.4f} relL2={m['rel_l2']:.4f} "
                  f"MAE={m['mae']:.4g} RMSE={m['rmse']:.4g} [{m['units']}]",
                  flush=True)

    # -- acceptance count ---------------------------------------------------
    n_pass = sum(results[m]["acceptance"]["all_passed"] for m in model_list)
    approval = {
        "criterios": ACCEPTANCE,
        "n_modelos_avaliados": len(model_list),
        "n_aprovados": int(n_pass),
        "exigencia_projeto": f">= {ACCEPTANCE['min_models_required']} de 5",
        "exigencia_atendida": bool(
            n_pass >= ACCEPTANCE["min_models_required"]),
        "por_modelo": {m: results[m]["acceptance"]["all_passed"]
                       for m in model_list},
    }
    print(f"[eval] acceptance: {n_pass}/{len(model_list)} models pass "
          f"(project requires >= {ACCEPTANCE['min_models_required']})",
          flush=True)

    # -- Terzaghi analytical validation -------------------------------------
    print("[eval] Terzaghi analytical validation (200-term series, "
          "per-sample cv)", flush=True)
    p_ana = terzaghi_reference(data, test_idx)               # (75, 50, 33)
    p_fem = data["fields"]["pressure"][test_idx]
    fem_vs_ana = regression_metrics(p_ana, p_fem)
    fem_vs_ana["rel_l2_por_passo_tv"] = rel_l2_per_timestep(p_ana, p_fem)
    val_models = {}
    for m in model_list:
        val_models[m] = regression_metrics(p_ana, predictions[m][..., 0])
        val_models[m]["rel_l2_por_passo_tv"] = rel_l2_per_timestep(
            p_ana, predictions[m][..., 0])
        print(f"    {m:5s} pressure vs analytical: "
              f"relL2={val_models[m]['rel_l2']:.4f}", flush=True)
    print(f"    FEM  pressure vs analytical: relL2={fem_vs_ana['rel_l2']:.4f}",
          flush=True)

    # benchmark summaries of the generating solver (traceability chain)
    solver_benchmarks = {}
    for bench in ("terzaghi", "mandel", "cryer"):
        path = REPO_ROOT / "resultados" / bench / "summary.json"
        try:
            with open(path) as fh:
                s = json.load(fh)
            if bench == "terzaghi":
                finest = s["meshes"][-1]
                solver_benchmarks[bench] = {
                    "l2_aggregate_finest": finest["l2_aggregate"],
                    "nz_finest": finest.get("nz"),
                    "source": str(path)}
            elif bench == "mandel":
                solver_benchmarks[bench] = {
                    "finest_l2_aggregate": s["convergence"]
                    ["finest_l2_aggregate"] if "convergence" in s
                    else s.get("finest_l2_aggregate"),
                    "pass": s.get("pass"), "source": str(path)}
            else:
                solver_benchmarks[bench] = {
                    "finest_l2_center": s.get("finest_l2_center")
                    or s.get("convergence", {}).get("finest_l2_center"),
                    "finest_l2_radial_aggregate":
                        s.get("finest_l2_radial_aggregate")
                        or s.get("convergence", {}).get(
                            "finest_l2_radial_aggregate"),
                    "pass": s.get("pass"), "source": str(path)}
        except (OSError, KeyError, json.JSONDecodeError) as exc:
            solver_benchmarks[bench] = {"error": f"{exc}",
                                        "source": str(path)}

    validacao_analitica = {
        "protocolo": (
            "Solucao analitica de Terzaghi (serie de 200 termos, "
            "terzaghi_analytical de backend/solver/benchmarks/"
            "run_terzaghi.py) avaliada na MESMA grade (t, z) 50x33 de cada "
            "amostra de teste, com cv e p_init por amostra (formulas "
            "fechadas identicas a material.py; cv verificado contra "
            "sample_cv do HDF5 com rtol=1e-8). Comparacao DIRETA das "
            "predicoes de pressao dos surrogates contra a analitica "
            "(nao apenas contra o FEM)."),
        "variavel": "pressao de poro (unica variavel com serie analitica "
                    "classica de Terzaghi; uz e von Mises nao possuem "
                    "referencia analitica direta nesta forma)",
        "grade_tv": [float(v) for v in
                     data["tv_final"] * data["t_normalized"]],
        "nota_interpretacao": (
            "O erro FEM-vs-analitico e dominado pela discretizacao "
            "temporal do dataset (50 passos uniformes de backward Euler, "
            "dTv = 0.04): ~7% no primeiro passo, caindo a ~3% em "
            "Tv = 0.2. O crescimento do erro RELATIVO em Tv > 1 e um "
            "artefato do denominador: a pressao analitica decai para "
            "~1% de p_init em Tv = 2, tornando erros absolutos "
            "desprezaveis em erros relativos grandes (ver "
            "rel_l2_por_passo_tv). Os benchmarks dedicados do solver "
            "(malhas/passos refinados, resultados/terzaghi) atingem "
            "L2 < 1%."),
        "fem_vs_analitico": fem_vs_ana,
        "modelos": val_models,
        "rastreabilidade": {
            "cadeia": "surrogate -> FEM (dados de treino) -> "
                      "{Terzaghi, Mandel, Cryer}",
            "explicacao": (
                "Os surrogates modelam o problema de consolidacao 1D-em-3D "
                "(coluna 1x1x1 m lateralmente confinada — geometria dos "
                "dados de treino), para o qual Terzaghi e a solucao "
                "analitica exata; por isso a validacao analitica direta dos "
                "surrogates usa Terzaghi. Mandel (2D) e Cryer (3D esferico) "
                "tem geometrias diferentes da dos dados de treino e por "
                "construcao nao podem ser preditos por estes surrogates; "
                "eles validam o SOLVER gerador (BiotSolver/FEniCSx) que "
                "produziu o dataset, fechando a cadeia de rastreabilidade."),
            "benchmarks_do_solver": solver_benchmarks,
        },
    }

    # -- persist JSON + CSV --------------------------------------------------
    master = {
        "descricao": f"Tabela-mestra de comparacao de {len(model_list)} "
                     "surrogates no conjunto de teste oficial (75 amostras) "
                     "do dataset FEM (FEniCSx), mais validacao analitica "
                     "de Terzaghi",
        "modelos_avaliados": model_list,
        "modelos_previstos": list(MODEL_ORDER),
        "gerado_em": datetime.now(UTC).isoformat(),
        "script": "backend/solver/evaluate_all_models.py",
        "seed": SEED,
        "dataset": {
            "h5": str(Path(args.data_dir) / "training_data.h5"),
            "fonte": "fenicsx_fem, 500 amostras, 0 falhas",
            "split": "70/15/15 (350/75/75) de metadata.json['splits'], "
                     "seed 42 -- avaliacao unica no teste",
            "campos": "grade 50x33 (t, z); pressao positiva-compressao "
                      "[Pa]; uz bruto FEM (recalque negativo) [m]; "
                      "von Mises real DG0 [Pa]",
        },
        "baseline_fem": {
            "s_por_amostra": FEM_BASELINE_S,
            "fonte": f"{FEM_BASELINE_DESC} -- medido na geracao do dataset "
                     "(progress.json)",
            "media_sample_wall_time_s_h5": data["fem_wall_mean_s"],
        },
        "metricas_definicao": {
            "r2": "1 - SS_res/SS_tot sobre todos os pontos de teste "
                  "achatados, por variavel, em unidades fisicas",
            "rel_l2": "||pred - real|| / ||real|| global sobre o tensor de "
                      "teste da variavel (metrica-titulo, usada nos "
                      "criterios de aceitacao)",
            "rel_l2_mean": "media sobre as 75 amostras do L2 relativo por "
                           "amostra (convencao da loss do FNO)",
            "agregado": "media nao ponderada das 3 variaveis; MAE/RMSE "
                        "agregados misturam unidades fisicas",
            "tempo_inferencia": f"lote=1, pipeline completo parametros -> "
                                f"campos fisicos, {N_TIMING_WARMUP} warmup "
                                f"+ {N_TIMING_RUNS} medicoes (media)",
        },
        "criterios_aceitacao": ACCEPTANCE,
        "aprovacao": approval,
        "modelos": {m: {k: v for k, v in results[m].items()}
                    for m in model_list},
        "validacao_analitica": validacao_analitica,
    }
    json_path = out_dir / "comparacao_modelos.json"
    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump(master, fh, indent=2, ensure_ascii=False)
    print(f"[eval] saved {json_path}", flush=True)

    # CSV: one row per model x variable (+ aggregate)
    import csv

    csv_path = out_dir / "comparacao_modelos.csv"
    with open(csv_path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["modelo", "variavel", "r2", "rel_l2", "rel_l2_mean",
                    "mae", "rmse", "unidades",
                    "t_inferencia_ms_amostra", "speedup_vs_fem",
                    "aprovado_variavel"])
        for m in model_list:
            r = results[m]
            for v in FIELD_VARS:
                mm = r["fields_test"]["per_variable"][v]
                w.writerow([m, v, mm["r2"], mm["rel_l2"], mm["rel_l2_mean"],
                            mm["mae"], mm["rmse"], mm["units"],
                            r["timing"]["t_per_sample_ms_mean"],
                            r["timing"]["speedup_vs_fem"],
                            r["acceptance"]["per_variable"][v]["passed"]])
            agg = r["fields_test"]["aggregate"]
            w.writerow([m, "agregado", agg["r2"], agg["rel_l2"],
                        agg["rel_l2_mean"], agg["mae"], agg["rmse"],
                        "misto (Pa, m, Pa)",
                        r["timing"]["t_per_sample_ms_mean"],
                        r["timing"]["speedup_vs_fem"],
                        r["acceptance"]["all_passed"]])
    print(f"[eval] saved {csv_path}", flush=True)

    # -- figures -------------------------------------------------------------
    table_png = out_dir / "comparacao_tabela.png"
    sintese_png = out_dir / "figura_sintese.png"
    terzaghi_png = out_dir / "validacao_terzaghi.png"
    plot_master_table(results, model_list, table_png)
    plot_synthesis(results, model_list, sintese_png)
    plot_terzaghi_validation(validacao_analitica, model_list, terzaghi_png)
    print(f"[eval] figures: {table_png.name}, {sintese_png.name}, "
          f"{terzaghi_png.name}", flush=True)

    # -- MLflow ---------------------------------------------------------------
    mlflow_mod, note = setup_mlflow(args.experiment)
    print(f"[eval] MLflow: {note}", flush=True)
    run_id = None
    if mlflow_mod is not None:
        try:
            with mlflow_mod.start_run(run_name="evaluate_all_models") as run:
                run_id = run.info.run_id
                mlflow_mod.log_params({
                    "models": ",".join(model_list),
                    "n_test": len(test_idx),
                    "seed": SEED,
                    "fem_baseline_s": FEM_BASELINE_S,
                    "acceptance_r2_min": ACCEPTANCE["r2_min"],
                    "acceptance_rel_l2_max": ACCEPTANCE["rel_l2_max"],
                })
                for m in model_list:
                    r = results[m]
                    for v in FIELD_VARS:
                        mm = r["fields_test"]["per_variable"][v]
                        for k in ("r2", "rel_l2", "mae", "rmse"):
                            mlflow_mod.log_metric(f"{m}_{v}_{k}", mm[k])
                    agg = r["fields_test"]["aggregate"]
                    mlflow_mod.log_metric(f"{m}_aggregate_r2", agg["r2"])
                    mlflow_mod.log_metric(f"{m}_aggregate_rel_l2",
                                          agg["rel_l2"])
                    mlflow_mod.log_metric(
                        f"{m}_t_ms_per_sample",
                        r["timing"]["t_per_sample_ms_mean"])
                    mlflow_mod.log_metric(f"{m}_speedup_vs_fem",
                                          r["timing"]["speedup_vs_fem"])
                    mlflow_mod.log_metric(
                        f"{m}_terzaghi_rel_l2", val_models[m]["rel_l2"])
                mlflow_mod.log_metric("fem_terzaghi_rel_l2",
                                      fem_vs_ana["rel_l2"])
                mlflow_mod.log_metric("n_models_passing", n_pass)
                for art in (json_path, csv_path, table_png, sintese_png,
                            terzaghi_png):
                    mlflow_mod.log_artifact(str(art))
        except Exception as exc:  # noqa: BLE001 -- tracking must not kill eval
            note = f"{note}; run logging failed: {exc}"
            print(f"[mlflow] run logging failed: {exc}", flush=True)

    master["mlflow"] = {"experiment": args.experiment, "note": note,
                        "run_id": run_id}
    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump(master, fh, indent=2, ensure_ascii=False)
    print("[eval] done.", flush=True)


if __name__ == "__main__":
    main()
