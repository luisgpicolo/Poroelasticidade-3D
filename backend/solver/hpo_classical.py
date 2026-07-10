#!/usr/bin/env python3
"""Optuna HPO + final training of classical surrogates (GP, MLP, RF) on FEM data.

Trains the three classical surrogate families of the project (Gaussian Process,
MLP neural network, Random Forest) on the real FEniCSx FEM dataset
(``data/training/fem/training_data.h5``, 500 samples, zero failures) with
Optuna/TPE hyperparameter optimization, and evaluates them on two tasks:

1. **Scalars** -- per-sample engineering targets
   ``[settlement, max_pressure, t90]`` (dataset targets_* datasets).
2. **Reduced fields** -- per output variable (pressure, displacement,
   von Mises), the models predict the first ``N_PCA = 8`` PCA coefficients of
   the flattened (50 x 33) space-time field; fields are reconstructed with the
   PCA inverse transform so that field metrics are directly comparable with
   FNO/PINN surrogates.

Modeling decisions (documented per project requirements)
--------------------------------------------------------
- **Split**: the official deterministic 70/15/15 split (350/75/75) stored in
  ``metadata.json['splits']`` (seed 42) is used verbatim.  Final models are
  trained on the *train* partition only, selected by *validation* objective,
  and evaluated exactly once on the *test* partition (no train+val refit).
- **Features**: serving order ``[k, E, alpha, phi, nu]`` (same as
  ``surrogate_model.FEATURE_NAMES``); ``k`` and ``E`` are mapped to log10
  (they are LHS-sampled in log space), then standardized with a
  ``StandardScaler`` fit on the train partition.
- **Scalar targets**: modeled as ``log10(y)`` (all three targets are strictly
  positive and span 1.5 (max_pressure) to 5 (t90) decades).  All reported
  metrics are computed in the ORIGINAL physical units after inverting the
  transform.
- **HPO objective (scalars)**: mean over the 3 targets of the validation RMSE
  of the log10 targets normalized by the train-partition std of the log10
  target (an aggregated, scale-free validation RMSE).
- **Field reduction**: PCA with 8 components per variable, fit on the train
  partition of the flattened float64 fields.  NOTE: because every sample is
  integrated up to T = 2.0 * H^2 / cv with the same 50 uniform dimensionless
  steps, the space-time fields collapse onto a 1-2 mode family
  (amplitude x universal consolidation shape); the PCA-8 reconstruction error
  is at the float32 storage precision (relative L2 ~ 3e-8).  The measured
  reconstruction floor is reported alongside the model metrics.
- **Field targets**: raw PCA coefficients scaled by ONE global factor per
  variable (the train std of the first coefficient).  Because the PCA basis is
  orthonormal, the field L2 error equals the coefficient L2 error, so raw
  (globally scaled) coefficients are the correct target weighting for
  reconstruction accuracy.  GP field models use ``normalize_y=False`` for the
  same reason (per-output normalization would amplify float32-noise
  components in the shared-kernel likelihood).
- **HPO objective (fields)**: mean over the 3 variables of the relative L2
  error of the reconstructed validation fields (a normalized aggregated
  validation RMSE).
- **GP kernel**: ConstantKernel * Matern(nu=2.5, fixed per project standard)
  + WhiteKernel; HPO over length-scale init, anisotropy, alpha (jitter),
  WhiteKernel noise init and n_restarts_optimizer.  The scalar GPs are saved
  ready for ``predict(X, return_std=True)`` (stage-2 UQ); their outputs (and
  stds) live in log10-target space.
- **Acceptance criteria**: docs/data-science/validation-benchmarks.md defines
  criteria only for FEM/FNO/PINN vs analytical benchmarks; for the classical
  surrogates we therefore adopt and document: R^2 >= 0.90 and relative L2
  error <= 10% on the test set, per output variable.
- **Seeds**: 42 everywhere (Optuna TPESampler, sklearn estimators, PCA).
- **FEM speedup baseline**: mean of ``sample_wall_time_s`` measured during
  dataset generation (stored per sample in training_data.h5), cited as
  'FEM [4,4,32], 50 passos, 1 processo'.

Outputs
-------
- ``data/models/fem/{gp,mlp,rf}_{scalars,fields}.joblib`` -- self-contained
  bundles (dict with scaler, transforms, PCA objects and fitted estimators).
- ``data/models/fem/{gp,mlp,rf}_summary.json`` -- final hyperparameters,
  metrics, timings and MLflow run ids.
- ``resultados/ml/classicos/*.png`` + ``metricas_classicos.json`` -- standard
  TCC figures (pt-BR labels): predicted vs actual per target/model and RF
  feature importances.
- MLflow experiment ``classical_fem`` (HPO studies with nested trial runs +
  one final run per model family).

Running (inside the poro3d-train container, repo mounted at /repo)
------------------------------------------------------------------
    docker run --rm --network <net> -v <repo>:/repo -w /repo \
        -e OMP_NUM_THREADS=2 -e MKL_NUM_THREADS=2 \
        -e MLFLOW_TRACKING_URI=http://mlflow:5000 \
        -e MLFLOW_S3_ENDPOINT_URL=http://minio:9000 \
        -e AWS_ACCESS_KEY_ID=minioadmin -e AWS_SECRET_ACCESS_KEY=minioadmin \
        poro3d-train python backend/solver/hpo_classical.py --n-trials 25
"""

from __future__ import annotations

import argparse
import json
import os
import time
import warnings
from pathlib import Path

import joblib
import matplotlib
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]

SEED = 42
N_PCA = 8
FIELD_SHAPE = (50, 33)

# Serving feature order used across the project (surrogate_model.FEATURE_NAMES
# and analytics adapters DEFAULT_PARAM_ORDER).
FEATURE_ORDER = ["permeability", "young_modulus", "biot_coefficient",
                 "porosity", "poisson_ratio"]
LOG10_FEATURES = ("permeability", "young_modulus")

SCALAR_TARGETS = ("settlement", "max_pressure", "t90")
SCALAR_DATASETS = {"settlement": "targets_settlement",
                   "max_pressure": "targets_max_pressure",
                   "t90": "targets_t90"}
FIELD_VARS = ("pressure", "displacement", "von_mises")
FIELD_DATASETS = {"pressure": "pressure_fields",
                  "displacement": "displacement_fields",
                  "von_mises": "von_mises_fields"}

MODEL_NAMES = ("gp", "mlp", "rf")
MODEL_LABELS_PT = {"gp": "Processo Gaussiano",
                   "mlp": "Rede Neural MLP",
                   "rf": "Floresta Aleatória"}
TARGET_LABELS_PT = {"settlement": "Recalque máximo $|u_z|$ [m]",
                    "max_pressure": "Pressão de poro máxima [Pa]",
                    "t90": "$t_{90}$ [s]"}
FIELD_LABELS_PT = {"pressure": "Pressão de poro [Pa]",
                   "displacement": "Deslocamento $u_z$ [m]",
                   "von_mises": "Tensão de von Mises [Pa]"}
FEATURE_LABELS_PT = ["$\\log_{10} k$", "$\\log_{10} E$", "$\\alpha$",
                     "$\\varphi$", "$\\nu$"]

ACCEPTANCE = {"r2_min": 0.90, "rel_l2_max": 0.10,
              "source": ("docs/data-science/validation-benchmarks.md has no "
                         "criteria for classical surrogates on the FEM "
                         "dataset; adopted per task instruction: R2 >= 0.90 "
                         "and relative L2 <= 10% on test, per output "
                         "variable.")}


# ---------------------------------------------------------------------------
# Data loading and preprocessing
# ---------------------------------------------------------------------------
def load_dataset(data_dir: Path) -> dict:
    """Load parameters, scalar targets, fields and the official split."""
    import h5py

    h5_path = data_dir / "training_data.h5"
    with h5py.File(h5_path, "r") as f:
        param_names = [str(n) for n in np.asarray(f.attrs["param_names"])]
        params = f["parameters"][:]
        scalars = {t: f[SCALAR_DATASETS[t]][:].astype(np.float64)
                   for t in SCALAR_TARGETS}
        fields = {v: f[FIELD_DATASETS[v]][:].astype(np.float64)
                  for v in FIELD_VARS}
        wall = f["sample_wall_time_s"][:]

    with open(data_dir / "metadata.json") as fh:
        meta = json.load(fh)
    splits = {k: np.asarray(v, dtype=int) for k, v in meta["splits"].items()}

    # Permute parameter columns from generator order into serving order
    col = [param_names.index(name) for name in FEATURE_ORDER]
    x_raw = params[:, col]

    y = np.column_stack([scalars[t] for t in SCALAR_TARGETS])
    if not (np.all(np.isfinite(x_raw)) and np.all(np.isfinite(y))):
        raise ValueError("Non-finite parameters/targets in the FEM dataset")
    if np.any(y <= 0):
        raise ValueError("Scalar targets must be strictly positive for log10")
    for v, arr in fields.items():
        if not np.all(np.isfinite(arr)):
            raise ValueError(f"Non-finite values in field '{v}'")

    fem_baseline_s = float(np.mean(wall[np.isfinite(wall)]))
    return {"x_raw": x_raw, "y": y, "fields": fields, "splits": splits,
            "fem_baseline_s": fem_baseline_s,
            "fem_baseline_source": (
                "mean of sample_wall_time_s over 500 samples in "
                "training_data.h5 -- FEM [4,4,32], 50 passos, 1 processo")}


def apply_feature_transform(x_raw: np.ndarray) -> np.ndarray:
    """log10 on the log-scale-sampled features (k, E), passthrough otherwise."""
    x = x_raw.copy()
    for name in LOG10_FEATURES:
        j = FEATURE_ORDER.index(name)
        x[:, j] = np.log10(x[:, j])
    return x


def build_context(data: dict) -> dict:
    """Assemble scaled features, log targets, PCA reductions per split."""
    from sklearn.decomposition import PCA
    from sklearn.preprocessing import StandardScaler

    idx = data["splits"]
    tr, va, te = idx["train"], idx["validation"], idx["test"]

    x_all = apply_feature_transform(data["x_raw"])
    scaler_x = StandardScaler().fit(x_all[tr])
    xs = {"train": scaler_x.transform(x_all[tr]),
          "val": scaler_x.transform(x_all[va]),
          "test": scaler_x.transform(x_all[te])}

    y_log_all = np.log10(data["y"])
    y_log = {"train": y_log_all[tr], "val": y_log_all[va],
             "test": y_log_all[te]}
    y_orig = {"train": data["y"][tr], "val": data["y"][va],
              "test": data["y"][te]}
    y_log_std = y_log["train"].std(axis=0)

    pca, coef, coef_scale, fields_split, pca_floor = {}, {}, {}, {}, {}
    for v in FIELD_VARS:
        flat = data["fields"][v].reshape(len(data["fields"][v]), -1)
        p = PCA(n_components=N_PCA, svd_solver="full", random_state=SEED)
        p.fit(flat[tr])
        pca[v] = p
        coef[v] = {"train": p.transform(flat[tr]),
                   "val": p.transform(flat[va]),
                   "test": p.transform(flat[te])}
        coef_scale[v] = float(coef[v]["train"][:, 0].std())
        fields_split[v] = {"train": flat[tr], "val": flat[va],
                           "test": flat[te]}
        rec = p.inverse_transform(coef[v]["test"])
        pca_floor[v] = float(np.linalg.norm(rec - flat[te])
                             / np.linalg.norm(flat[te]))

    return {"scaler_x": scaler_x, "xs": xs,
            "y_log": y_log, "y_orig": y_orig, "y_log_std": y_log_std,
            "pca": pca, "coef": coef, "coef_scale": coef_scale,
            "fields": fields_split, "pca_floor": pca_floor,
            "n": {"train": len(tr), "val": len(va), "test": len(te)},
            "fem_baseline_s": data["fem_baseline_s"],
            "fem_baseline_source": data["fem_baseline_source"]}


# ---------------------------------------------------------------------------
# Estimator builders + hyperparameter spaces
# ---------------------------------------------------------------------------
def suggest_hyperparams(model_name: str, trial) -> dict:
    """Optuna search spaces for the three model families."""
    if model_name == "gp":
        return {
            "anisotropic": trial.suggest_categorical("anisotropic",
                                                     [True, False]),
            "length_scale_init": trial.suggest_float("length_scale_init",
                                                     0.1, 10.0, log=True),
            "alpha": trial.suggest_float("alpha", 1e-12, 1e-6, log=True),
            "noise_init": trial.suggest_float("noise_init", 1e-8, 1e-2,
                                              log=True),
            "n_restarts": trial.suggest_int("n_restarts", 0, 8),
        }
    if model_name == "mlp":
        return {
            "hidden": trial.suggest_categorical(
                "hidden", ["64", "128", "64-64", "128-64", "128-64-32",
                           "256-128"]),
            "activation": trial.suggest_categorical("activation",
                                                    ["relu", "tanh"]),
            "learning_rate_init": trial.suggest_float("learning_rate_init",
                                                      3e-4, 1e-2, log=True),
            "alpha_l2": trial.suggest_float("alpha_l2", 1e-7, 1e-2, log=True),
            "batch_size": trial.suggest_categorical("batch_size",
                                                    [16, 32, 64]),
        }
    if model_name == "rf":
        return {
            "n_estimators": trial.suggest_int("n_estimators", 100, 600,
                                              step=50),
            "max_depth": trial.suggest_int("max_depth", 5, 32),
            "min_samples_leaf": trial.suggest_int("min_samples_leaf", 1, 8),
            "max_features": trial.suggest_categorical(
                "max_features", ["sqrt", "0.5", "0.8", "1.0"]),
        }
    raise ValueError(f"unknown model {model_name}")


def build_gp(hp: dict, n_features: int, normalize_y: bool):
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.gaussian_process.kernels import (
        ConstantKernel,
        Matern,
        WhiteKernel,
    )

    ls = (np.full(n_features, hp["length_scale_init"])
          if hp["anisotropic"] else hp["length_scale_init"])
    kernel = (ConstantKernel(1.0, (1e-3, 1e3))
              * Matern(length_scale=ls, length_scale_bounds=(1e-3, 1e3),
                       nu=2.5)
              + WhiteKernel(noise_level=hp["noise_init"],
                            noise_level_bounds=(1e-12, 1e1)))
    return GaussianProcessRegressor(
        kernel=kernel, alpha=hp["alpha"],
        n_restarts_optimizer=hp["n_restarts"],
        normalize_y=normalize_y, random_state=SEED)


def build_mlp(hp: dict):
    from sklearn.neural_network import MLPRegressor

    hidden = tuple(int(h) for h in hp["hidden"].split("-"))
    return MLPRegressor(
        hidden_layer_sizes=hidden, activation=hp["activation"],
        solver="adam", alpha=hp["alpha_l2"], batch_size=hp["batch_size"],
        learning_rate_init=hp["learning_rate_init"], max_iter=4000,
        early_stopping=True, validation_fraction=0.15, n_iter_no_change=30,
        random_state=SEED)


def build_rf(hp: dict):
    from sklearn.ensemble import RandomForestRegressor

    mf = hp["max_features"]
    max_features = mf if mf == "sqrt" else float(mf)
    return RandomForestRegressor(
        n_estimators=hp["n_estimators"], max_depth=hp["max_depth"],
        min_samples_leaf=hp["min_samples_leaf"], max_features=max_features,
        random_state=SEED, n_jobs=2)


# ---------------------------------------------------------------------------
# Fit + predict for the two tasks
# ---------------------------------------------------------------------------
def fit_scalar_models(model_name: str, hp: dict, ctx: dict) -> dict:
    """Fit on train, return fitted artifacts for the scalar task.

    GP trains per target on log10(y) with normalize_y=True (return_std ready);
    MLP trains on z-scored log10(y); RF trains on raw log10(y).
    """
    from sklearn.preprocessing import StandardScaler

    x_tr, y_tr = ctx["xs"]["train"], ctx["y_log"]["train"]
    if model_name == "gp":
        models = {}
        for j, t in enumerate(SCALAR_TARGETS):
            gp = build_gp(hp, x_tr.shape[1], normalize_y=True)
            gp.fit(x_tr, y_tr[:, j])
            models[t] = gp
        return {"models": models, "scaler_y": None}
    if model_name == "mlp":
        scaler_y = StandardScaler().fit(y_tr)
        mlp = build_mlp(hp)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            mlp.fit(x_tr, scaler_y.transform(y_tr))
        return {"models": {"mlp": mlp}, "scaler_y": scaler_y}
    rf = build_rf(hp)
    rf.fit(x_tr, y_tr)
    return {"models": {"rf": rf}, "scaler_y": None}


def predict_scalars_log(model_name: str, fitted: dict,
                        x_scaled: np.ndarray) -> np.ndarray:
    """Predict log10 targets, shape (n, 3)."""
    if model_name == "gp":
        cols = [fitted["models"][t].predict(x_scaled)
                for t in SCALAR_TARGETS]
        return np.column_stack(cols)
    if model_name == "mlp":
        pred_s = fitted["models"]["mlp"].predict(x_scaled)
        return fitted["scaler_y"].inverse_transform(pred_s)
    return fitted["models"]["rf"].predict(x_scaled)


def fit_field_models(model_name: str, hp: dict, ctx: dict) -> dict:
    """Fit one multi-output estimator per field variable on scaled PCA coefs."""
    x_tr = ctx["xs"]["train"]
    models = {}
    for v in FIELD_VARS:
        c_tr = ctx["coef"][v]["train"] / ctx["coef_scale"][v]
        if model_name == "gp":
            est = build_gp(hp, x_tr.shape[1], normalize_y=False)
        elif model_name == "mlp":
            est = build_mlp(hp)
        else:
            est = build_rf(hp)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            est.fit(x_tr, c_tr)
        models[v] = est
    return {"models": models}


def predict_fields_flat(fitted: dict, ctx: dict,
                        x_scaled: np.ndarray) -> dict:
    """Predict reconstructed flattened fields per variable."""
    out = {}
    for v in FIELD_VARS:
        coef = fitted["models"][v].predict(x_scaled) * ctx["coef_scale"][v]
        out[v] = ctx["pca"][v].inverse_transform(coef)
    return out


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------
def regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """R2, relative L2, MAE, RMSE on flattened arrays (original units)."""
    from sklearn.metrics import mean_absolute_error, r2_score

    yt, yp = y_true.ravel(), y_pred.ravel()
    return {
        "r2": float(r2_score(yt, yp)),
        "rel_l2": float(np.linalg.norm(yp - yt) / np.linalg.norm(yt)),
        "mae": float(mean_absolute_error(yt, yp)),
        "rmse": float(np.sqrt(np.mean((yp - yt) ** 2))),
    }


def scalar_objective(model_name: str, fitted: dict, ctx: dict) -> float:
    """Aggregated validation RMSE: mean over targets of RMSE(log10)/std_train."""
    pred = predict_scalars_log(model_name, fitted, ctx["xs"]["val"])
    err = pred - ctx["y_log"]["val"]
    rmse_per_target = np.sqrt(np.mean(err ** 2, axis=0))
    return float(np.mean(rmse_per_target / ctx["y_log_std"]))


def field_objective(fitted: dict, ctx: dict) -> float:
    """Aggregated validation RMSE: mean over variables of field relative L2."""
    pred = predict_fields_flat(fitted, ctx, ctx["xs"]["val"])
    rels = [np.linalg.norm(pred[v] - ctx["fields"][v]["val"])
            / np.linalg.norm(ctx["fields"][v]["val"]) for v in FIELD_VARS]
    return float(np.mean(rels))


def evaluate_scalars(model_name: str, fitted: dict, ctx: dict,
                     split: str) -> dict:
    pred_log = predict_scalars_log(model_name, fitted, ctx["xs"][split])
    pred = 10.0 ** pred_log
    true = ctx["y_orig"][split]
    per_target = {t: regression_metrics(true[:, j], pred[:, j])
                  for j, t in enumerate(SCALAR_TARGETS)}
    aggregate = {m: float(np.mean([per_target[t][m] for t in SCALAR_TARGETS]))
                 for m in ("r2", "rel_l2", "mae", "rmse")}
    aggregate["note"] = ("aggregate = unweighted mean over targets; MAE/RMSE "
                         "aggregates mix physical units (m, Pa, s)")
    return {"per_target": per_target, "aggregate": aggregate,
            "predictions": pred.tolist() if split == "test" else None}


def evaluate_fields(fitted: dict, ctx: dict, split: str) -> dict:
    pred = predict_fields_flat(fitted, ctx, ctx["xs"][split])
    per_var = {}
    for v in FIELD_VARS:
        true = ctx["fields"][v][split]
        m = regression_metrics(true, pred[v])
        per_sample = (np.linalg.norm(pred[v] - true, axis=1)
                      / np.linalg.norm(true, axis=1))
        m["rel_l2_per_sample_mean"] = float(per_sample.mean())
        m["rel_l2_per_sample_max"] = float(per_sample.max())
        m["pca_reconstruction_floor_rel_l2_test"] = ctx["pca_floor"][v]
        per_var[v] = m
    aggregate = {m: float(np.mean([per_var[v][m] for v in FIELD_VARS]))
                 for m in ("r2", "rel_l2", "mae", "rmse")}
    aggregate["note"] = ("aggregate = unweighted mean over field variables; "
                         "MAE/RMSE aggregates mix physical units (Pa, m, Pa)")
    return {"per_variable": per_var, "aggregate": aggregate}


# ---------------------------------------------------------------------------
# Inference timing
# ---------------------------------------------------------------------------
def _time_fn(fn, n_repeat: int) -> float:
    """Median wall time of fn() over n_repeat calls (5 warmup), seconds."""
    for _ in range(5):
        fn()
    times = []
    for _ in range(n_repeat):
        t0 = time.perf_counter()
        fn()
        times.append(time.perf_counter() - t0)
    return float(np.median(times))


def measure_timing(model_name: str, fitted_sc: dict, fitted_fl: dict,
                   ctx: dict, x_test_raw: np.ndarray) -> dict:
    """Per-sample inference time (full pipeline incl. preprocessing)."""
    scaler = ctx["scaler_x"]
    x1, xb = x_test_raw[:1], x_test_raw

    def scalars_one():
        xs = scaler.transform(apply_feature_transform(x1))
        10.0 ** predict_scalars_log(model_name, fitted_sc, xs)

    def scalars_batch():
        xs = scaler.transform(apply_feature_transform(xb))
        10.0 ** predict_scalars_log(model_name, fitted_sc, xs)

    def fields_one():
        xs = scaler.transform(apply_feature_transform(x1))
        predict_fields_flat(fitted_fl, ctx, xs)

    def fields_batch():
        xs = scaler.transform(apply_feature_transform(xb))
        predict_fields_flat(fitted_fl, ctx, xs)

    t_sc_one = _time_fn(scalars_one, 50)
    t_sc_batch = _time_fn(scalars_batch, 20) / len(xb)
    t_fl_one = _time_fn(fields_one, 50)
    t_fl_batch = _time_fn(fields_batch, 20) / len(xb)
    base = ctx["fem_baseline_s"]
    return {
        "single_sample_ms": {"scalars": t_sc_one * 1e3,
                             "fields": t_fl_one * 1e3},
        "batch_per_sample_ms": {"scalars": t_sc_batch * 1e3,
                                "fields": t_fl_batch * 1e3,
                                "batch_size": len(xb)},
        "fem_baseline_s_per_sample": base,
        "fem_baseline_source": ctx["fem_baseline_source"],
        "speedup_vs_fem_single": {"scalars": base / t_sc_one,
                                  "fields": base / t_fl_one},
        "speedup_vs_fem_batch": {"scalars": base / t_sc_batch,
                                 "fields": base / t_fl_batch},
    }


# ---------------------------------------------------------------------------
# MLflow helpers
# ---------------------------------------------------------------------------
def setup_mlflow(experiment: str) -> tuple:
    """Return (mlflow_module_or_None, tracking_note)."""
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
    except Exception as exc:  # noqa: BLE001 -- degrade to local file store
        fallback = f"file:{REPO_ROOT / 'mlruns'}"
        try:
            mlflow.set_tracking_uri(fallback)
            mlflow.set_experiment(experiment)
            return mlflow, (f"server unreachable ({exc}); local fallback "
                            f"{fallback}")
        except Exception as exc2:  # noqa: BLE001
            return None, f"mlflow disabled: {exc} / {exc2}"


def run_study(model_name: str, task: str, ctx: dict, n_trials: int,
              mlflow_mod) -> tuple:
    """Run one Optuna study; returns (study, parent_run_id)."""
    import optuna

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    sampler = optuna.samplers.TPESampler(seed=SEED)
    study = optuna.create_study(direction="minimize", sampler=sampler,
                                study_name=f"{model_name}_{task}")
    parent_id = None
    parent_cm = None
    if mlflow_mod is not None:
        parent_cm = mlflow_mod.start_run(run_name=f"hpo_{model_name}_{task}")
        parent_id = parent_cm.info.run_id
        mlflow_mod.log_params({"model": model_name, "task": task,
                               "sampler": "TPE", "seed": SEED,
                               "n_trials": n_trials,
                               "objective": ("agg. validation RMSE "
                                             "(normalized)")})

    def objective(trial):
        hp = suggest_hyperparams(model_name, trial)
        t0 = time.time()
        if task == "scalars":
            fitted = fit_scalar_models(model_name, hp, ctx)
            value = scalar_objective(model_name, fitted, ctx)
        else:
            fitted = fit_field_models(model_name, hp, ctx)
            value = field_objective(fitted, ctx)
        fit_s = time.time() - t0
        if mlflow_mod is not None:
            try:
                with mlflow_mod.start_run(
                        run_name=f"trial_{trial.number:03d}", nested=True):
                    mlflow_mod.log_params(hp)
                    mlflow_mod.log_metric("val_objective", value)
                    mlflow_mod.log_metric("fit_seconds", fit_s)
            except Exception as exc:  # noqa: BLE001 -- tracking must not kill HPO
                print(f"    [mlflow] trial logging failed: {exc}", flush=True)
        print(f"  [{model_name}/{task}] trial {trial.number:02d} "
              f"value={value:.6e} ({fit_s:.1f}s)", flush=True)
        return value

    study.optimize(objective, n_trials=n_trials)
    if mlflow_mod is not None:
        try:
            mlflow_mod.log_metric("best_val_objective", study.best_value)
            mlflow_mod.log_params(
                {f"best_{k}": v for k, v in study.best_params.items()})
        finally:
            mlflow_mod.end_run()
    print(f"[{model_name}/{task}] best value={study.best_value:.6e} "
          f"params={study.best_params}", flush=True)
    return study, parent_id


# ---------------------------------------------------------------------------
# Plots (pt-BR labels, TCC standard)
# ---------------------------------------------------------------------------
def plot_scalar_parity(results: dict, ctx: dict, out_dir: Path) -> None:
    import matplotlib.pyplot as plt

    true = ctx["y_orig"]["test"]
    fig, axes = plt.subplots(3, 3, figsize=(13, 12))
    for i, mname in enumerate(MODEL_NAMES):
        pred = np.asarray(results[mname]["scalars_test"]["predictions"])
        for j, t in enumerate(SCALAR_TARGETS):
            ax = axes[i, j]
            yt, yp = true[:, j], pred[:, j]
            lo = min(yt.min(), yp.min()) * 0.8
            hi = max(yt.max(), yp.max()) * 1.25
            ax.loglog([lo, hi], [lo, hi], "k--", lw=1, label="Identidade")
            ax.loglog(yt, yp, "o", ms=4, alpha=0.65, color="#1f77b4")
            m = results[mname]["scalars_test"]["per_target"][t]
            ax.set_title(f"{MODEL_LABELS_PT[mname]}\n"
                         f"$R^2$ = {m['r2']:.4f} | "
                         f"L2 rel = {100 * m['rel_l2']:.2f}%", fontsize=10)
            ax.set_xlabel(f"Real — {TARGET_LABELS_PT[t]}", fontsize=9)
            ax.set_ylabel(f"Predito — {TARGET_LABELS_PT[t]}", fontsize=9)
            ax.grid(True, which="both", alpha=0.3)
            if i == 0 and j == 0:
                ax.legend(fontsize=8)
    fig.suptitle("Modelos clássicos — Predito vs. Real (escalares, "
                 "conjunto de teste, n=75)", fontsize=13)
    fig.tight_layout(rect=(0, 0, 1, 0.97))
    fig.savefig(out_dir / "predito_vs_real_escalares.png", dpi=150)
    plt.close(fig)


def plot_field_parity(results: dict, field_preds: dict, ctx: dict,
                      out_dir: Path) -> None:
    import matplotlib.pyplot as plt

    rng = np.random.default_rng(SEED)
    fig, axes = plt.subplots(3, 3, figsize=(13, 12))
    for i, mname in enumerate(MODEL_NAMES):
        for j, v in enumerate(FIELD_VARS):
            ax = axes[i, j]
            yt = ctx["fields"][v]["test"].ravel()
            yp = field_preds[mname][v].ravel()
            sel = rng.choice(yt.size, size=min(3000, yt.size), replace=False)
            lo, hi = yt.min(), yt.max()
            pad = 0.05 * (hi - lo)
            ax.plot([lo - pad, hi + pad], [lo - pad, hi + pad], "k--", lw=1,
                    label="Identidade")
            ax.plot(yt[sel], yp[sel], "o", ms=2.5, alpha=0.4,
                    color="#d62728")
            m = results[mname]["fields_test"]["per_variable"][v]
            ax.set_title(f"{MODEL_LABELS_PT[mname]}\n"
                         f"$R^2$ = {m['r2']:.4f} | "
                         f"L2 rel = {100 * m['rel_l2']:.2f}%", fontsize=10)
            ax.set_xlabel(f"Real — {FIELD_LABELS_PT[v]}", fontsize=9)
            ax.set_ylabel(f"Predito — {FIELD_LABELS_PT[v]}", fontsize=9)
            ax.grid(True, alpha=0.3)
            ax.ticklabel_format(style="sci", scilimits=(-2, 3))
            if i == 0 and j == 0:
                ax.legend(fontsize=8)
    fig.suptitle("Modelos clássicos — Predito vs. Real (campos reconstruídos "
                 "via PCA-8, teste, 3000 pontos amostrados)", fontsize=13)
    fig.tight_layout(rect=(0, 0, 1, 0.97))
    fig.savefig(out_dir / "predito_vs_real_campos.png", dpi=150)
    plt.close(fig)


def plot_rf_importances(fitted_sc: dict, fitted_fl: dict,
                        out_dir: Path) -> None:
    import matplotlib.pyplot as plt

    panels = [("Escalares (recalque, pressão máx., $t_{90}$)",
               fitted_sc["models"]["rf"].feature_importances_)]
    panels += [(FIELD_LABELS_PT[v],
                fitted_fl["models"][v].feature_importances_)
               for v in FIELD_VARS]
    fig, axes = plt.subplots(1, 4, figsize=(16, 4), sharey=True)
    xpos = np.arange(len(FEATURE_ORDER))
    for ax, (title, imp) in zip(axes, panels):
        ax.bar(xpos, imp, color="#2ca02c", alpha=0.85)
        ax.set_xticks(xpos)
        ax.set_xticklabels(FEATURE_LABELS_PT, fontsize=11)
        ax.set_title(title, fontsize=10)
        ax.grid(True, axis="y", alpha=0.3)
    axes[0].set_ylabel("Importância relativa (redução de impureza)",
                       fontsize=10)
    fig.suptitle("Floresta Aleatória — importância das variáveis de entrada "
                 "(features padronizadas)", fontsize=13)
    fig.tight_layout(rect=(0, 0, 1, 0.93))
    fig.savefig(out_dir / "importancias_rf.png", dpi=150)
    plt.close(fig)


# ---------------------------------------------------------------------------
# Main pipeline
# ---------------------------------------------------------------------------
def check_acceptance(scalars_test: dict, fields_test: dict) -> dict:
    out = {"criteria": ACCEPTANCE, "per_output": {}, "all_passed": True}
    for t, m in scalars_test["per_target"].items():
        ok = (m["r2"] >= ACCEPTANCE["r2_min"]
              and m["rel_l2"] <= ACCEPTANCE["rel_l2_max"])
        out["per_output"][f"scalar_{t}"] = ok
        out["all_passed"] &= ok
    for v, m in fields_test["per_variable"].items():
        ok = (m["r2"] >= ACCEPTANCE["r2_min"]
              and m["rel_l2"] <= ACCEPTANCE["rel_l2_max"])
        out["per_output"][f"field_{v}"] = ok
        out["all_passed"] &= ok
    out["all_passed"] = bool(out["all_passed"])
    return out


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Optuna HPO for classical surrogates on the FEM dataset")
    parser.add_argument("--data-dir", default=str(
        REPO_ROOT / "data" / "training" / "fem"))
    parser.add_argument("--output-dir", default=str(
        REPO_ROOT / "data" / "models" / "fem"))
    parser.add_argument("--results-dir", default=str(
        REPO_ROOT / "resultados" / "ml" / "classicos"))
    parser.add_argument("--n-trials", type=int, default=25)
    parser.add_argument("--experiment", default="classical_fem")
    parser.add_argument("--models", default="gp,mlp,rf",
                        help="comma-separated subset of gp,mlp,rf")
    args = parser.parse_args()

    matplotlib.use("Agg")
    np.random.seed(SEED)

    out_dir = Path(args.output_dir)
    res_dir = Path(args.results_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    res_dir.mkdir(parents=True, exist_ok=True)

    print(f"[hpo] loading dataset from {args.data_dir}", flush=True)
    data = load_dataset(Path(args.data_dir))
    ctx = build_context(data)
    print(f"[hpo] split sizes: {ctx['n']} | FEM baseline "
          f"{ctx['fem_baseline_s']:.3f} s/sample", flush=True)
    print(f"[hpo] PCA-{N_PCA} reconstruction floor (test rel L2): "
          f"{ctx['pca_floor']}", flush=True)

    mlflow_mod, mlflow_note = setup_mlflow(args.experiment)
    print(f"[hpo] MLflow: {mlflow_note}", flush=True)

    idx_test = data["splits"]["test"]
    x_test_raw = data["x_raw"][idx_test]

    model_list = [m.strip() for m in args.models.split(",") if m.strip()]
    all_results: dict = {}
    field_preds: dict = {}
    fitted_final: dict = {}

    for mname in model_list:
        print(f"\n[hpo] ===== {MODEL_LABELS_PT[mname]} ({mname}) =====",
              flush=True)
        study_sc, run_sc = run_study(mname, "scalars", ctx, args.n_trials,
                                     mlflow_mod)
        study_fl, run_fl = run_study(mname, "fields", ctx, args.n_trials,
                                     mlflow_mod)

        # Final fit: train partition only, best validation hyperparameters,
        # single test evaluation (protocol documented in the module docstring).
        hp_sc = dict(study_sc.best_params)
        hp_fl = dict(study_fl.best_params)
        fitted_sc = fit_scalar_models(mname, hp_sc, ctx)
        fitted_fl = fit_field_models(mname, hp_fl, ctx)
        fitted_final[mname] = {"scalars": fitted_sc, "fields": fitted_fl}

        scalars_val = evaluate_scalars(mname, fitted_sc, ctx, "val")
        scalars_test = evaluate_scalars(mname, fitted_sc, ctx, "test")
        fields_val = evaluate_fields(fitted_fl, ctx, "val")
        fields_test = evaluate_fields(fitted_fl, ctx, "test")
        field_preds[mname] = predict_fields_flat(fitted_fl, ctx,
                                                 ctx["xs"]["test"])
        timing = measure_timing(mname, fitted_sc, fitted_fl, ctx, x_test_raw)
        acceptance = check_acceptance(scalars_test, fields_test)

        # ------------------------------------------------------------------
        # Persist bundles
        # ------------------------------------------------------------------
        import sklearn

        common = {"feature_names": FEATURE_ORDER,
                  "feature_log10": list(LOG10_FEATURES),
                  "scaler_X": ctx["scaler_x"],
                  "sklearn_version": sklearn.__version__,
                  "seed": SEED,
                  "dataset": "data/training/fem/training_data.h5",
                  "split": "metadata.json 70/15/15 (seed 42)"}
        bundle_sc = dict(common)
        bundle_sc.update({
            "model_type": mname, "task": "scalars",
            "target_names": list(SCALAR_TARGETS),
            "target_transform": "log10 (predictions and GP std are in "
                                "log10-target space)",
            "models": fitted_sc["models"], "scaler_Y": fitted_sc["scaler_y"],
            "hyperparameters": hp_sc})
        bundle_fl = dict(common)
        bundle_fl.update({
            "model_type": mname, "task": "fields",
            "field_variables": list(FIELD_VARS),
            "field_shape": list(FIELD_SHAPE),
            "pca": ctx["pca"], "coef_scale": ctx["coef_scale"],
            "coef_convention": "estimator predicts coef/coef_scale[var]; "
                               "field = pca[var].inverse_transform(coef)",
            "models": fitted_fl["models"],
            "hyperparameters": hp_fl})
        path_sc = out_dir / f"{mname}_scalars.joblib"
        path_fl = out_dir / f"{mname}_fields.joblib"
        joblib.dump(bundle_sc, path_sc)
        joblib.dump(bundle_fl, path_fl)

        # ------------------------------------------------------------------
        # Final MLflow run + summary JSON
        # ------------------------------------------------------------------
        final_run_id = None
        if mlflow_mod is not None:
            try:
                with mlflow_mod.start_run(
                        run_name=f"final_{mname}") as run:
                    final_run_id = run.info.run_id
                    mlflow_mod.log_params({f"scalars_{k}": v
                                           for k, v in hp_sc.items()})
                    mlflow_mod.log_params({f"fields_{k}": v
                                           for k, v in hp_fl.items()})
                    for t, m in scalars_test["per_target"].items():
                        for k, v in m.items():
                            mlflow_mod.log_metric(f"test_scalar_{t}_{k}", v)
                    for v_, m in fields_test["per_variable"].items():
                        for k, val in m.items():
                            mlflow_mod.log_metric(f"test_field_{v_}_{k}", val)
                    mlflow_mod.log_metric(
                        "test_scalar_r2_mean",
                        scalars_test["aggregate"]["r2"])
                    mlflow_mod.log_metric(
                        "test_field_r2_mean", fields_test["aggregate"]["r2"])
                    mlflow_mod.log_metric(
                        "inference_single_ms_scalars",
                        timing["single_sample_ms"]["scalars"])
                    mlflow_mod.log_metric(
                        "speedup_vs_fem_scalars",
                        timing["speedup_vs_fem_single"]["scalars"])
                    mlflow_mod.log_artifact(str(path_sc))
                    mlflow_mod.log_artifact(str(path_fl))
            except Exception as exc:  # noqa: BLE001
                print(f"[mlflow] final run logging failed: {exc}", flush=True)

        gp_kernels = None
        if mname == "gp":
            gp_kernels = {t: str(fitted_sc["models"][t].kernel_)
                          for t in SCALAR_TARGETS}
            gp_kernels.update({f"field_{v}": str(fitted_fl["models"][v].kernel_)
                               for v in FIELD_VARS})

        summary = {
            "model": mname, "label": MODEL_LABELS_PT[mname],
            "dataset": "data/training/fem/training_data.h5 (fenicsx_fem, "
                       "500 samples)",
            "split": {"protocol": "70/15/15 from metadata.json (seed 42); "
                                  "train-only fit, validation selection, "
                                  "single test evaluation (no train+val "
                                  "refit)",
                      "sizes": ctx["n"]},
            "feature_spec": {"order": FEATURE_ORDER,
                             "log10": list(LOG10_FEATURES),
                             "scaling": "StandardScaler fit on train"},
            "target_transform": "log10 on all scalar targets; metrics in "
                                "original units",
            "field_reduction": {
                "method": f"PCA-{N_PCA} per variable, fit on train "
                          "(flattened 50x33 float64 fields)",
                "coef_scaling": "single global factor per variable "
                                "(train std of 1st coefficient)",
                "reconstruction_floor_rel_l2_test": ctx["pca_floor"],
                "note": "fields collapse to a 1-2 mode family because every "
                        "sample uses the same dimensionless time grid "
                        "(T = 2 H^2/cv, 50 uniform steps); the PCA floor is "
                        "float32 storage precision"},
            "hpo": {"framework": "optuna TPE", "seed": SEED,
                    "n_trials_per_study": args.n_trials,
                    "objective_scalars": "mean over targets of validation "
                                         "RMSE(log10 y)/std_train(log10 y)",
                    "objective_fields": "mean over variables of validation "
                                        "relative L2 of reconstructed fields",
                    "best_scalars": {"params": hp_sc,
                                     "value": study_sc.best_value},
                    "best_fields": {"params": hp_fl,
                                    "value": study_fl.best_value}},
            "gp_learned_kernels": gp_kernels,
            "metrics": {
                "scalars": {"validation": {k: scalars_val[k] for k in
                                           ("per_target", "aggregate")},
                            "test": {k: scalars_test[k] for k in
                                     ("per_target", "aggregate")}},
                "fields": {"validation": fields_val, "test": fields_test}},
            "acceptance": acceptance,
            "timing": timing,
            "mlflow": {"experiment": args.experiment, "note": mlflow_note,
                       "hpo_scalars_run_id": run_sc,
                       "hpo_fields_run_id": run_fl,
                       "final_run_id": final_run_id},
            "artifacts": {"scalars_bundle": str(path_sc),
                          "fields_bundle": str(path_fl)},
            "test_predictions_scalars": scalars_test["predictions"],
        }
        summary_path = out_dir / f"{mname}_summary.json"
        with open(summary_path, "w") as fh:
            json.dump(summary, fh, indent=2)
        print(f"[hpo] saved {summary_path}", flush=True)

        all_results[mname] = {
            "scalars_test": scalars_test, "scalars_val": scalars_val,
            "fields_test": fields_test, "fields_val": fields_val,
            "timing": timing, "acceptance": acceptance,
            "hp_scalars": hp_sc, "hp_fields": hp_fl,
            "mlflow_final_run_id": final_run_id}

    # ----------------------------------------------------------------------
    # Figures + consolidated metrics (pt-BR, TCC standard)
    # ----------------------------------------------------------------------
    if set(model_list) == set(MODEL_NAMES):
        plot_scalar_parity(all_results, ctx, res_dir)
        plot_field_parity(all_results, field_preds, ctx, res_dir)
        plot_rf_importances(fitted_final["rf"]["scalars"],
                            fitted_final["rf"]["fields"], res_dir)
        print(f"[hpo] figures saved in {res_dir}", flush=True)

    consolidated = {
        "descricao": "Métricas dos modelos clássicos (GP, MLP, RF) no "
                     "conjunto de teste do dataset FEM (75 amostras)",
        "criterios_aceitacao": ACCEPTANCE,
        "baseline_fem": {"s_por_amostra": ctx["fem_baseline_s"],
                         "fonte": ctx["fem_baseline_source"]},
        "reducao_pca": {"n_componentes": N_PCA,
                        "erro_reconstrucao_rel_l2_teste": ctx["pca_floor"]},
        "modelos": {m: {"escalares_teste": {
                            k: all_results[m]["scalars_test"][k]
                            for k in ("per_target", "aggregate")},
                        "campos_teste": all_results[m]["fields_test"],
                        "tempo_inferencia": all_results[m]["timing"],
                        "aceitacao": all_results[m]["acceptance"],
                        "hiperparametros": {
                            "escalares": all_results[m]["hp_scalars"],
                            "campos": all_results[m]["hp_fields"]}}
                    for m in model_list},
    }
    with open(res_dir / "metricas_classicos.json", "w") as fh:
        json.dump(consolidated, fh, indent=2)
    print(f"[hpo] consolidated metrics saved in "
          f"{res_dir / 'metricas_classicos.json'}", flush=True)
    print("[hpo] done.", flush=True)


if __name__ == "__main__":
    main()
