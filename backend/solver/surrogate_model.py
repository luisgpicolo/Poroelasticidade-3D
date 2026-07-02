#!/usr/bin/env python3
"""
Surrogate Model Training for 3D Poroelasticity.

Trains three sklearn models (Gaussian Process, MLP Neural Network, Random Forest)
on LHS training data with a 70/15/15 train/validation/test protocol, compares
performance, and exports results. Hyperparameters come from params.yaml.

Usage:
    python surrogate_model.py
    python surrogate_model.py --predict '{"k":1e-14,"E":1e9,"alpha":0.8,"phi":0.2,"nu":0.25}'
"""

import argparse
import json
import math
import os
import time

import numpy as np

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_DIR = os.path.join(SCRIPT_DIR, "results")
SENSITIVITY_FILE = os.path.join(RESULTS_DIR, "sensitivity_results.json")
SURROGATE_DIR = os.path.join(RESULTS_DIR, "surrogate_models")
SURROGATE_RESULTS_FILE = os.path.join(RESULTS_DIR, "surrogate_results.json")
PROGRESS_FILE = os.path.join(RESULTS_DIR, "surrogate_progress.json")

os.makedirs(SURROGATE_DIR, exist_ok=True)

PROJECT_ROOT = os.path.normpath(os.path.join(SCRIPT_DIR, "..", ".."))
PARAMS_YAML = os.path.join(PROJECT_ROOT, "params.yaml")
FEM_VALIDATION_CANDIDATES = [
    os.path.join(PROJECT_ROOT, "data", "validation", "fem_validation_results.json"),
    "/app/data/validation/fem_validation_results.json",
]

FEATURE_NAMES = ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"]
# Column order written by generate_lhs_dataset.py (PARAM_NAMES there)
GENERATOR_PARAM_NAMES = ["permeability", "young_modulus", "poisson_ratio",
                         "biot_coefficient", "porosity"]
TARGET_NAMES = ["max_displacement", "max_pressure", "consolidation_time"]


# ---------------------------------------------------------------------------
# Configuration (params.yaml)
# ---------------------------------------------------------------------------
def load_surrogate_params(params_file=None):
    """Read the `surrogate` section of params.yaml, with safe defaults."""
    defaults = {
        "val_size": 0.15,
        "test_size": 0.15,
        "random_state": 42,
        "gp_kernel": "matern",
    }
    path = params_file or (PARAMS_YAML if os.path.exists(PARAMS_YAML) else None)
    if not path or not os.path.exists(path):
        return defaults
    try:
        import yaml
    except ImportError:
        print("[surrogate] PyYAML not installed, using default hyperparameters")
        return defaults

    with open(path) as f:
        cfg = (yaml.safe_load(f) or {}).get("surrogate", {})

    defaults["val_size"] = cfg.get("val_size", defaults["val_size"])
    defaults["test_size"] = cfg.get("test_size", defaults["test_size"])
    defaults["random_state"] = cfg.get("random_state", defaults["random_state"])
    gp_cfg = cfg.get("models", {}).get("gaussian_process", {})
    defaults["gp_kernel"] = gp_cfg.get("kernel", defaults["gp_kernel"])
    return defaults


def build_gp_kernel(kernel_name):
    """Build the GP kernel named in params.yaml ('matern' or 'rbf')."""
    from sklearn.gaussian_process.kernels import (
        RBF,
        ConstantKernel,
        Matern,
        WhiteKernel,
    )

    if kernel_name == "rbf":
        base = RBF(length_scale=1.0)
    else:
        base = Matern(length_scale=1.0, nu=2.5)
    return ConstantKernel(1.0) * base + WhiteKernel(noise_level=0.1)


def load_fem_baseline():
    """Load the measured FEM wall time (ms) used as the speedup baseline.

    Reads terzaghi_1d.wall_time_s from data/validation/fem_validation_results.json
    (produced by data/validation/validate_fem.py in the FEniCSx worker image).

    Returns
    -------
    tuple[float | None, str]
        (baseline in ms, provenance description). Baseline is None when no
        measured value is available — no hardcoded fallback constant.
    """
    for path in FEM_VALIDATION_CANDIDATES:
        if not os.path.exists(path):
            continue
        try:
            with open(path) as f:
                data = json.load(f)
            wall_s = data["terzaghi_1d"]["wall_time_s"]
            return float(wall_s) * 1000.0, (
                f"measured: terzaghi_1d.wall_time_s ({wall_s:.4f} s) from {path}"
            )
        except (KeyError, ValueError, OSError) as exc:
            print(f"[surrogate] Could not read FEM baseline from {path}: {exc}")
    return None, (
        "unavailable: fem_validation_results.json not found "
        "(run data/validation/validate_fem.py in the worker image)"
    )


# ---------------------------------------------------------------------------
# Terzaghi analytical solver (same as sensitivity_analysis.py)
# ---------------------------------------------------------------------------
def terzaghi_metrics(k, E, alpha, phi, nu,
                     P0=1e6, H=1.0, mu_f=1e-3,
                     total_time=10.0, num_steps=10, n_fourier=20):
    """Return (max_displacement, max_pressure, consolidation_time_90)."""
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

    max_pres = 0.0
    for zN in [i / 20.0 for i in range(21)]:
        p_val = sum(
            (2.0 / M) * math.sin(M * zN) * math.exp(-M ** 2 * T_final)
            for M in Ms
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
# Progress helper
# ---------------------------------------------------------------------------
def write_progress(step, total_steps, status="running", extra=None):
    progress = {
        "status": status,
        "step": step,
        "total_steps": total_steps,
        "progress": round(step / total_steps * 100, 1) if total_steps > 0 else 0,
    }
    if extra:
        progress.update(extra)
    try:
        with open(PROGRESS_FILE, "w") as f:
            json.dump(progress, f)
    except OSError:
        pass


# ---------------------------------------------------------------------------
# Generate LHS training data if sensitivity_results.json is missing
# ---------------------------------------------------------------------------
def generate_training_data(n_samples=100):
    """Generate training data using Latin Hypercube Sampling."""
    print(f"[surrogate] Generating {n_samples} training samples via LHS ...")

    rng = np.random.default_rng(42)

    # LHS: divide each dimension into n_samples equal strata
    # Bounds match params.yaml training_data.parameter_ranges
    samples = np.zeros((n_samples, 5))
    bounds = [
        (1e-15, 1e-12, True),   # k (log scale)
        (1e9, 5e10, True),      # E (log scale)
        (0.5, 1.0, False),      # alpha
        (0.05, 0.4, False),     # phi
        (0.1, 0.4, False),      # nu
    ]

    for j, (lo, hi, log_scale) in enumerate(bounds):
        if log_scale:
            lo, hi = np.log10(lo), np.log10(hi)
        perms = rng.permutation(n_samples)
        for i in range(n_samples):
            u = (perms[i] + rng.random()) / n_samples
            val = lo + u * (hi - lo)
            if log_scale:
                val = 10.0 ** val
            samples[i, j] = val

    Y_disp = np.zeros(n_samples)
    Y_pres = np.zeros(n_samples)
    Y_t90 = np.zeros(n_samples)

    for i in range(n_samples):
        d, p, t = terzaghi_metrics(samples[i, 0], samples[i, 1], samples[i, 2],
                                    samples[i, 3], samples[i, 4])
        Y_disp[i] = d
        Y_pres[i] = p
        Y_t90[i] = t
        if (i + 1) % 20 == 0:
            print(f"  [{i + 1}/{n_samples}]")

    return samples, Y_disp, Y_pres, Y_t90


# ---------------------------------------------------------------------------
# Load data
# ---------------------------------------------------------------------------
def load_data():
    """Load training data from sensitivity_results.json or generate it."""
    if os.path.exists(SENSITIVITY_FILE):
        print(f"[surrogate] Loading data from {SENSITIVITY_FILE}")
        with open(SENSITIVITY_FILE) as f:
            data = json.load(f)

        raw = data["raw_data"]
        X = np.array(raw["parameter_sets"])  # shape (N, 5)
        Y_disp = np.array(raw["max_displacement"])
        Y_pres = np.array(raw["max_pressure"])
        Y_t90 = np.array(raw["consolidation_time"])

        print(f"[surrogate] Loaded {X.shape[0]} samples with {X.shape[1]} features")
        return X, Y_disp, Y_pres, Y_t90
    else:
        print("[surrogate] sensitivity_results.json not found, generating data...")
        return generate_training_data(100)


# ---------------------------------------------------------------------------
# Data loading for the DVC pipeline mode
# ---------------------------------------------------------------------------
def load_dataset_from_dir(data_dir):
    """Load features/targets/split indices produced by the DVC generate stage.

    The generate stage writes feature columns in GENERATOR_PARAM_NAMES order;
    columns are permuted here into FEATURE_NAMES order, which is the order
    used for training and serving.
    """
    X = np.load(os.path.join(data_dir, "features.npy"))
    Y_disp = np.load(os.path.join(data_dir, "targets_displacement.npy"))
    Y_pres = np.load(os.path.join(data_dir, "targets_pressure.npy"))
    Y_t90 = np.load(os.path.join(data_dir, "targets_consolidation.npy"))

    splits = None
    param_names = None
    metadata_path = os.path.join(data_dir, "metadata.json")
    if os.path.exists(metadata_path):
        with open(metadata_path) as f:
            metadata = json.load(f)
        splits = metadata.get("splits")
        param_names = metadata.get("param_names")

    if not param_names:
        param_names = GENERATOR_PARAM_NAMES
    X = X[:, [param_names.index(name) for name in FEATURE_NAMES]]

    print(f"[surrogate] Loaded {X.shape[0]} samples from {data_dir}")
    return X, Y_disp, Y_pres, Y_t90, splits


def _split_train_val_test(X, Y, valid, splits, cfg):
    """Build the 70/15/15 train/validation/test partition.

    Uses the reproducible split indices from metadata.json when available,
    otherwise falls back to a random split driven by params.yaml fractions.
    """
    from sklearn.model_selection import train_test_split

    if splits is not None:
        valid_set = set(np.flatnonzero(valid).tolist())
        train_idx = [i for i in splits["train"] if i in valid_set]
        val_idx = [i for i in splits["validation"] if i in valid_set]
        test_idx = [i for i in splits["test"] if i in valid_set]
        return (
            X[train_idx], Y[train_idx],
            X[val_idx], Y[val_idx],
            X[test_idx], Y[test_idx],
        )

    X, Y = X[valid], Y[valid]
    test_size = cfg["test_size"]
    val_size = cfg["val_size"]
    X_rest, X_test, Y_rest, Y_test = train_test_split(
        X, Y, test_size=test_size, random_state=cfg["random_state"]
    )
    X_train, X_val, Y_train, Y_val = train_test_split(
        X_rest, Y_rest,
        test_size=val_size / (1.0 - test_size),
        random_state=cfg["random_state"],
    )
    return X_train, Y_train, X_val, Y_val, X_test, Y_test


def _metrics_per_target(Y_true, Y_pred):
    """Compute per-target r2/mae/rmse dicts."""
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

    r2, mae, rmse = {}, {}, {}
    for t_idx, t_name in enumerate(TARGET_NAMES):
        r2[t_name] = round(float(r2_score(Y_true[:, t_idx], Y_pred[:, t_idx])), 6)
        mae[t_name] = round(float(mean_absolute_error(Y_true[:, t_idx], Y_pred[:, t_idx])), 8)
        rmse[t_name] = round(
            float(np.sqrt(mean_squared_error(Y_true[:, t_idx], Y_pred[:, t_idx]))), 8
        )
    return r2, mae, rmse


# ---------------------------------------------------------------------------
# Train and evaluate
# ---------------------------------------------------------------------------
def train_and_evaluate(data_dir=None, output_dir=None, params_file=None):
    """Train 3 models with a 70/15/15 protocol, evaluate, save results.

    Model selection uses the validation set (highest average R2); the
    reported final metrics come from the held-out test set.

    Parameters
    ----------
    data_dir : str, optional
        Directory with features.npy / targets_*.npy / metadata.json
        (DVC pipeline mode). Defaults to the legacy sensitivity-results
        data source.
    output_dir : str, optional
        Base directory for the DVC model layout (data/models/...). Defaults
        to the legacy flat solver/results/surrogate_models layout.
    params_file : str, optional
        Explicit path to params.yaml.
    """
    import joblib
    from sklearn.ensemble import RandomForestRegressor
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.neural_network import MLPRegressor

    cfg = load_surrogate_params(params_file)

    write_progress(0, 10, "running", {"message": "Loading data..."})

    splits = None
    if data_dir:
        X, Y_disp, Y_pres, Y_t90, splits = load_dataset_from_dir(data_dir)
    else:
        X, Y_disp, Y_pres, Y_t90 = load_data()

    # Stack targets
    Y = np.column_stack([Y_disp, Y_pres, Y_t90])

    # Invalid rows (inf/nan) are excluded from every partition
    valid = np.all(np.isfinite(X), axis=1) & np.all(np.isfinite(Y), axis=1)
    print(f"[surrogate] Valid samples: {int(valid.sum())}/{X.shape[0]}")

    write_progress(1, 10, "running", {"message": "Splitting data..."})

    X_train, Y_train, X_val, Y_val, X_test, Y_test = _split_train_val_test(
        X, Y, valid, splits, cfg
    )
    print(f"[surrogate] Training: {X_train.shape[0]}, "
          f"Validation: {X_val.shape[0]}, Test: {X_test.shape[0]}")

    # Output layout: DVC (data/models/<model>/) or legacy flat directory
    if output_dir:
        model_dirs = {
            "gaussian_process": os.path.join(output_dir, "gaussian_process"),
            "mlp_neural_network": os.path.join(output_dir, "mlp_neural_network"),
            "random_forest": os.path.join(output_dir, "random_forest"),
        }
        scaler_dir = os.path.join(output_dir, "scalers")
        results_file = os.path.join(output_dir, "metrics.json")
    else:
        model_dirs = {name: SURROGATE_DIR for name in
                      ("gaussian_process", "mlp_neural_network", "random_forest")}
        scaler_dir = SURROGATE_DIR
        results_file = SURROGATE_RESULTS_FILE
    for d in set(model_dirs.values()) | {scaler_dir}:
        os.makedirs(d, exist_ok=True)

    # Scale features (important for GP and MLP)
    from sklearn.preprocessing import StandardScaler

    scaler_X = StandardScaler()
    X_train_s = scaler_X.fit_transform(X_train)
    X_val_s = scaler_X.transform(X_val)
    X_test_s = scaler_X.transform(X_test)

    # Scale targets for MLP
    scaler_Y = StandardScaler()
    Y_train_s = scaler_Y.fit_transform(Y_train)

    # Save scalers
    joblib.dump(scaler_X, os.path.join(scaler_dir, "scaler_X.joblib"))
    joblib.dump(scaler_Y, os.path.join(scaler_dir, "scaler_Y.joblib"))

    # Speedup baseline: measured FEM wall time (no magic constant)
    fem_baseline_ms, fem_baseline_source = load_fem_baseline()
    print(f"[surrogate] FEM baseline: {fem_baseline_source}")

    results = {
        "training_samples": int(X_train.shape[0]),
        "validation_samples": int(X_val.shape[0]),
        "test_samples": int(X_test.shape[0]),
        "gp_kernel": cfg["gp_kernel"],
        "fem_baseline_ms": fem_baseline_ms,
        "fem_baseline_source": fem_baseline_source,
        "model_selection": "highest average R2 on the validation set",
        "models": {},
        "best_model": None,
        "feature_names": FEATURE_NAMES,
        "target_names": TARGET_NAMES,
        "predictions_test": {
            "actual": Y_test.tolist(),
            "predicted": {},
        },
    }

    # ── Model definitions ────────────────────────────────────────────────
    models = {
        "gaussian_process": {
            "label": "Gaussian Process",
            "model_class": GaussianProcessRegressor,
            "params": {
                "kernel": build_gp_kernel(cfg["gp_kernel"]),
                "n_restarts_optimizer": 5,
                "random_state": 42,
                "normalize_y": True,
            },
            "use_scaled_y": False,
        },
        "mlp_neural_network": {
            "label": "MLP Neural Network",
            "model_class": MLPRegressor,
            "params": {
                "hidden_layer_sizes": (128, 64, 32),
                "activation": "relu",
                "solver": "adam",
                "max_iter": 2000,
                "random_state": 42,
                "early_stopping": True,
                "validation_fraction": 0.15,
                "learning_rate": "adaptive",
                "learning_rate_init": 0.001,
            },
            "use_scaled_y": True,
        },
        "random_forest": {
            "label": "Random Forest",
            "model_class": RandomForestRegressor,
            "params": {
                "n_estimators": 200,
                "max_depth": 20,
                "min_samples_split": 3,
                "random_state": 42,
                "n_jobs": -1,
            },
            "use_scaled_y": False,
        },
    }

    best_val_r2 = -float("inf")
    best_name = None
    step = 2

    for name, spec in models.items():
        write_progress(step, 10, "running", {"message": f"Training {spec['label']}..."})
        print(f"\n[surrogate] Training {spec['label']}...")
        t0 = time.time()

        model = spec["model_class"](**spec["params"])

        # GP: train per-target (GP doesn't natively support multi-output well)
        if name == "gaussian_process":
            predictions = np.zeros_like(Y_test)
            predictions_val = np.zeros_like(Y_val)
            per_target_models = []
            for t_idx in range(len(TARGET_NAMES)):
                gp = GaussianProcessRegressor(
                    kernel=build_gp_kernel(cfg["gp_kernel"]),
                    n_restarts_optimizer=5,
                    random_state=42,
                    normalize_y=True,
                )
                gp.fit(X_train_s, Y_train[:, t_idx])
                predictions_val[:, t_idx] = gp.predict(X_val_s)
                predictions[:, t_idx] = gp.predict(X_test_s)
                per_target_models.append(gp)
            train_time = time.time() - t0

            # Save per-target GP models
            for t_idx, t_name in enumerate(TARGET_NAMES):
                joblib.dump(per_target_models[t_idx],
                            os.path.join(model_dirs[name], f"gp_{t_name}.joblib"))

        elif spec["use_scaled_y"]:
            model.fit(X_train_s, Y_train_s)
            train_time = time.time() - t0
            predictions_val = scaler_Y.inverse_transform(model.predict(X_val_s))
            predictions = scaler_Y.inverse_transform(model.predict(X_test_s))
            joblib.dump(model, os.path.join(model_dirs[name], f"{name}.joblib"))
        else:
            model.fit(X_train_s, Y_train)
            train_time = time.time() - t0
            predictions_val = model.predict(X_val_s)
            predictions = model.predict(X_test_s)
            joblib.dump(model, os.path.join(model_dirs[name], f"{name}.joblib"))

        # Metrics per target: validation (model selection) and test (final)
        r2_val, mae_val, rmse_val = _metrics_per_target(Y_val, predictions_val)
        r2, mae, rmse = _metrics_per_target(Y_test, predictions)

        # Inference speed benchmark (predict 1000 samples)
        X_bench = np.tile(X_test_s[:1], (1000, 1))
        t_inf_start = time.time()
        if name == "gaussian_process":
            for gp_m in per_target_models:
                gp_m.predict(X_bench)
        else:
            model.predict(X_bench)
        t_inf = (time.time() - t_inf_start) / 1000 * 1000  # ms per sample

        if fem_baseline_ms is not None and t_inf > 0:
            speedup = int(fem_baseline_ms / t_inf)
        else:
            speedup = None

        avg_val_r2 = np.mean(list(r2_val.values()))
        if avg_val_r2 > best_val_r2:
            best_val_r2 = avg_val_r2
            best_name = name

        results["models"][name] = {
            "r2": r2,
            "mae": mae,
            "rmse": rmse,
            "validation": {
                "r2": r2_val,
                "mae": mae_val,
                "rmse": rmse_val,
            },
            "training_time_seconds": round(train_time, 3),
            "inference_time_ms": round(t_inf, 4),
            "speedup_vs_fem": speedup,
        }
        results["predictions_test"]["predicted"][name] = predictions.tolist()

        print(f"  R2 (val):  {r2_val}")
        print(f"  R2 (test): {r2}")
        print(f"  MAE (test): {mae}")
        print(f"  RMSE (test): {rmse}")
        speedup_txt = f"{speedup}x" if speedup is not None else "n/a (no FEM baseline)"
        print(f"  Inference: {t_inf:.4f} ms/sample | Speedup: {speedup_txt}")
        print(f"  Training time: {train_time:.3f}s")

        step += 2

    results["best_model"] = best_name
    write_progress(9, 10, "running", {"message": "Saving results..."})

    # Save results JSON
    with open(results_file, "w") as f:
        json.dump(results, f, indent=2)

    print(f"\n[surrogate] Results saved to {results_file}")
    print(f"[surrogate] Best model: {best_name} (avg validation R2 = {best_val_r2:.4f})")

    write_progress(10, 10, "completed", {
        "message": "Training completed!",
        "best_model": best_name,
    })

    return results


# ---------------------------------------------------------------------------
# Prediction mode
# ---------------------------------------------------------------------------
def predict_with_model(params_json):
    """Load trained model and predict for given parameters."""
    import joblib

    params = json.loads(params_json)
    k = params["k"]
    E = params["E"]
    alpha = params["alpha"]
    phi = params["phi"]
    nu = params["nu"]

    X_new = np.array([[k, E, alpha, phi, nu]])

    # Load scaler
    scaler_X = joblib.load(os.path.join(SURROGATE_DIR, "scaler_X.joblib"))
    X_scaled = scaler_X.transform(X_new)

    predictions = {}

    # Try GP first (best for uncertainty)
    try:
        gp_preds = []
        gp_stds = []
        for t_name in TARGET_NAMES:
            gp = joblib.load(os.path.join(SURROGATE_DIR, f"gp_{t_name}.joblib"))
            pred, std = gp.predict(X_scaled, return_std=True)
            gp_preds.append(float(pred[0]))
            gp_stds.append(float(std[0]))
        predictions["gaussian_process"] = {
            "values": dict(zip(TARGET_NAMES, gp_preds)),
            "uncertainty": dict(zip(TARGET_NAMES, gp_stds)),
        }
    except Exception as e:
        predictions["gaussian_process"] = {"error": str(e)}

    # MLP
    try:
        scaler_Y = joblib.load(os.path.join(SURROGATE_DIR, "scaler_Y.joblib"))
        mlp = joblib.load(os.path.join(SURROGATE_DIR, "mlp_neural_network.joblib"))
        pred_s = mlp.predict(X_scaled)
        pred = scaler_Y.inverse_transform(pred_s)[0]
        predictions["mlp_neural_network"] = {
            "values": dict(zip(TARGET_NAMES, [float(v) for v in pred])),
        }
    except Exception as e:
        predictions["mlp_neural_network"] = {"error": str(e)}

    # Random Forest
    try:
        rf = joblib.load(os.path.join(SURROGATE_DIR, "random_forest.joblib"))
        pred = rf.predict(X_scaled)[0]
        predictions["random_forest"] = {
            "values": dict(zip(TARGET_NAMES, [float(v) for v in pred])),
        }
    except Exception as e:
        predictions["random_forest"] = {"error": str(e)}

    result = {
        "input": {"k": k, "E": E, "alpha": alpha, "phi": phi, "nu": nu},
        "predictions": predictions,
    }

    print(json.dumps(result))
    return result


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Surrogate Model Training & Prediction")
    parser.add_argument("--predict", type=str, default=None,
                        help='JSON string with parameters: {"k":..., "E":..., "alpha":..., "phi":..., "nu":...}')
    args = parser.parse_args()

    if args.predict:
        predict_with_model(args.predict)
    else:
        train_and_evaluate()
