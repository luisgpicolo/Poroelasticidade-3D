#!/usr/bin/env python3
"""FNO training on the FEM (FEniCSx) Biot consolidation dataset.

Dataset: data/training/fem/training_data.h5 (500 samples, real BiotSolver
FEM solutions probed along the central vertical line of a 1x1x1 m column;
see backend/solver/generate_fem_dataset.py and metadata.json for the exact
conventions).

Input/output mapping (documented design decision)
-------------------------------------------------
FNO2d over the (t, z) grid:

    input   (B, n_t=50, n_z=33, 7)   channels = [k*, E*, nu*, alpha*, phi*,
                                                 t_norm, z_norm]
    output  (B, n_t=50, n_z=33, 3)   channels = [pressure, uz, von Mises]

* k and E are min-max normalised in log10 space (they were LHS-sampled in
  log space); nu, alpha, phi are min-max normalised with the sampling
  bounds stored in the HDF5 attributes.  The two coordinate channels are
  the per-sample dimensionless time fraction t/t_end in (0, 1] and z/H in
  [0, 1].  Physical times are recoverable from the parameters alone via
  t_end = 2.0 * H^2 / cv(params) (see the generator docstring), so t_end
  is NOT an input feature (no leakage, nothing to predict).

Output fields are z-scored per channel with statistics computed on the
TRAIN split only.  Sign conventions follow the HDF5 attrs: pressure is
positive-compression [Pa]; uz is raw FEM (settlement negative) [m];
von Mises is the real DG0 effective-stress von Mises [Pa].

The 2-D spectral convolution retains `modes` coefficients per axis;
the research-project reference configuration is 4 Fourier layers,
12 modes per axis, width 64, Adam lr 1e-3 + cosine annealing, early
stopping with patience 10.  The z axis (33 nodes -> 17 rfft coeffs)
supports up to 16 modes; the t axis (50 steps) up to 25.

Stages (all seeded with 42):
    --hpo-trials N   Optuna study (TPE + MedianPruner), objective =
                     validation per-sample mean relative L2.  The
                     reference config is enqueued as trial 0; the final
                     config is the HPO best only if it improves the
                     reference by > 5% relative, otherwise the reference
                     is kept (both are reported).
    final model      trained with the chosen config, checkpoint + scalers
                     to data/models/fem/.
    MC Dropout       FNO2dMCDropout (p=0.1 after each Fourier block),
                     same hyperparameters, separate checkpoint (stage-2
                     UQ).
    evaluation       R2, relative L2, MAE, RMSE per variable + aggregate
                     on the 75-sample test split, in PHYSICAL units;
                     inference time (batch=1, mean of 100 runs, CPU).
    plots            resultados/ml/fno/ (300 dpi, pt-BR labels, no grid,
                     no top/right spines).

All runs are tracked in the MLflow experiment ``fno_fem`` (params,
per-epoch metrics for the final models, artifacts).  If the tracking
server is unreachable the script falls back to file-based tracking and
records the problem in the summary JSON.

Usage (inside the poro3d-train container, repo mounted at /repo):
    python data/training/train_fno.py --smoke              # pipeline check
    python data/training/train_fno.py --hpo-trials 16      # full pipeline
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import sys
import time
from pathlib import Path

import h5py
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, TensorDataset

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "backend" / "solver"))

from fno_model import FNO2d, FNO2dMCDropout  # noqa: E402

SEED = 42
BATCH_SIZE = 16
FIELD_NAMES = ["pressure", "displacement", "von_mises"]
FIELD_LABELS_PT = {
    "pressure": "Pressão de poro [Pa]",
    "displacement": "Deslocamento vertical $u_z$ [m]",
    "von_mises": "Tensão de von Mises [Pa]",
}
# Reference configuration from the research project specification.
REFERENCE_CONFIG = {
    "modes": 12,
    "width": 64,
    "n_layers": 4,
    "lr": 1e-3,
    "weight_decay": 1e-5,
}
# Acceptance criteria: docs/data-science/validation-benchmarks.md only
# defines benchmark-vs-analytical tolerances (FNO: Terzaghi < 5%), not
# test-split criteria.  Per the Phase-2 protocol we therefore adopt and
# document: R2 >= 0.90 and per-sample mean relative L2 <= 10% on the test
# split, per output variable.
ACCEPTANCE = {"r2_min": 0.90, "rel_l2_max": 0.10}


def set_seed(seed: int = SEED) -> None:
    torch.manual_seed(seed)
    np.random.seed(seed)


# ── Data ─────────────────────────────────────────────────────────────────

def load_dataset(h5_path: Path) -> dict:
    """Load fields, parameters, splits and conventions from the FEM HDF5."""
    with h5py.File(h5_path, "r") as hf:
        params = np.array(hf["parameters"], dtype=np.float64)          # (N, 5)
        pressure = np.array(hf["pressure_fields"], dtype=np.float32)   # (N, T, Z)
        disp = np.array(hf["displacement_fields"], dtype=np.float32)
        von_mises = np.array(hf["von_mises_fields"], dtype=np.float32)
        z = np.array(hf["z_coords"], dtype=np.float64)                 # (Z,)
        t_norm = np.array(hf["t_normalized"], dtype=np.float64)        # (T,)
        sample_t_end = np.array(hf["sample_t_end"], dtype=np.float64)  # (N,)
        wall_time = np.array(hf["sample_wall_time_s"], dtype=np.float64)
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
    assert not np.isnan(fields).any(), "NaN in FEM fields"
    return {
        "params": params,
        "fields": fields,
        "z": z,
        "t_norm": t_norm,
        "sample_t_end": sample_t_end,
        "param_names": param_names,
        "param_bounds": param_bounds,
        "log_params": log_params,
        "splits": splits,
        "fem_wall_time_mean_s": float(np.nanmean(wall_time)),
    }


def normalise_params(
    params: np.ndarray, param_names: list, param_bounds: dict, log_params: list
) -> np.ndarray:
    """Min-max to [0, 1]; k and E in log10 space (LHS was log-uniform)."""
    out = np.zeros_like(params, dtype=np.float64)
    for j, name in enumerate(param_names):
        lo, hi = param_bounds[name]
        col = params[:, j]
        if name in log_params:
            col = np.log10(col)
            lo, hi = np.log10(lo), np.log10(hi)
        out[:, j] = (col - lo) / (hi - lo)
    return out.astype(np.float32)


def build_tensors(data: dict) -> dict:
    """Build normalised X/Y tensors and the field scalers (train stats)."""
    n, n_t, n_z, _ = data["fields"].shape
    params_norm = normalise_params(
        data["params"], data["param_names"], data["param_bounds"], data["log_params"]
    )  # (N, 5)

    t_grid = np.tile(data["t_norm"][:, None], (1, n_z)).astype(np.float32)  # (T, Z)
    z_grid = np.tile(data["z"][None, :], (n_t, 1)).astype(np.float32)       # (T, Z)

    x = np.empty((n, n_t, n_z, 7), dtype=np.float32)
    x[..., :5] = params_norm[:, None, None, :]
    x[..., 5] = t_grid[None]
    x[..., 6] = z_grid[None]

    train_idx = data["splits"]["train"]
    y_raw = data["fields"]                                   # (N, T, Z, 3)
    field_mean = y_raw[train_idx].mean(axis=(0, 1, 2))       # (3,)
    field_std = y_raw[train_idx].std(axis=(0, 1, 2))         # (3,)
    field_std[field_std < 1e-30] = 1.0
    y = (y_raw - field_mean) / field_std

    scalers = {
        "param_names": data["param_names"],
        "param_bounds": data["param_bounds"],
        "log_scale_params": data["log_params"],
        "param_norm": "min-max to [0,1] using the LHS bounds; k and E in log10 space",
        "field_order": FIELD_NAMES,
        "field_mean": [float(v) for v in field_mean],
        "field_std": [float(v) for v in field_std],
        "field_norm": "z-score with TRAIN-split statistics (per channel)",
        "input_channels": [*data["param_names"], "t_normalized", "z_norm"],
        "grid": {"n_t": int(n_t), "n_z": int(n_z)},
    }
    return {
        "X": torch.from_numpy(x),
        "Y": torch.from_numpy(y.astype(np.float32)),
        "Y_raw": y_raw,
        "field_mean": field_mean,
        "field_std": field_std,
        "scalers": scalers,
    }


def make_loaders(tensors: dict, splits: dict) -> dict:
    loaders = {}
    for name, idx in splits.items():
        ds = TensorDataset(tensors["X"][idx], tensors["Y"][idx])
        loaders[name] = DataLoader(
            ds,
            batch_size=BATCH_SIZE,
            shuffle=(name == "train"),
            drop_last=(name == "train"),
            generator=torch.Generator().manual_seed(SEED) if name == "train" else None,
        )
    return loaders


# ── Loss / metrics ───────────────────────────────────────────────────────

class RelativeL2Loss(nn.Module):
    """Per-sample relative L2 over the full (t, z, channel) tensor, averaged."""

    def forward(self, pred: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
        b = pred.shape[0]
        diff = (pred - target).reshape(b, -1)
        tgt = target.reshape(b, -1)
        return (diff.norm(dim=1) / (tgt.norm(dim=1) + 1e-8)).mean()


def _metrics_block(pred: np.ndarray, true: np.ndarray) -> dict:
    """R2, relative L2 (per-sample mean + global), MAE, RMSE.

    pred/true: (N, ...) arrays in a consistent unit system.
    """
    diff = pred - true
    ss_res = float(np.sum(diff**2))
    ss_tot = float(np.sum((true - true.mean()) ** 2))
    n = pred.shape[0]
    d = diff.reshape(n, -1)
    t = true.reshape(n, -1)
    rel_per_sample = np.linalg.norm(d, axis=1) / (np.linalg.norm(t, axis=1) + 1e-30)
    return {
        "r2": 1.0 - ss_res / (ss_tot + 1e-30),
        "rel_l2": float(rel_per_sample.mean()),
        "rel_l2_global": float(np.linalg.norm(d) / (np.linalg.norm(t) + 1e-30)),
        "mae": float(np.abs(diff).mean()),
        "rmse": float(np.sqrt((diff**2).mean())),
    }


def compute_metrics(
    pred_norm: np.ndarray,
    true_norm: np.ndarray,
    field_mean: np.ndarray,
    field_std: np.ndarray,
) -> dict:
    """Metrics per variable in PHYSICAL units + aggregates.

    The 'aggregate_normalized' block is computed in z-scored space (the
    only unit-consistent way to mix Pa and m); 'aggregate_mean_of_variables'
    averages the per-variable metrics.
    """
    pred = pred_norm * field_std + field_mean
    true = true_norm * field_std + field_mean

    per_var = {}
    for c, name in enumerate(FIELD_NAMES):
        per_var[name] = _metrics_block(pred[..., c], true[..., c])
        crit = per_var[name]
        crit["passes_acceptance"] = bool(
            crit["r2"] >= ACCEPTANCE["r2_min"] and crit["rel_l2"] <= ACCEPTANCE["rel_l2_max"]
        )

    agg_norm = _metrics_block(pred_norm, true_norm)
    agg_mean = {
        k: float(np.mean([per_var[v][k] for v in FIELD_NAMES]))
        for k in ("r2", "rel_l2", "rel_l2_global", "mae", "rmse")
    }
    return {
        "per_variable": per_var,
        "aggregate_normalized": agg_norm,
        "aggregate_mean_of_variables": agg_mean,
        "all_variables_pass": bool(all(per_var[v]["passes_acceptance"] for v in FIELD_NAMES)),
    }


# ── Training loop ────────────────────────────────────────────────────────

def build_model(config: dict, mc_dropout: bool = False) -> nn.Module:
    cls_kwargs = dict(
        in_channels=7,
        out_channels=3,
        modes1=config["modes"],
        modes2=config["modes"],
        width=config["width"],
        n_layers=config["n_layers"],
    )
    if mc_dropout:
        return FNO2dMCDropout(dropout_p=0.1, **cls_kwargs)
    return FNO2d(**cls_kwargs)


def train_model(
    model: nn.Module,
    loaders: dict,
    config: dict,
    epochs: int,
    patience: int,
    device: torch.device,
    mlflow_mod=None,
    log_epochs: bool = False,
    optuna_trial=None,
) -> dict:
    """Adam + cosine annealing + early stopping. Returns best state + history."""
    loss_fn = RelativeL2Loss()
    optimizer = torch.optim.Adam(
        model.parameters(), lr=config["lr"], weight_decay=config["weight_decay"]
    )
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(
        optimizer, T_max=epochs, eta_min=config["lr"] * 0.01
    )

    best_val = float("inf")
    best_state = None
    best_epoch = 0
    no_improve = 0
    history = {"train_loss": [], "val_loss": [], "lr": []}
    t0 = time.time()

    for epoch in range(1, epochs + 1):
        model.train()
        train_sum, n_b = 0.0, 0
        for x, y in loaders["train"]:
            x, y = x.to(device), y.to(device)
            optimizer.zero_grad()
            loss = loss_fn(model(x), y)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            train_sum += loss.item()
            n_b += 1
        train_loss = train_sum / max(n_b, 1)

        model.eval()
        val_sum, n_v = 0.0, 0
        with torch.no_grad():
            for x, y in loaders["validation"]:
                x, y = x.to(device), y.to(device)
                val_sum += loss_fn(model(x), y).item()
                n_v += 1
        val_loss = val_sum / max(n_v, 1)

        current_lr = optimizer.param_groups[0]["lr"]
        scheduler.step()
        history["train_loss"].append(train_loss)
        history["val_loss"].append(val_loss)
        history["lr"].append(current_lr)

        if val_loss < best_val:
            best_val = val_loss
            best_epoch = epoch
            best_state = copy.deepcopy(model.state_dict())
            no_improve = 0
        else:
            no_improve += 1

        if log_epochs and mlflow_mod is not None:
            try:
                mlflow_mod.log_metrics(
                    {"train_loss": train_loss, "val_loss": val_loss, "lr": current_lr},
                    step=epoch,
                )
            except Exception as exc:  # noqa: BLE001 -- tracking must not kill training
                print(f"  [mlflow] log_metrics failed: {exc}")
                log_epochs = False

        if epoch % 10 == 0 or epoch == 1:
            print(
                f"  epoch {epoch:>3}/{epochs}  train={train_loss:.5f}  "
                f"val={val_loss:.5f}  lr={current_lr:.2e}  "
                f"({time.time() - t0:.0f}s)"
            )

        if optuna_trial is not None:
            optuna_trial.report(val_loss, epoch)
            if optuna_trial.should_prune():
                import optuna

                raise optuna.TrialPruned()

        if no_improve >= patience:
            print(f"  early stopping at epoch {epoch} (patience={patience})")
            break

    model.load_state_dict(best_state)
    return {
        "best_val_loss": best_val,
        "best_epoch": best_epoch,
        "stopped_epoch": epoch,
        "history": history,
        "train_time_s": time.time() - t0,
    }


# ── Evaluation ───────────────────────────────────────────────────────────

def predict(model: nn.Module, x: torch.Tensor, device: torch.device) -> np.ndarray:
    model.eval()
    preds = []
    with torch.no_grad():
        for i in range(0, x.shape[0], BATCH_SIZE):
            preds.append(model(x[i : i + BATCH_SIZE].to(device)).cpu())
    return torch.cat(preds).numpy()


def measure_inference(
    model: nn.Module, x: torch.Tensor, device: torch.device, n_runs: int = 100
) -> dict:
    """Batch=1 inference time on CPU: 10 warm-up + n_runs timed forwards."""
    model.eval()
    n = x.shape[0]
    with torch.no_grad():
        for i in range(10):
            model(x[i % n : i % n + 1].to(device))
        times = []
        for i in range(n_runs):
            xi = x[i % n : i % n + 1].to(device)
            t0 = time.perf_counter()
            model(xi)
            times.append(time.perf_counter() - t0)
    times = np.array(times)
    return {
        "mean_ms": float(times.mean() * 1e3),
        "std_ms": float(times.std() * 1e3),
        "median_ms": float(np.median(times) * 1e3),
        "n_runs": n_runs,
        "batch_size": 1,
        "device": "cpu",
    }


# ── Plots (padrão TCC: sem grid, sem spines sup/dir, 300 dpi, pt-BR) ────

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


def plot_training_curve(history: dict, out: Path) -> None:
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(6.0, 4.0))
    epochs = np.arange(1, len(history["train_loss"]) + 1)
    ax.semilogy(epochs, history["train_loss"], color="#1f77b4", label="Treino")
    ax.semilogy(epochs, history["val_loss"], color="#d62728", label="Validação")
    ax.set_xlabel("Época")
    ax.set_ylabel("Perda L2 relativa")
    ax.legend(frameon=False)
    fig.savefig(out)
    plt.close(fig)


def plot_pred_vs_true(
    pred_phys: np.ndarray, true_phys: np.ndarray, metrics: dict, out: Path
) -> None:
    import matplotlib.pyplot as plt

    fig, axes = plt.subplots(1, 3, figsize=(12.0, 4.0))
    for c, name in enumerate(FIELD_NAMES):
        ax = axes[c]
        t = true_phys[..., c].ravel()
        p = pred_phys[..., c].ravel()
        rng = np.random.default_rng(SEED)
        sel = rng.choice(t.size, size=min(20000, t.size), replace=False)
        ax.plot(
            [t.min(), t.max()], [t.min(), t.max()],
            color="black", lw=0.8, ls="--", zorder=1,
        )
        ax.scatter(t[sel], p[sel], s=2, alpha=0.15, color="#1f77b4", zorder=2)
        r2 = metrics["per_variable"][name]["r2"]
        ax.set_title(f"{FIELD_LABELS_PT[name]}\n$R^2$ = {r2:.4f}", fontsize=10)
        ax.set_xlabel("FEM (real)")
        if c == 0:
            ax.set_ylabel("FNO (predito)")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_profiles(
    pred_phys: np.ndarray,
    true_phys: np.ndarray,
    z: np.ndarray,
    t_norm: np.ndarray,
    test_idx: np.ndarray,
    sample_t_end: np.ndarray,
    out: Path,
    n_examples: int = 3,
) -> None:
    import matplotlib.pyplot as plt

    rng = np.random.default_rng(SEED)
    examples = rng.choice(pred_phys.shape[0], size=n_examples, replace=False)
    t_fracs = [0.1, 0.5, 1.0]
    t_ids = [int(np.argmin(np.abs(t_norm - f))) for f in t_fracs]
    colors = ["#1f77b4", "#d62728", "#2ca02c"]

    fig, axes = plt.subplots(3, n_examples, figsize=(4.0 * n_examples, 10.0))
    for col, ex in enumerate(examples):
        t_end = sample_t_end[test_idx[ex]]
        for row, name in enumerate(FIELD_NAMES):
            ax = axes[row, col]
            for ti, color in zip(t_ids, colors):
                t_s = t_norm[ti] * t_end
                ax.plot(
                    true_phys[ex, ti, :, row], z, color=color, lw=1.4,
                    label=f"FEM, t = {t_s:.3g} s",
                )
                ax.plot(
                    pred_phys[ex, ti, :, row], z, color=color, lw=1.4,
                    ls="--", label=f"FNO, t = {t_s:.3g} s",
                )
            ax.set_xlabel(FIELD_LABELS_PT[name])
            if col == 0:
                ax.set_ylabel("Profundidade z [m]")
            if row == 0:
                ax.set_title(
                    f"Amostra de teste #{test_idx[ex]}", fontsize=10
                )
            if row == 0 and col == 0:
                ax.legend(frameon=False, fontsize=6.5)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


# ── MLflow ───────────────────────────────────────────────────────────────

def setup_mlflow(experiment: str = "fno_fem") -> tuple:
    """Returns (mlflow module or None, tracking_ok, problem_str)."""
    try:
        import mlflow

        uri = os.environ.get("MLFLOW_TRACKING_URI", "")
        if uri:
            mlflow.set_tracking_uri(uri)
            mlflow.set_experiment(experiment)
            return mlflow, True, ""
        raise RuntimeError("MLFLOW_TRACKING_URI not set")
    except Exception as exc:  # noqa: BLE001
        problem = f"MLflow server tracking unavailable ({exc}); using file: fallback"
        print(f"[mlflow] {problem}")
        try:
            import mlflow

            mlflow.set_tracking_uri(f"file:{REPO_ROOT / 'data' / 'models' / 'fem' / 'mlruns_local'}")
            mlflow.set_experiment(experiment)
            return mlflow, False, problem
        except Exception as exc2:  # noqa: BLE001
            return None, False, f"{problem}; file fallback also failed ({exc2})"


def mlflow_safe(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except Exception as exc:  # noqa: BLE001
        print(f"[mlflow] call failed: {exc}")
        return None


# ── HPO ──────────────────────────────────────────────────────────────────

def run_hpo(
    loaders: dict,
    device: torch.device,
    n_trials: int,
    hpo_epochs: int,
    mlflow_mod,
) -> dict:
    import optuna

    optuna.logging.set_verbosity(optuna.logging.WARNING)

    def objective(trial: "optuna.Trial") -> float:
        config = {
            "modes": trial.suggest_int("modes", 8, 16),
            "width": trial.suggest_int("width", 32, 96, step=16),
            "n_layers": trial.suggest_int("n_layers", 3, 5),
            "lr": trial.suggest_float("lr", 1e-4, 3e-3, log=True),
            "weight_decay": trial.suggest_float("weight_decay", 1e-6, 1e-4, log=True),
        }
        set_seed(SEED)
        model = build_model(config).to(device)
        print(f"[hpo] trial {trial.number}: {config}")
        result = train_model(
            model, loaders, config, epochs=hpo_epochs, patience=8,
            device=device, optuna_trial=trial,
        )
        if mlflow_mod is not None:
            with mlflow_mod.start_run(run_name=f"hpo_trial_{trial.number}", nested=True):
                mlflow_safe(mlflow_mod.log_params, config)
                mlflow_safe(
                    mlflow_mod.log_metrics,
                    {
                        "best_val_rel_l2": result["best_val_loss"],
                        "best_epoch": result["best_epoch"],
                        "train_time_s": result["train_time_s"],
                    },
                )
        return result["best_val_loss"]

    sampler = optuna.samplers.TPESampler(seed=SEED)
    pruner = optuna.pruners.MedianPruner(n_startup_trials=4, n_warmup_steps=10)
    study = optuna.create_study(
        study_name="fno_fem_hpo", direction="minimize", sampler=sampler, pruner=pruner
    )
    # Trial 0 = the research-project reference configuration.
    study.enqueue_trial(REFERENCE_CONFIG)
    study.optimize(objective, n_trials=n_trials, catch=())

    trials_out = [
        {
            "number": t.number,
            "state": str(t.state).split(".")[-1],
            "params": t.params,
            "value": (None if t.value is None else float(t.value)),
        }
        for t in study.trials
    ]
    ref_trial = next(
        (t for t in study.trials if t.params == REFERENCE_CONFIG and t.value is not None),
        None,
    )
    ref_val = float(ref_trial.value) if ref_trial is not None else None
    best_val = float(study.best_value)
    best_params = dict(study.best_params)

    # Keep the reference config unless the HPO best improves it by > 5% rel.
    if ref_val is not None and best_val < ref_val * 0.95:
        chosen, reason = best_params, (
            f"HPO best ({best_val:.5f}) improves the reference ({ref_val:.5f}) "
            f"by more than 5% relative"
        )
    elif ref_val is not None:
        chosen, reason = dict(REFERENCE_CONFIG), (
            f"HPO best ({best_val:.5f}) does not improve the reference "
            f"({ref_val:.5f}) by more than 5% relative; keeping the "
            f"project-specified 4 layers / 12 modes / width 64"
        )
    else:
        chosen, reason = best_params, "reference trial pruned/failed; using HPO best"

    return {
        "n_trials": n_trials,
        "hpo_epochs": hpo_epochs,
        "objective": "validation per-sample mean relative L2 (normalised fields)",
        "sampler": "TPESampler(seed=42)",
        "pruner": "MedianPruner(n_startup_trials=4, n_warmup_steps=10)",
        "best_params": best_params,
        "best_val_rel_l2": best_val,
        "reference_params": dict(REFERENCE_CONFIG),
        "reference_val_rel_l2": ref_val,
        "chosen_config": chosen,
        "choice_reason": reason,
        "trials": trials_out,
    }


# ── Main ─────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--h5", type=Path,
                        default=REPO_ROOT / "data/training/fem/training_data.h5")
    parser.add_argument("--output-dir", type=Path,
                        default=REPO_ROOT / "data/models/fem")
    parser.add_argument("--plots-dir", type=Path,
                        default=REPO_ROOT / "resultados/ml/fno")
    parser.add_argument("--hpo-trials", type=int, default=0,
                        help="Optuna trials (0 = skip HPO, use reference config)")
    parser.add_argument("--hpo-epochs", type=int, default=40)
    parser.add_argument("--epochs", type=int, default=300)
    parser.add_argument("--patience", type=int, default=10)
    parser.add_argument("--smoke", action="store_true",
                        help="3-epoch pipeline check (separate artefact names)")
    args = parser.parse_args()

    if args.smoke:
        args.epochs, args.hpo_trials = 3, 0
    prefix = "fno_fem_smoke" if args.smoke else "fno_fem"

    set_seed(SEED)
    torch.set_num_threads(int(os.environ.get("OMP_NUM_THREADS", "2")))
    device = torch.device("cpu")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.plots_dir.mkdir(parents=True, exist_ok=True)

    print(f"[data] loading {args.h5}")
    data = load_dataset(args.h5)
    tensors = build_tensors(data)
    loaders = make_loaders(tensors, data["splits"])
    n_tr, n_va, n_te = (len(data["splits"][s]) for s in ("train", "validation", "test"))
    print(f"[data] split train/val/test = {n_tr}/{n_va}/{n_te} (HDF5 attrs, seed 42)")

    mlflow_mod, tracking_ok, mlflow_problem = setup_mlflow()

    summary: dict = {
        "model": "FNO2d over the (t_norm, z) grid",
        "mapping": {
            "input": "(B, 50, 33, 7): [k*, E*, nu*, alpha*, phi*, t_norm, z] "
                     "(k, E min-max in log10 space; others min-max; params "
                     "broadcast over the grid)",
            "output": "(B, 50, 33, 3): [pressure, uz, von_mises], z-scored "
                      "with train-split stats",
            "rationale": "FNO2d already exists in backend/solver/fno_model.py; "
                         "the (t, z) formulation honours the 12-modes-per-axis "
                         "spec (z axis: 33 nodes -> 17 rfft coeffs >= 16) and "
                         "predicts the full consolidation history in one "
                         "forward pass. Physical times follow from "
                         "t_end = 2.0 H^2 / cv(params).",
        },
        "dataset": {
            "h5": str(args.h5),
            "n_samples": int(tensors["X"].shape[0]),
            "grid": [50, 33],
            "split": {"train": n_tr, "validation": n_va, "test": n_te},
            "split_source": "HDF5 attrs train/validation/test_indices (seed 42)",
        },
        "acceptance_criteria": {
            **ACCEPTANCE,
            "source": "Phase-2 protocol default (R2 >= 0.90, per-sample mean "
                      "relative L2 <= 10% per output variable on the test split); "
                      "docs/data-science/validation-benchmarks.md only defines "
                      "benchmark-vs-analytical tolerances (FNO Terzaghi < 5%), "
                      "which is a separate validation protocol.",
        },
        "seed": SEED,
        "batch_size": BATCH_SIZE,
        "mlflow": {
            "experiment": "fno_fem",
            "server_tracking_ok": tracking_ok,
            "problem": mlflow_problem or None,
        },
    }

    # ── HPO ──────────────────────────────────────────────────────────
    if args.hpo_trials > 0:
        print(f"\n[hpo] {args.hpo_trials} trials x <= {args.hpo_epochs} epochs")
        parent_ctx = (
            mlflow_mod.start_run(run_name="fno_hpo_study")
            if mlflow_mod is not None
            else None
        )
        try:
            hpo = run_hpo(loaders, device, args.hpo_trials, args.hpo_epochs, mlflow_mod)
            if parent_ctx is not None:
                mlflow_safe(mlflow_mod.log_params,
                            {f"best_{k}": v for k, v in hpo["best_params"].items()})
                mlflow_safe(mlflow_mod.log_metrics,
                            {"best_val_rel_l2": hpo["best_val_rel_l2"]})
                summary.setdefault("mlflow", {})["hpo_run_id"] = (
                    mlflow_mod.active_run().info.run_id
                )
        finally:
            if parent_ctx is not None:
                mlflow_safe(mlflow_mod.end_run)
        hpo_path = args.output_dir / f"{prefix}_hpo_study.json"
        hpo_path.write_text(json.dumps(hpo, indent=2))
        print(f"[hpo] chosen config: {hpo['chosen_config']} ({hpo['choice_reason']})")
        chosen_config = hpo["chosen_config"]
        summary["hpo"] = {k: v for k, v in hpo.items() if k != "trials"}
        summary["hpo"]["study_json"] = str(hpo_path)
    else:
        chosen_config = dict(REFERENCE_CONFIG)
        summary["hpo"] = {"skipped": True, "chosen_config": chosen_config}

    # ── Final + MC Dropout models ────────────────────────────────────
    fem_baseline_s = data["fem_wall_time_mean_s"]
    variants = [("final", False), ("mc_dropout", True)]
    test_idx = data["splits"]["test"]
    x_test = tensors["X"][test_idx]
    y_test_norm = tensors["Y"][test_idx].numpy()

    for tag, use_mc in variants:
        name = f"{prefix}_{tag}" if tag != "final" else prefix
        print(f"\n[train] {name}: config={chosen_config}, mc_dropout={use_mc}")
        set_seed(SEED)
        model = build_model(chosen_config, mc_dropout=use_mc).to(device)
        n_params = model.count_parameters()
        print(f"[train] trainable parameters: {n_params:,}")

        run_ctx = (
            mlflow_mod.start_run(run_name=name) if mlflow_mod is not None else None
        )
        run_id = None
        try:
            if run_ctx is not None:
                run_id = mlflow_mod.active_run().info.run_id
                mlflow_safe(mlflow_mod.log_params, {
                    **chosen_config,
                    "mc_dropout": use_mc,
                    "dropout_p": 0.1 if use_mc else 0.0,
                    "batch_size": BATCH_SIZE,
                    "epochs_max": args.epochs,
                    "patience": args.patience,
                    "seed": SEED,
                    "n_parameters": n_params,
                    "arch": "FNO2dMCDropout" if use_mc else "FNO2d",
                })
            result = train_model(
                model, loaders, chosen_config, epochs=args.epochs,
                patience=args.patience, device=device,
                mlflow_mod=mlflow_mod, log_epochs=run_ctx is not None,
            )

            # Test evaluation (denormalised metrics).
            pred_norm = predict(model, x_test, device)
            metrics = compute_metrics(
                pred_norm, y_test_norm, tensors["field_mean"], tensors["field_std"]
            )
            inference = measure_inference(model, x_test, device)
            speedup = fem_baseline_s / (inference["mean_ms"] / 1e3)

            ckpt_path = args.output_dir / f"{name}.pt"
            torch.save(
                {
                    "model_state_dict": model.state_dict(),
                    "arch": "FNO2dMCDropout" if use_mc else "FNO2d",
                    "config": {
                        "in_channels": 7,
                        "out_channels": 3,
                        "modes1": chosen_config["modes"],
                        "modes2": chosen_config["modes"],
                        "width": chosen_config["width"],
                        "n_layers": chosen_config["n_layers"],
                        **({"dropout_p": 0.1} if use_mc else {}),
                    },
                    "mc_dropout": use_mc,
                    "train_config": {**chosen_config, "batch_size": BATCH_SIZE,
                                     "patience": args.patience, "seed": SEED},
                    "scalers": tensors["scalers"],
                    "best_epoch": result["best_epoch"],
                    "best_val_loss": result["best_val_loss"],
                },
                ckpt_path,
            )

            block = {
                "arch": "FNO2dMCDropout" if use_mc else "FNO2d",
                "hyperparameters": {**chosen_config, "batch_size": BATCH_SIZE,
                                    **({"dropout_p": 0.1} if use_mc else {})},
                "n_parameters": n_params,
                "training": {
                    "best_epoch": result["best_epoch"],
                    "stopped_epoch": result["stopped_epoch"],
                    "best_val_rel_l2": result["best_val_loss"],
                    "train_time_s": round(result["train_time_s"], 1),
                    "epochs_max": args.epochs,
                    "patience": args.patience,
                },
                "test_metrics": metrics,
                "inference": {
                    **inference,
                    "fem_baseline_s_per_sample": fem_baseline_s,
                    "fem_baseline_source": "FEM [4,4,32], 50 passos, 1 processo "
                                           "(media de sample_wall_time_s, N=500)",
                    "speedup_vs_fem": round(speedup, 1),
                },
                "checkpoint": str(ckpt_path),
                "mlflow_run_id": run_id,
            }
            summary[f"{tag}_model"] = block
            # Persist history for plotting.
            if tag == "final":
                final_history = result["history"]
                final_pred_norm = pred_norm

            if run_ctx is not None:
                flat = {}
                for v, m in metrics["per_variable"].items():
                    for k in ("r2", "rel_l2", "mae", "rmse"):
                        flat[f"test_{k}_{v}"] = m[k]
                flat["test_r2_aggregate"] = metrics["aggregate_mean_of_variables"]["r2"]
                flat["test_rel_l2_aggregate"] = (
                    metrics["aggregate_mean_of_variables"]["rel_l2"]
                )
                flat["inference_ms_batch1"] = inference["mean_ms"]
                flat["speedup_vs_fem"] = speedup
                mlflow_safe(mlflow_mod.log_metrics, flat)
                mlflow_safe(mlflow_mod.log_artifact, str(ckpt_path))

            print(f"[eval] {name} test metrics (physical units):")
            for v, m in metrics["per_variable"].items():
                print(
                    f"    {v:<13} R2={m['r2']:.4f}  relL2={m['rel_l2']:.4f}  "
                    f"MAE={m['mae']:.4g}  RMSE={m['rmse']:.4g}  "
                    f"{'PASS' if m['passes_acceptance'] else 'FAIL'}"
                )
            print(f"    inference: {inference['mean_ms']:.2f} ms/sample "
                  f"(speedup vs FEM: {speedup:.0f}x)")
        finally:
            if run_ctx is not None:
                mlflow_safe(mlflow_mod.end_run)

    # ── MC Dropout UQ sanity check ───────────────────────────────────
    print("\n[uq] MC Dropout sanity: 50 stochastic passes on 10 test samples")
    mc_model = build_model(chosen_config, mc_dropout=True).to(device)
    mc_ckpt = torch.load(
        args.output_dir / f"{prefix}_mc_dropout.pt", weights_only=False
    )
    mc_model.load_state_dict(mc_ckpt["model_state_dict"])
    mc_model.train()  # keep dropout active
    xs = x_test[:10].to(device)
    with torch.no_grad():
        stack = torch.stack([mc_model(xs) for _ in range(50)])  # (50, 10, T, Z, 3)
    pred_std_norm = stack.std(dim=0).mean().item()
    summary["mc_dropout_model"]["uq_sanity"] = {
        "n_forward_passes": 50,
        "n_samples": 10,
        "mean_predictive_std_normalized": pred_std_norm,
        "note": "dropout ativo em model.train(); std > 0 confirma estocasticidade",
    }
    print(f"[uq] mean predictive std (normalised space): {pred_std_norm:.4f}")

    # ── Scalers + summary + plots ────────────────────────────────────
    scalers_path = args.output_dir / f"{prefix}_scalers.json"
    scalers_path.write_text(json.dumps(tensors["scalers"], indent=2))
    summary["scalers"] = str(scalers_path)

    _style()
    field_mean, field_std = tensors["field_mean"], tensors["field_std"]
    pred_phys = final_pred_norm * field_std + field_mean
    true_phys = y_test_norm * field_std + field_mean
    p1 = args.plots_dir / f"{prefix}_curva_treino.png"
    p2 = args.plots_dir / f"{prefix}_predito_vs_real.png"
    p3 = args.plots_dir / f"{prefix}_perfis_teste.png"
    plot_training_curve(final_history, p1)
    plot_pred_vs_true(pred_phys, true_phys, summary["final_model"]["test_metrics"], p2)
    plot_profiles(
        pred_phys, true_phys, data["z"], data["t_norm"], test_idx,
        data["sample_t_end"], p3,
    )
    summary["plots"] = [str(p) for p in (p1, p2, p3)]
    print(f"[plots] saved: {p1.name}, {p2.name}, {p3.name}")

    summary_path = args.output_dir / f"{prefix}_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2))
    print(f"\n[done] summary: {summary_path}")

    if mlflow_mod is not None:
        with mlflow_mod.start_run(run_name=f"{prefix}_artifacts"):
            mlflow_safe(mlflow_mod.log_artifact, str(summary_path))
            mlflow_safe(mlflow_mod.log_artifact, str(scalers_path))
            for p in (p1, p2, p3):
                mlflow_safe(mlflow_mod.log_artifact, str(p))


if __name__ == "__main__":
    main()
