#!/usr/bin/env python3
"""Parametric physics-informed neural network (PINN) for Biot consolidation,
implemented with DeepXDE (pytorch backend) on the real FEM (FEniCSx) dataset.

Physics: reduction of Biot's equations to a pressure-diffusion PDE
------------------------------------------------------------------
The FEM dataset (data/training/fem/training_data.h5) solves the full 3-D Biot
system on a laterally confined 1 x 1 x 1 m column: rollers on the lateral
faces, load sigma_zz = -P0 and drainage p = 0 on the face z = 0, fixed and
impermeable face z = 1 (see backend/solver/biot_solver.py).  Under these
uniaxial-strain conditions Biot's equations reduce exactly to Terzaghi's 1-D
consolidation problem [Biot 1941; Verruijt 2013; Cheng 2016]:

  mass balance:     (1/M) dp/dt + alpha d(eps_v)/dt = (k/mu_f) d2p/dz2
  equilibrium:      d(sigma_zz)/dz = 0  =>  sigma_zz(z, t) = -P0  (constant)
  uniaxial strain:  eps_v = eps_zz = sigma'_zz / M_oed = (sigma_zz + alpha p) / M_oed

Substituting the strain rate into the mass balance (sigma_zz constant in time)
yields the pure diffusion equation for the pore pressure

  dp/dt = cv d2p/dz2,   cv = (k/mu_f) / (1/M + alpha^2 / M_oed)

with  M     = 1 / (phi/K_f + (alpha - phi)/K_s)   (Biot modulus)
      M_oed = lambda + 2 mu                        (constrained modulus)

identical to backend/solver/material.py and run_terzaghi.py.  The cv computed
here reproduces the dataset `sample_cv` to machine precision (checked at
load time).

Dimensionless form shared by ALL samples
----------------------------------------
  zeta = z / H,   Tv = cv t / H^2,   P = p / p_init,
  p_init = alpha M P0 / (M_oed + alpha^2 M)   (undrained initial pressure)

  =>  dP/dTv = d2P/dzeta2   on   zeta in (0, 1),  Tv in (0, 2]

Every FEM sample was integrated to the same dimensionless horizon
(T = tv_final * H^2 / cv, tv_final = 2.0, 50 uniform steps), so the stored
`t_normalized` grid maps to the SAME Tv grid (Tv = tv_final * t_normalized)
for every sample.  The five physical parameters enter only through cv (time
mapping) and p_init (pressure amplitude), both closed-form functions of
(k, E, nu, alpha, phi).  Verified against the data: p(z=1, first step)/p_init
= 0.9866 for all 500 samples (residual diffusion at Tv = 0.04).

Network (parametric PINN)
-------------------------
Inputs (7): [zeta, k~, E~, nu~, alpha~, phi~, Tv].  The five parameters are
min-max normalised in the LHS sampling space (log10 for k and E, bounds from
the HDF5 attributes); Tv is the dimensionless time in [0, 2] (DeepXDE
GeometryXTime places time in the last column).
Outputs (3), single shared FNN trunk:
  y0 = P  = p / p_init          <- PHYSICS head: the PDE residual applies here
  y1 = U  = uz / s_inf          <- data-driven head (s_inf = P0 H / M_oed)
  y2 = V  = sigma_vm / P0       <- data-driven head
uz and the von Mises stress are not governed by the scalar diffusion PDE, so
their heads are trained purely on FEM data while sharing the trunk with the
physical pressure head.  In uniaxial strain sigma_vm is a smooth function of
(p, nu), hence learnable from (zeta, Tv, params).

DeepXDE formulation
-------------------
* Geometry: dde.geometry.Hypercube([0]*6, [1]*6) x dde.geometry.TimeDomain(0, 2).
* dde.data.TimePDE with `num_domain` collocation points (Hammersley) for the
  PDE residual plus one dde.icbc.PointSetBC (component=[0, 1, 2]) carrying the
  FEM observations (per-sample random subsample of the 50 x 33 grid, seed 42).
* Loss = w_pde * MSE(residual) + w_data * MSE(observations).  Several
  (w_pde, w_data) combinations are trained and compared on the validation
  split; the best is retrained with the full iteration budget.
* Optimizer: Adam, lr = 1e-3, cosine annealing via
  model.compile(decay=("cosine", n_iters, eta_min)) -- native in DeepXDE 1.15
  (pytorch backend), no callback workaround needed.
* Early stopping: ValidationEarlyStopping subclasses dde.callbacks.EarlyStopping
  to monitor the MSE on the *held-out validation split* (75 unseen samples);
  the stock callback can only monitor training/collocation losses.
  patience = 10 validation checks (one check every --check-every iterations);
  the best weights are snapshotted and restored after training.
* Splits: exactly metadata.json['splits'] (350/75/75, seed 42).

Acceptance criteria (documented)
--------------------------------
docs/data-science/validation-benchmarks.md prescribes L2 < 3% for the PINN on
the *Terzaghi benchmark protocol* (surrogate vs analytical solution) and does
not define test-split criteria for this dataset.  Following the Phase 2
instructions we therefore adopt and document: R^2 >= 0.90 and relative L2
error <= 10% on the test split, per output variable.

Running (docker inside the WSL distro 'poro3d')
-----------------------------------------------
  docker run --rm --network poroelasticidade-3d_poroelastic-net \
    -e MLFLOW_TRACKING_URI=http://mlflow:5000 \
    -e MLFLOW_S3_ENDPOINT_URL=http://minio:9000 \
    -e AWS_ACCESS_KEY_ID=minioadmin -e AWS_SECRET_ACCESS_KEY=minioadmin \
    -e OMP_NUM_THREADS=2 -e MKL_NUM_THREADS=2 \
    -v /mnt/d/Projetos/Poroelasticidade-3D:/repo -w /repo poro3d-train \
    python data/training/train_pinn.py              # full pipeline

  ... python data/training/train_pinn.py --smoke    # quick end-to-end check
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path

os.environ.setdefault("DDE_BACKEND", "pytorch")

import deepxde as dde  # noqa: E402
import h5py  # noqa: E402
import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402

# ---------------------------------------------------------------------------
# Constants (must match backend/solver: material.py, generate_fem_dataset.py)
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parents[2]
SEED = 42
RESIDUAL_SEED = 123          # fresh collocation points for physics verification

P0 = 1.0e6                   # applied load [Pa]
H = 1.0                      # column height [m]
MU_F = 1.0e-3                # fluid viscosity [Pa.s]
K_F = 2.2e9                  # fluid bulk modulus [Pa]  (PoroelasticMaterial default)
K_S = 36.0e9                 # solid grain bulk modulus [Pa] (idem)

# Baseline for speedup: FEM [4,4,32], 50 steps, 1 process (dataset generation)
FEM_BASELINE_S = 11.98

OUTPUT_NAMES = ["pressure", "displacement", "von_mises"]
OUTPUT_LABELS_PT = ["Pressão de poro", "Deslocamento vertical", "Tensão de von Mises"]
OUTPUT_UNITS = ["Pa", "m", "Pa"]

ACCEPT_R2 = 0.90
ACCEPT_REL_L2 = 0.10


# ---------------------------------------------------------------------------
# Physics-based scales (closed-form functions of the 5 sampled parameters)
# ---------------------------------------------------------------------------
def physics_scales(params: np.ndarray) -> dict[str, np.ndarray]:
    """Return cv, p_init and s_inf for parameters (N, 5) = [k, E, nu, alpha, phi].

    Formulas identical to backend/solver/material.py + run_terzaghi.py:
      M_oed  = lambda + 2 mu
      M      = 1 / (phi/K_f + (alpha - phi)/K_s)
      cv     = (k/mu_f) / (1/M + alpha^2/M_oed)
      p_init = alpha M P0 / (M_oed + alpha^2 M)     (undrained initial pressure)
      s_inf  = P0 H / M_oed                          (final drained settlement)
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


def normalize_params(
    params: np.ndarray, bounds: dict[str, list[float]], log_params: list[str],
    names: list[str],
) -> np.ndarray:
    """Min-max normalise parameters to [0, 1] in the LHS sampling space."""
    out = np.empty_like(params, dtype=np.float64)
    for j, name in enumerate(names):
        lo, hi = bounds[name]
        col = params[:, j].astype(np.float64)
        if name in log_params:
            col, lo, hi = np.log10(col), np.log10(lo), np.log10(hi)
        out[:, j] = (col - lo) / (hi - lo)
    return out


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------
def load_dataset(h5_path: Path, meta_path: Path) -> dict:
    """Load the FEM dataset, build dimensionless targets and verify conventions."""
    with h5py.File(h5_path, "r") as hf:
        params = hf["parameters"][:]                       # (N, 5) float64
        pressure = hf["pressure_fields"][:].astype(np.float64)
        disp = hf["displacement_fields"][:].astype(np.float64)
        von_mises = hf["von_mises_fields"][:].astype(np.float64)
        z_coords = hf["z_coords"][:]                       # (n_z,)
        t_normalized = hf["t_normalized"][:]               # (n_t,)
        sample_cv = hf["sample_cv"][:]
        sample_wall = hf["sample_wall_time_s"][:]
        tv_final = float(hf.attrs["tv_final"])
        param_names = [str(n) for n in hf.attrs["param_names"]]
        param_bounds = json.loads(hf.attrs["param_bounds"])
        log_scale = json.loads(hf.attrs["log_scale_params"])

    with open(meta_path) as f:
        meta = json.load(f)
    splits = {k: np.asarray(v, dtype=int) for k, v in meta["splits"].items()}

    scales = physics_scales(params)
    # Golden-rule sanity check: our closed-form cv must reproduce the dataset.
    if not np.allclose(scales["cv"], sample_cv, rtol=1e-8):
        raise RuntimeError("cv formula does not match dataset sample_cv")

    zeta = z_coords / H                                    # (n_z,) in [0, 1]
    tv = tv_final * t_normalized                           # (n_t,) in (0, 2]

    # Dimensionless targets, one universal PDE for all samples.
    p_dimless = pressure / scales["p_init"][:, None, None]
    u_dimless = disp / scales["s_inf"][:, None, None]
    v_dimless = von_mises / P0

    return {
        "params": params,
        "params_norm": normalize_params(params, param_bounds, log_scale, param_names),
        "param_names": param_names,
        "param_bounds": param_bounds,
        "log_scale_params": log_scale,
        "fields_physical": {
            "pressure": pressure, "displacement": disp, "von_mises": von_mises,
        },
        "fields_dimless": np.stack([p_dimless, u_dimless, v_dimless], axis=-1),
        "zeta": zeta,
        "tv": tv,
        "tv_final": tv_final,
        "splits": splits,
        "scales": scales,
        "fem_wall_time_mean_s": float(np.nanmean(sample_wall)),
    }


def grid_inputs(theta_norm: np.ndarray, zeta: np.ndarray, tv: np.ndarray) -> np.ndarray:
    """Inputs (n_t * n_z, 7) for one sample; row order matches fields.ravel()."""
    zz, tt = np.meshgrid(zeta, tv)                         # (n_t, n_z) each
    x = np.empty((zz.size, 7), dtype=np.float32)
    x[:, 0] = zz.ravel()
    x[:, 1:6] = theta_norm.astype(np.float32)
    x[:, 6] = tt.ravel()
    return x


def build_split_arrays(
    data: dict, indices: np.ndarray, n_obs_per_sample: int | None, rng,
) -> tuple[np.ndarray, np.ndarray]:
    """Stack (X, Y) for the given sample indices.

    With n_obs_per_sample, draws that many random (t, z) grid points per sample
    (training observations); otherwise returns the full 50 x 33 grid (eval).
    """
    zeta, tv = data["zeta"], data["tv"]
    n_grid = zeta.size * tv.size
    xs, ys = [], []
    for i in indices:
        x = grid_inputs(data["params_norm"][i], zeta, tv)
        y = data["fields_dimless"][i].reshape(n_grid, 3).astype(np.float32)
        if n_obs_per_sample is not None:
            sel = rng.choice(n_grid, size=min(n_obs_per_sample, n_grid), replace=False)
            x, y = x[sel], y[sel]
        xs.append(x)
        ys.append(y)
    return np.concatenate(xs), np.concatenate(ys)


# ---------------------------------------------------------------------------
# PDE residual (dimensionless diffusion)
# ---------------------------------------------------------------------------
def pde_diffusion(x, y):
    """Residual of dP/dTv - d2P/dzeta2 = 0 (output 0; time is column 6)."""
    dp_dtv = dde.grad.jacobian(y, x, i=0, j=6)
    d2p_dz2 = dde.grad.hessian(y, x, component=0, i=0, j=0)
    return dp_dtv - d2p_dz2


# ---------------------------------------------------------------------------
# Early stopping on the held-out validation split
# ---------------------------------------------------------------------------
class ValidationEarlyStopping(dde.callbacks.EarlyStopping):
    """dde.callbacks.EarlyStopping monitoring the held-out validation MSE.

    The stock callback only monitors 'loss_train'/'loss_test', which for a
    TimePDE + PointSetBC setup are evaluated on the training observations and
    collocation points -- not on unseen samples.  This subclass keeps the
    parent's wait/patience/stop_training machinery but redefines the monitored
    quantity as the data MSE on the validation split, evaluated every
    `check_every` iterations, so `patience` counts validation checks
    (patience=10 as specified).  The best weights are snapshotted.
    """

    def __init__(self, x_val, y_val, check_every=500, patience=10, min_delta=0.0,
                 mlflow_log=None):
        super().__init__(min_delta=min_delta, patience=patience, monitor="val_mse")
        self.x_val = x_val
        self.y_val = y_val
        self.check_every = check_every
        self.mlflow_log = mlflow_log
        self.best_weights = None
        self.best_iteration = 0
        self.val_history: list[tuple[int, float]] = []

    def on_train_begin(self):
        super().on_train_begin()
        self.best_weights = None
        self.best_iteration = 0
        self.val_history = []

    def get_monitor_value(self):
        pred = self.model.predict(self.x_val)
        return float(np.mean((pred - self.y_val) ** 2))

    def on_epoch_end(self):
        iteration = self.model.train_state.iteration
        if iteration % self.check_every != 0:
            return
        current = self.get_monitor_value()
        self.val_history.append((iteration, current))
        if self.mlflow_log is not None:
            loss_train = self.model.train_state.loss_train
            self.mlflow_log(
                {
                    "loss_pde_train": float(loss_train[0]),
                    "loss_data_train": float(np.sum(loss_train[1:])),
                    "val_mse": current,
                },
                step=iteration,
            )
        if self.monitor_op(current - self.min_delta, self.best):
            self.best = current
            self.best_iteration = iteration
            self.wait = 0
            self.best_weights = copy.deepcopy(self.model.net.state_dict())
        else:
            self.wait += 1
            if self.wait >= self.patience:
                self.stopped_epoch = iteration
                self.model.stop_training = True

    def restore_best(self):
        if self.best_weights is not None:
            self.model.net.load_state_dict(self.best_weights)


# ---------------------------------------------------------------------------
# MLflow session (graceful fallback to local file store)
# ---------------------------------------------------------------------------
class MLflowSession:
    """Thin wrapper: logs to MLFLOW_TRACKING_URI, falls back to a local file
    store (data/models/fem/mlruns_local) and never crashes training."""

    def __init__(self, experiment: str, fallback_dir: Path):
        self.enabled = False
        self.tracking_uri = None
        self.fallback_used = False
        self.error: str | None = None
        try:
            import mlflow

            self.mlflow = mlflow
            uri = os.environ.get("MLFLOW_TRACKING_URI")
            if uri:
                self.tracking_uri = uri
                mlflow.set_tracking_uri(uri)
            else:
                self.fallback_used = True
                self.tracking_uri = f"file:{fallback_dir}"
                mlflow.set_tracking_uri(self.tracking_uri)
            mlflow.set_experiment(experiment)
            self.enabled = True
        except Exception as exc:  # noqa: BLE001 -- tracking must never kill training
            self.error = f"{type(exc).__name__}: {exc}"
            print(f"[mlflow] disabled ({self.error})")

    def _fallback(self, fallback_dir: Path, experiment: str):
        self.fallback_used = True
        self.tracking_uri = f"file:{fallback_dir}"
        self.mlflow.set_tracking_uri(self.tracking_uri)
        self.mlflow.set_experiment(experiment)

    def start_run(self, name: str):
        if not self.enabled:
            return None
        try:
            return self.mlflow.start_run(run_name=name)
        except Exception as exc:  # noqa: BLE001
            self.error = f"{type(exc).__name__}: {exc}"
            self.enabled = False
            print(f"[mlflow] start_run failed, tracking disabled ({self.error})")
            return None

    def log_params(self, params: dict):
        if self.enabled:
            try:
                self.mlflow.log_params(params)
            except Exception as exc:  # noqa: BLE001
                print(f"[mlflow] log_params failed: {exc}")

    def log_metrics(self, metrics: dict, step: int | None = None):
        if self.enabled:
            try:
                self.mlflow.log_metrics(metrics, step=step)
            except Exception as exc:  # noqa: BLE001
                print(f"[mlflow] log_metrics failed: {exc}")

    def log_artifact(self, path: Path):
        if self.enabled:
            try:
                self.mlflow.log_artifact(str(path))
            except Exception as exc:  # noqa: BLE001
                print(f"[mlflow] log_artifact failed: {exc}")

    def end_run(self):
        if self.enabled:
            try:
                self.mlflow.end_run()
            except Exception as exc:  # noqa: BLE001
                print(f"[mlflow] end_run failed: {exc}")

    def active_run_id(self) -> str | None:
        if self.enabled:
            run = self.mlflow.active_run()
            return run.info.run_id if run else None
        return None


# ---------------------------------------------------------------------------
# Model construction / training
# ---------------------------------------------------------------------------
def build_model(
    x_obs: np.ndarray, y_obs: np.ndarray, tv_final: float,
    num_domain: int, num_test: int, layers: list[int],
) -> dde.Model:
    geom = dde.geometry.Hypercube([0.0] * 6, [1.0] * 6)
    timedomain = dde.geometry.TimeDomain(0.0, tv_final)
    geomtime = dde.geometry.GeometryXTime(geom, timedomain)
    observations = dde.icbc.PointSetBC(x_obs, y_obs, component=[0, 1, 2])
    data = dde.data.TimePDE(
        geomtime,
        pde_diffusion,
        [observations],
        num_domain=num_domain,
        num_test=num_test,
    )
    net = dde.nn.FNN(layers, "tanh", "Glorot normal")
    return dde.Model(data, net)


def train_config(
    x_obs, y_obs, x_val, y_val, cfg: dict, ml: MLflowSession, run_name: str,
) -> dict:
    """Train one (w_pde, w_data) configuration; returns model + diagnostics."""
    dde.config.set_random_seed(SEED)
    model = build_model(
        x_obs, y_obs, cfg["tv_final"], cfg["num_domain"], cfg["num_test"],
        cfg["layers"],
    )
    run = ml.start_run(run_name)
    run_id = ml.active_run_id()
    ml.log_params(
        {
            "library": f"deepxde {dde.__version__} (pytorch)",
            "w_pde": cfg["w_pde"],
            "w_data": cfg["w_data"],
            "layers": str(cfg["layers"]),
            "activation": "tanh",
            "initializer": "Glorot normal",
            "optimizer": "adam",
            "lr": cfg["lr"],
            "lr_decay": f"cosine(T_max={cfg['iterations']}, eta_min={cfg['eta_min']})",
            "iterations_max": cfg["iterations"],
            "check_every": cfg["check_every"],
            "es_patience_checks": cfg["patience"],
            "num_domain": cfg["num_domain"],
            "num_test": cfg["num_test"],
            "n_obs_points": len(x_obs),
            "n_obs_per_sample": cfg["n_obs_per_sample"],
            "seed": SEED,
            "stage": cfg["stage"],
        }
    )
    es = ValidationEarlyStopping(
        x_val, y_val,
        check_every=cfg["check_every"],
        patience=cfg["patience"],
        mlflow_log=(ml.log_metrics if run is not None else None),
    )
    model.compile(
        "adam",
        lr=cfg["lr"],
        decay=("cosine", cfg["iterations"], cfg["eta_min"]),
        loss_weights=[cfg["w_pde"], cfg["w_data"]],
    )
    t0 = time.time()
    losshistory, train_state = model.train(
        iterations=cfg["iterations"],
        display_every=cfg["check_every"],
        callbacks=[es],
    )
    train_time = time.time() - t0
    es.restore_best()
    result = {
        "model": model,
        "es": es,
        "losshistory": losshistory,
        "train_time_s": train_time,
        "stopped_iteration": int(train_state.iteration),
        "best_iteration": int(es.best_iteration),
        "best_val_mse": float(es.best),
        "mlflow_run_id": run_id,
    }
    ml.log_metrics(
        {
            "best_val_mse": result["best_val_mse"],
            "train_time_s": train_time,
            "stopped_iteration": result["stopped_iteration"],
        }
    )
    ml.end_run()
    print(
        f"[pinn] {run_name}: best_val_mse={es.best:.3e} @ iter {es.best_iteration} "
        f"(stopped {train_state.iteration}, {train_time:.0f}s)"
    )
    return result


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------
def regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    y_true = np.asarray(y_true, dtype=np.float64).ravel()
    y_pred = np.asarray(y_pred, dtype=np.float64).ravel()
    err = y_pred - y_true
    ss_res = float(np.sum(err**2))
    ss_tot = float(np.sum((y_true - y_true.mean()) ** 2))
    return {
        "r2": 1.0 - ss_res / ss_tot,
        "relative_l2": float(np.linalg.norm(err) / np.linalg.norm(y_true)),
        "mae": float(np.abs(err).mean()),
        "rmse": float(np.sqrt(np.mean(err**2))),
    }


def evaluate_test(model: dde.Model, data: dict, test_idx: np.ndarray) -> dict:
    """Obligatory metrics on the test split, per variable (physical units) and
    aggregated over the three dimensionless outputs."""
    zeta, tv = data["zeta"], data["tv"]
    n_t, n_z = tv.size, zeta.size
    x_test, _ = build_split_arrays(data, test_idx, None, None)
    pred_dimless = model.predict(x_test).reshape(len(test_idx), n_t, n_z, 3)
    true_dimless = data["fields_dimless"][test_idx]

    scales = data["scales"]
    factors = [
        scales["p_init"][test_idx][:, None, None],
        scales["s_inf"][test_idx][:, None, None],
        np.full((len(test_idx), 1, 1), P0),
    ]
    per_variable = {}
    for j, name in enumerate(OUTPUT_NAMES):
        y_true = data["fields_physical"][name][test_idx]
        y_pred = pred_dimless[..., j] * factors[j]
        per_variable[name] = regression_metrics(y_true, y_pred)
        per_variable[name]["units"] = OUTPUT_UNITS[j]

    aggregate = regression_metrics(true_dimless, pred_dimless)
    return {
        "aggregate_dimensionless": aggregate,
        "per_variable_physical": per_variable,
        "pred_dimless": pred_dimless,
    }


def measure_inference(model: dde.Model, data: dict, test_idx: np.ndarray) -> dict:
    """Per-sample inference time: full 50 x 33 field grid for one parameter set."""
    zeta, tv = data["zeta"], data["tv"]
    sample_inputs = [grid_inputs(data["params_norm"][i], zeta, tv) for i in test_idx]
    for x in sample_inputs[:3]:                            # warm-up
        model.predict(x)
    times = []
    for x in sample_inputs:
        t0 = time.perf_counter()
        model.predict(x)
        times.append(time.perf_counter() - t0)
    t_mean = float(np.mean(times))
    return {
        "t_inference_per_sample_ms_mean": t_mean * 1e3,
        "t_inference_per_sample_ms_std": float(np.std(times)) * 1e3,
        "grid": f"{tv.size} x {zeta.size} (t x z)",
        "n_timed_samples": len(times),
        "fem_baseline_s": FEM_BASELINE_S,
        "fem_baseline_desc": "FEM [4,4,32], 50 passos, 1 processo",
        "speedup_vs_fem": FEM_BASELINE_S / t_mean,
    }


def verify_physics(model: dde.Model, data: dict, test_idx: np.ndarray) -> dict:
    """PDE residual on fresh collocation points + emergent drain BC P(zeta=0)=0."""
    rng = np.random.default_rng(RESIDUAL_SEED)
    x_fresh = rng.uniform(size=(20000, 7)).astype(np.float32)
    x_fresh[:, 6] *= data["tv_final"]
    residual = model.predict(x_fresh, operator=pde_diffusion)

    zeta0 = np.zeros(1)
    xs = [grid_inputs(data["params_norm"][i], zeta0, data["tv"]) for i in test_idx]
    x_drain = np.concatenate(xs)
    p_drain = model.predict(x_drain)[:, 0]

    p_scale = float(np.abs(data["fields_dimless"][..., 0]).mean())
    return {
        "n_fresh_collocation": int(len(x_fresh)),
        "fresh_points_seed": RESIDUAL_SEED,
        "pde_residual_mean_abs": float(np.abs(residual).mean()),
        "pde_residual_rms": float(np.sqrt(np.mean(residual**2))),
        "pde_residual_max_abs": float(np.abs(residual).max()),
        "drain_bc_mean_abs_P": float(np.abs(p_drain).mean()),
        "drain_bc_max_abs_P": float(np.abs(p_drain).max()),
        "mean_abs_P_field_for_scale": p_scale,
    }


# ---------------------------------------------------------------------------
# Plots (pt-BR labels, TCC standard)
# ---------------------------------------------------------------------------
def plot_losses(final_result: dict, fig_dir: Path) -> Path:
    lh = final_result["losshistory"]
    steps = np.asarray(lh.steps)
    loss_train = np.asarray(lh.loss_train)                 # (n, 2): [pde, dados]
    val_hist = np.asarray(final_result["es"].val_history)  # (m, 2): iter, mse

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.semilogy(steps, loss_train[:, 0], label="Perda física (resíduo PDE)",
                color="#d62728")
    ax.semilogy(steps, loss_train[:, 1], label="Perda de dados (FEM)",
                color="#1f77b4")
    if len(val_hist) > 0:
        ax.semilogy(val_hist[:, 0], val_hist[:, 1], "--", color="#2ca02c",
                    label="MSE validação (75 amostras)")
    ax.axvline(final_result["best_iteration"], color="gray", ls=":",
               label=f"Melhor iteração ({final_result['best_iteration']})")
    ax.set_xlabel("Iteração (Adam, lote completo)")
    ax.set_ylabel("Perda (MSE, adimensional)")
    ax.set_title("PINN (DeepXDE) — perda de dados vs. perda física")
    ax.legend()
    ax.grid(alpha=0.3)
    fig.tight_layout()
    out = fig_dir / "pinn_perdas_treino.png"
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


def plot_pred_vs_true(eval_result: dict, data: dict, test_idx: np.ndarray,
                      fig_dir: Path) -> Path:
    pred = eval_result["pred_dimless"]
    scales = data["scales"]
    factors = [
        scales["p_init"][test_idx][:, None, None],
        scales["s_inf"][test_idx][:, None, None],
        np.full((len(test_idx), 1, 1), P0),
    ]
    fig, axes = plt.subplots(1, 3, figsize=(15, 5))
    for j, (name, label, unit) in enumerate(
        zip(OUTPUT_NAMES, OUTPUT_LABELS_PT, OUTPUT_UNITS)
    ):
        y_true = data["fields_physical"][name][test_idx].ravel()
        y_pred = (pred[..., j] * factors[j]).ravel()
        m = eval_result["per_variable_physical"][name]
        ax = axes[j]
        ax.hexbin(y_true, y_pred, gridsize=60, cmap="viridis", mincnt=1,
                  bins="log")
        lims = [min(y_true.min(), y_pred.min()), max(y_true.max(), y_pred.max())]
        ax.plot(lims, lims, "r--", lw=1, label="Identidade")
        ax.set_xlabel(f"FEM (real) [{unit}]")
        ax.set_ylabel(f"PINN (predito) [{unit}]")
        head = "física" if name == "pressure" else "dados"
        ax.set_title(
            f"{label} (cabeça: {head})\n"
            f"R² = {m['r2']:.4f} | L2 rel. = {100 * m['relative_l2']:.2f}%"
        )
        ax.legend(loc="upper left")
        ax.grid(alpha=0.3)
    fig.suptitle("PINN (DeepXDE) — predito vs. real no conjunto de teste (75 amostras)")
    fig.tight_layout()
    out = fig_dir / "pinn_predito_vs_real.png"
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


def plot_example_profiles(model: dde.Model, data: dict, test_idx: np.ndarray,
                          fig_dir: Path) -> Path:
    zeta, tv = data["zeta"], data["tv"]
    zeta_fine = np.linspace(0.0, 1.0, 101)
    tv_show = [tv[0], 0.2, 0.5, 1.0, tv[-1]]
    samples = [test_idx[0], test_idx[len(test_idx) // 2]]

    fig, axes = plt.subplots(2, 2, figsize=(13, 10))
    colors = plt.cm.viridis(np.linspace(0.0, 0.85, len(tv_show)))

    for row, i in enumerate(samples):
        p_init_i = data["scales"]["p_init"][i]
        ax = axes[row, 0]
        for c, tv_val in zip(colors, tv_show):
            t_idx = int(np.argmin(np.abs(tv - tv_val)))
            x = grid_inputs(data["params_norm"][i], zeta_fine, np.array([tv[t_idx]]))
            p_pinn = model.predict(x)[:, 0] * p_init_i
            p_fem = data["fields_physical"]["pressure"][i, t_idx]
            ax.plot(p_pinn / 1e3, zeta_fine, color=c, lw=1.5,
                    label=f"Tv = {tv[t_idx]:.2f}")
            ax.plot(p_fem / 1e3, zeta, "o", color=c, ms=3.5, alpha=0.7)
        ax.set_xlabel("Pressão de poro [kPa]")
        ax.set_ylabel("Profundidade adimensional ζ = z/H")
        ax.set_title(
            f"Perfis de pressão — amostra de teste #{i}\n"
            "(linhas: PINN; círculos: FEM; dreno em ζ = 0)"
        )
        ax.legend(fontsize=8)
        ax.grid(alpha=0.3)

        s_inf_i = data["scales"]["s_inf"][i]
        ax = axes[row, 1]
        x_settle = grid_inputs(data["params_norm"][i], np.array([0.0]), tv)
        uz_pinn = model.predict(x_settle)[:, 1] * s_inf_i
        uz_fem = data["fields_physical"]["displacement"][i, :, 0]
        ax.plot(tv, uz_pinn * 1e3, "-", color="#1f77b4", label="PINN")
        ax.plot(tv, uz_fem * 1e3, "o", color="#d62728", ms=3.5, alpha=0.7,
                label="FEM")
        ax.set_xlabel("Tempo adimensional Tv = c_v·t/H²")
        ax.set_ylabel("Recalque u_z(ζ=0) [mm]")
        ax.set_title(f"Curva de adensamento — amostra de teste #{i}")
        ax.legend()
        ax.grid(alpha=0.3)

    fig.suptitle("PINN (DeepXDE) — perfis exemplo no conjunto de teste", y=1.0)
    fig.tight_layout()
    out = fig_dir / "pinn_perfis_exemplo.png"
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


def plot_weight_search(search_results: list[dict], fig_dir: Path) -> Path:
    labels = [f"w_pde={r['w_pde']}\nw_dados={r['w_data']}" for r in search_results]
    vals = [r["best_val_mse"] for r in search_results]
    fig, ax = plt.subplots(figsize=(7, 4.5))
    bars = ax.bar(labels, vals, color=["#1f77b4", "#ff7f0e", "#2ca02c"][: len(vals)])
    best = int(np.argmin(vals))
    bars[best].set_edgecolor("red")
    bars[best].set_linewidth(2.5)
    ax.set_yscale("log")
    ax.set_ylabel("Melhor MSE de validação (adimensional)")
    ax.set_title("Busca de pesos dados/física — contorno vermelho = selecionado")
    ax.grid(alpha=0.3, axis="y")
    fig.tight_layout()
    out = fig_dir / "pinn_pesos_comparacao.png"
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--h5", type=Path,
                    default=REPO_ROOT / "data/training/fem/training_data.h5")
    ap.add_argument("--metadata", type=Path,
                    default=REPO_ROOT / "data/training/fem/metadata.json")
    ap.add_argument("--models-dir", type=Path,
                    default=REPO_ROOT / "data/models/fem")
    ap.add_argument("--figures-dir", type=Path,
                    default=REPO_ROOT / "resultados/ml/pinn")
    ap.add_argument("--search-iters", type=int, default=4000)
    ap.add_argument("--final-iters", type=int, default=15000)
    ap.add_argument("--check-every", type=int, default=500)
    ap.add_argument("--patience", type=int, default=10,
                    help="early-stopping patience in validation checks")
    ap.add_argument("--n-obs-per-sample", type=int, default=30,
                    help="random (t, z) grid points per training sample "
                         "(CPU budget: ~2.1e-5 s/point/iteration)")
    ap.add_argument("--num-domain", type=int, default=2500)
    ap.add_argument("--num-test", type=int, default=2000)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--eta-min", type=float, default=1e-5)
    ap.add_argument("--pde-weights", type=str, default="0.1,1.0,10.0",
                    help="comma-separated w_pde values to compare (w_data=1)")
    ap.add_argument("--layers", type=str, default="64,64,64,64")
    ap.add_argument("--skip-search", action="store_true",
                    help="skip weight search; train final with --w-pde")
    ap.add_argument("--w-pde", type=float, default=1.0)
    ap.add_argument("--smoke", action="store_true",
                    help="tiny end-to-end run for pipeline validation")
    return ap.parse_args()


def main() -> None:
    args = parse_args()
    if args.smoke:
        args.search_iters = 200
        args.final_iters = 400
        args.check_every = 50
        args.n_obs_per_sample = 12
        args.num_domain = 500
        args.num_test = 200

    torch.set_num_threads(int(os.environ.get("OMP_NUM_THREADS", "2")))
    dde.config.set_random_seed(SEED)

    args.models_dir.mkdir(parents=True, exist_ok=True)
    args.figures_dir.mkdir(parents=True, exist_ok=True)

    print(f"[pinn] deepxde {dde.__version__} | torch {torch.__version__} "
          f"| threads={torch.get_num_threads()}")
    data = load_dataset(args.h5, args.metadata)
    splits = data["splits"]
    print(f"[pinn] splits: train={len(splits['train'])} "
          f"val={len(splits['validation'])} test={len(splits['test'])} "
          f"(metadata.json, seed 42)")

    rng = np.random.default_rng(SEED)
    x_obs, y_obs = build_split_arrays(
        data, splits["train"], args.n_obs_per_sample, rng
    )
    x_val, y_val = build_split_arrays(data, splits["validation"], None, None)
    print(f"[pinn] observations: {len(x_obs)} points "
          f"({args.n_obs_per_sample}/sample) | validation grid: {len(x_val)} points")

    layers = [7] + [int(w) for w in args.layers.split(",")] + [3]
    ml = MLflowSession("fem-pinn-deepxde", args.models_dir / "mlruns_local")

    base_cfg = {
        "tv_final": data["tv_final"],
        "num_domain": args.num_domain,
        "num_test": args.num_test,
        "layers": layers,
        "lr": args.lr,
        "eta_min": args.eta_min,
        "check_every": args.check_every,
        "patience": args.patience,
        "n_obs_per_sample": args.n_obs_per_sample,
        "w_data": 1.0,
    }

    # ── Stage 1: data/physics loss-weight comparison ─────────────────────
    search_results = []
    if not args.skip_search:
        w_pde_list = [float(w) for w in args.pde_weights.split(",")]
        for w_pde in w_pde_list:
            cfg = dict(base_cfg, w_pde=w_pde, iterations=args.search_iters,
                       stage="weight_search")
            res = train_config(x_obs, y_obs, x_val, y_val, cfg, ml,
                               f"pinn_search_wpde_{w_pde:g}")
            search_results.append(
                {
                    "w_pde": w_pde,
                    "w_data": 1.0,
                    "iterations_max": args.search_iters,
                    "stopped_iteration": res["stopped_iteration"],
                    "best_iteration": res["best_iteration"],
                    "best_val_mse": res["best_val_mse"],
                    "train_time_s": round(res["train_time_s"], 1),
                    "mlflow_run_id": res["mlflow_run_id"],
                }
            )
            del res
        best_w_pde = min(search_results, key=lambda r: r["best_val_mse"])["w_pde"]
        print(f"[pinn] weight search selected w_pde={best_w_pde}")
    else:
        best_w_pde = args.w_pde
        print(f"[pinn] weight search skipped; using w_pde={best_w_pde}")

    # ── Stage 2: final training with the selected weights ────────────────
    cfg = dict(base_cfg, w_pde=best_w_pde, iterations=args.final_iters,
               stage="final")
    final = train_config(x_obs, y_obs, x_val, y_val, cfg, ml, "pinn_final")
    model = final["model"]

    # ── Evaluation on the untouched test split ───────────────────────────
    run = ml.start_run("pinn_final_eval")
    eval_run_id = ml.active_run_id()
    eval_result = evaluate_test(model, data, splits["test"])
    inference = measure_inference(model, data, splits["test"])
    physics = verify_physics(model, data, splits["test"])

    acceptance = {"criteria": f"R2 >= {ACCEPT_R2} e erro L2 relativo <= "
                              f"{ACCEPT_REL_L2:.0%} no teste, por variável "
                              "(validation-benchmarks.md não define critérios "
                              "de teste para este dataset; critério da Fase 2 "
                              "documentado aqui)"}
    all_pass = True
    for name in OUTPUT_NAMES:
        m = eval_result["per_variable_physical"][name]
        ok = m["r2"] >= ACCEPT_R2 and m["relative_l2"] <= ACCEPT_REL_L2
        acceptance[name] = {"passed": bool(ok), "r2": m["r2"],
                            "relative_l2": m["relative_l2"]}
        all_pass &= ok
    acceptance["all_passed"] = bool(all_pass)

    print("\n[pinn] ==== Test metrics (physical units) ====")
    for name in OUTPUT_NAMES:
        m = eval_result["per_variable_physical"][name]
        print(f"  {name:13s} R2={m['r2']:.4f} relL2={m['relative_l2']:.4f} "
              f"MAE={m['mae']:.4e} RMSE={m['rmse']:.4e} [{m['units']}]")
    agg = eval_result["aggregate_dimensionless"]
    print(f"  aggregate(dimensionless) R2={agg['r2']:.4f} "
          f"relL2={agg['relative_l2']:.4f}")
    print(f"  inference: {inference['t_inference_per_sample_ms_mean']:.2f} ms/sample "
          f"-> speedup {inference['speedup_vs_fem']:.0f}x vs FEM")
    print(f"  PDE residual (fresh pts): mean|r|={physics['pde_residual_mean_abs']:.3e}"
          f" rms={physics['pde_residual_rms']:.3e}")
    print(f"  drain BC: mean|P(0,Tv)|={physics['drain_bc_mean_abs_P']:.3e}")
    print(f"  acceptance: {'PASS' if all_pass else 'FAIL'}")

    if run is not None:
        flat = {}
        for name in OUTPUT_NAMES:
            for key, val in eval_result["per_variable_physical"][name].items():
                if isinstance(val, (int, float)):
                    flat[f"test_{key}_{name}"] = val
        flat.update({f"test_{k}_aggregate": v for k, v in agg.items()})
        flat.update({k: v for k, v in inference.items()
                     if isinstance(v, (int, float))})
        flat.update({k: v for k, v in physics.items()
                     if isinstance(v, (int, float))})
        ml.log_metrics(flat)
        ml.log_params({"w_pde_selected": best_w_pde,
                       "final_run_id": final["mlflow_run_id"] or "n/a"})

    # ── Artifacts: checkpoint, scalers, summary, figures ─────────────────
    ckpt_path = args.models_dir / "pinn_fem.pt"
    scalers = {
        "inputs": {
            "order": ["zeta"] + data["param_names"] + ["Tv"],
            "param_bounds": data["param_bounds"],
            "log_scale_params": data["log_scale_params"],
            "normalization": "min-max no espaço de amostragem LHS "
                             "(log10 para permeability e young_modulus)",
            "zeta": "z/H, H=1 m",
            "Tv": f"cv*t/H^2 in [0, {data['tv_final']}]; cv fechado em "
                  "physics_scales()",
        },
        "outputs": {
            "P": "pressure / p_init, p_init = alpha*M*P0/(M_oed+alpha^2*M)",
            "U": "uz / s_inf, s_inf = P0*H/M_oed",
            "V": "von_mises / P0",
        },
        "constants": {"P0": P0, "H": H, "MU_F": MU_F, "K_F": K_F, "K_S": K_S,
                      "tv_final": data["tv_final"]},
    }
    torch.save(
        {
            "net_state_dict": model.net.state_dict(),
            "layers": layers,
            "activation": "tanh",
            "initializer": "Glorot normal",
            "scalers": scalers,
            "w_pde": best_w_pde,
            "w_data": 1.0,
            "deepxde_version": dde.__version__,
            "torch_version": torch.__version__,
            "seed": SEED,
        },
        ckpt_path,
    )
    scalers_path = args.models_dir / "pinn_fem_scalers.json"
    with open(scalers_path, "w") as f:
        json.dump(scalers, f, indent=2, ensure_ascii=False)

    figures = [
        plot_losses(final, args.figures_dir),
        plot_pred_vs_true(eval_result, data, splits["test"], args.figures_dir),
        plot_example_profiles(model, data, splits["test"], args.figures_dir),
    ]
    if search_results:
        figures.append(plot_weight_search(search_results, args.figures_dir))

    summary = {
        "model_type": "PINN (DeepXDE) -- Biot 1D consolidation, parametric",
        "library": f"deepxde {dde.__version__} (backend pytorch "
                   f"{torch.__version__})",
        "formulation": {
            "pde": "dP/dTv = d2P/dzeta2 (adimensional; Biot -> difusao, ver "
                   "docstring)",
            "inputs": scalers["inputs"]["order"],
            "outputs": ["P (fisica)", "U = uz/s_inf (dados)",
                        "V = von_mises/P0 (dados)"],
            "physics_head": "pressure",
            "data_driven_heads": ["displacement", "von_mises"],
        },
        "architecture": {
            "layers": layers,
            "activation": "tanh",
            "initializer": "Glorot normal",
            "trainable_parameters": int(
                sum(p.numel() for p in model.net.parameters() if p.requires_grad)
            ),
        },
        "data": {
            "h5": str(args.h5),
            "split": "metadata.json['splits'] 350/75/75 (seed 42)",
            "n_obs_points_train": int(len(x_obs)),
            "n_obs_per_sample": args.n_obs_per_sample,
            "num_domain_collocation": args.num_domain,
            "num_test_collocation": args.num_test,
        },
        "weight_search": search_results,
        "selected_weights": {"w_pde": best_w_pde, "w_data": 1.0},
        "final_training": {
            "optimizer": "adam",
            "lr": args.lr,
            "lr_schedule": f"cosine annealing (T_max={args.final_iters}, "
                           f"eta_min={args.eta_min})",
            "iterations_max": args.final_iters,
            "stopped_iteration": final["stopped_iteration"],
            "best_iteration": final["best_iteration"],
            "best_val_mse": final["best_val_mse"],
            "early_stopping": f"ValidationEarlyStopping(dde.callbacks."
                              f"EarlyStopping), patience={args.patience} "
                              f"checks de validacao (1 check a cada "
                              f"{args.check_every} iteracoes)",
            "train_time_s": round(final["train_time_s"], 1),
        },
        "test_metrics": {
            "aggregate_dimensionless": eval_result["aggregate_dimensionless"],
            "per_variable_physical": eval_result["per_variable_physical"],
        },
        "inference": inference,
        "fem_dataset_mean_wall_time_s": data["fem_wall_time_mean_s"],
        "physics_verification": physics,
        "acceptance": acceptance,
        "mlflow": {
            "enabled": ml.enabled,
            "tracking_uri": ml.tracking_uri,
            "fallback_used": ml.fallback_used,
            "error": ml.error,
            "experiment": "fem-pinn-deepxde",
            "final_run_id": final["mlflow_run_id"],
            "eval_run_id": eval_run_id,
        },
        "artifacts": {
            "checkpoint": str(ckpt_path),
            "scalers": str(scalers_path),
            "figures": [str(p) for p in figures],
        },
        "smoke": bool(args.smoke),
        "seed": SEED,
        "created_at": datetime.now(UTC).isoformat(),
    }
    summary_path = args.models_dir / "pinn_fem_summary.json"
    with open(summary_path, "w") as f:
        json.dump(summary, f, indent=2, ensure_ascii=False)

    for path in [summary_path, scalers_path, ckpt_path, *figures]:
        ml.log_artifact(path)
    ml.end_run()

    print(f"\n[pinn] checkpoint: {ckpt_path}")
    print(f"[pinn] summary:    {summary_path}")
    print(f"[pinn] figures:    {args.figures_dir}")


if __name__ == "__main__":
    main()
