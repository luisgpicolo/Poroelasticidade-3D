#!/usr/bin/env python3
"""
End-to-end FNO training script for Biot poroelasticity surrogate model.

Loads HDF5 dataset with flat keys (parameters, pressure_fields, etc.),
builds FNO1d model, trains with Adam + cosine annealing, evaluates on test set.

Input mapping per sample:
  [k, E, nu, alpha, phi, z] -> [displacement(z), pressure(z), stress(z)]
  Using last timestep (t=-1) for simplicity.

Input shape:  (batch, 21, 6)   -- 21 z-nodes, 6 channels (5 params + z_coord)
Output shape: (batch, 21, 3)   -- 21 z-nodes, 3 fields (disp, pressure, stress)
"""

import json
import os
import sys
import time

import h5py
import numpy as np

import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset, Subset

# Add solver path for FNO model
sys.path.insert(0, "/app/solver")
from fno_model import FNO1d


# ── Dataset ──────────────────────────────────────────────────────────────

class BiotDataset(Dataset):
    """Dataset that maps [params, z] -> [disp, pressure, stress] at last timestep."""

    def __init__(self, h5_path):
        with h5py.File(h5_path, "r") as hf:
            self.params = np.array(hf["parameters"], dtype=np.float32)          # (500, 5)
            self.disp = np.array(hf["displacement_fields"], dtype=np.float32)   # (500, 50, 21)
            self.pressure = np.array(hf["pressure_fields"], dtype=np.float32)   # (500, 50, 21)
            self.stress = np.array(hf["stress_fields"], dtype=np.float32)       # (500, 50, 21)
            self.z_coords = np.array(hf["z_coords"], dtype=np.float32)          # (21,)
            self.t_coords = np.array(hf["t_coords"], dtype=np.float32)          # (50,)

        self.n_samples = self.params.shape[0]
        self.n_z = self.z_coords.shape[0]  # 21

        # Use last timestep
        self.disp_last = self.disp[:, -1, :]       # (500, 21)
        self.pressure_last = self.pressure[:, -1, :]
        self.stress_last = self.stress[:, -1, :]

        # Normalise parameters to [0, 1]
        self.param_min = self.params.min(axis=0)
        self.param_max = self.params.max(axis=0)
        self.param_range = self.param_max - self.param_min
        self.param_range[self.param_range < 1e-30] = 1.0

        # Normalise z to [0, 1]
        self.z_min = self.z_coords.min()
        self.z_max = self.z_coords.max()
        z_range = self.z_max - self.z_min
        if z_range < 1e-30:
            z_range = 1.0
        self.z_norm = (self.z_coords - self.z_min) / z_range  # (21,)

        # Compute output normalisation (mean/std per field)
        self.field_means = np.array([
            self.disp_last.mean(), self.pressure_last.mean(), self.stress_last.mean()
        ])
        self.field_stds = np.array([
            self.disp_last.std(), self.pressure_last.std(), self.stress_last.std()
        ])
        self.field_stds[self.field_stds < 1e-30] = 1.0

        print(f"[dataset] Loaded {self.n_samples} samples, {self.n_z} z-nodes")
        print(f"  Param ranges: min={self.param_min}, max={self.param_max}")
        print(f"  Field means: {self.field_means}")
        print(f"  Field stds:  {self.field_stds}")

    def __len__(self):
        return self.n_samples

    def __getitem__(self, idx):
        # Normalise params
        params_norm = (self.params[idx] - self.param_min) / self.param_range  # (5,)

        # Build input: (21, 6) = broadcast params (21, 5) + z_coord (21, 1)
        params_broadcast = np.tile(params_norm, (self.n_z, 1))  # (21, 5)
        z_col = self.z_norm[:, None]                             # (21, 1)
        x = np.concatenate([params_broadcast, z_col], axis=1)    # (21, 6)

        # Build output: (21, 3)
        d = (self.disp_last[idx] - self.field_means[0]) / self.field_stds[0]
        p = (self.pressure_last[idx] - self.field_means[1]) / self.field_stds[1]
        s = (self.stress_last[idx] - self.field_means[2]) / self.field_stds[2]
        y = np.stack([d, p, s], axis=-1)  # (21, 3)

        return torch.tensor(x, dtype=torch.float32), torch.tensor(y, dtype=torch.float32)


# ── Loss ─────────────────────────────────────────────────────────────────

class RelativeL2Loss(nn.Module):
    def forward(self, pred, target):
        batch_size = pred.shape[0]
        diff_norm = torch.norm(
            pred.reshape(batch_size, -1) - target.reshape(batch_size, -1), dim=1
        )
        target_norm = torch.norm(target.reshape(batch_size, -1), dim=1)
        return (diff_norm / (target_norm + 1e-8)).mean()


# ── Metrics ──────────────────────────────────────────────────────────────

def compute_metrics(pred_np, target_np):
    """Compute R2, relative L2, MAE on numpy arrays."""
    diff = pred_np - target_np

    # Overall R2
    ss_res = np.sum(diff ** 2)
    ss_tot = np.sum((target_np - target_np.mean()) ** 2)
    r2 = 1.0 - ss_res / (ss_tot + 1e-10)

    # Overall relative L2
    rel_l2 = np.linalg.norm(diff) / (np.linalg.norm(target_np) + 1e-10)

    # MAE
    mae = np.abs(diff).mean()

    # Per-field metrics
    field_names = ["displacement", "pressure", "stress"]
    per_field = {}
    for f, name in enumerate(field_names):
        d_f = diff[..., f]
        t_f = target_np[..., f]
        ss_r = np.sum(d_f ** 2)
        ss_t = np.sum((t_f - t_f.mean()) ** 2)
        per_field[f"r2_{name}"] = float(1.0 - ss_r / (ss_t + 1e-10))
        per_field[f"rel_l2_{name}"] = float(np.linalg.norm(d_f) / (np.linalg.norm(t_f) + 1e-10))
        per_field[f"mae_{name}"] = float(np.abs(d_f).mean())

    return {
        "r2": float(r2),
        "relative_l2": float(rel_l2),
        "mae": float(mae),
        **per_field,
    }


# ── Training ─────────────────────────────────────────────────────────────

def main():
    # Config
    H5_PATH = "/app/data/training/training_data.h5"
    MODEL_DIR = "/app/data/models"
    MODEL_PATH = os.path.join(MODEL_DIR, "fno_biot.pt")
    EPOCHS = 100
    PATIENCE = 10  # early stopping: epochs without val_loss improvement
    BATCH_SIZE = 20
    LR = 1e-3
    MODES = 10  # must be <= grid_size//2 = 21//2 = 10
    WIDTH = 64
    N_LAYERS = 4
    IN_CHANNELS = 6
    OUT_CHANNELS = 3
    SEED = 42

    os.makedirs(MODEL_DIR, exist_ok=True)

    torch.manual_seed(SEED)
    np.random.seed(SEED)

    device = torch.device("cpu")  # CPU-only container
    print(f"[train] Device: {device}")
    print(f"[train] PyTorch: {torch.__version__}")

    # ── Load data ────────────────────────────────────────────────────
    dataset = BiotDataset(H5_PATH)

    # Split 70/15/15
    n = len(dataset)
    n_train = int(0.70 * n)  # 350
    n_val = int(0.15 * n)    # 75
    n_test = n - n_train - n_val  # 75

    indices = np.arange(n)
    np.random.shuffle(indices)
    train_idx = indices[:n_train]
    val_idx = indices[n_train:n_train + n_val]
    test_idx = indices[n_train + n_val:]

    train_set = Subset(dataset, train_idx.tolist())
    val_set = Subset(dataset, val_idx.tolist())
    test_set = Subset(dataset, test_idx.tolist())

    train_loader = DataLoader(train_set, batch_size=BATCH_SIZE, shuffle=True, drop_last=True)
    val_loader = DataLoader(val_set, batch_size=BATCH_SIZE, shuffle=False)
    test_loader = DataLoader(test_set, batch_size=BATCH_SIZE, shuffle=False)

    print(f"[train] Split: train={n_train}, val={n_val}, test={n_test}")

    # ── Build model ──────────────────────────────────────────────────
    model = FNO1d(
        in_channels=IN_CHANNELS,
        out_channels=OUT_CHANNELS,
        modes=MODES,
        width=WIDTH,
        n_layers=N_LAYERS,
    ).to(device)

    n_params = model.count_parameters()
    print(f"[train] Model: FNO1d(in={IN_CHANNELS}, out={OUT_CHANNELS}, "
          f"modes={MODES}, width={WIDTH}, layers={N_LAYERS})")
    print(f"[train] Trainable parameters: {n_params:,}")

    # ── Loss, optimiser, scheduler ───────────────────────────────────
    loss_fn = RelativeL2Loss()
    optimizer = torch.optim.Adam(model.parameters(), lr=LR, weight_decay=1e-5)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=EPOCHS, eta_min=LR * 0.01)

    # ── Training loop ────────────────────────────────────────────────
    best_val_loss = float("inf")
    epochs_no_improve = 0
    stopped_epoch = 0
    history = {"train_loss": [], "val_loss": [], "val_r2": [], "lr": []}

    print(f"\n{'='*70}")
    print(f"  FNO Training -- {EPOCHS} epochs, batch={BATCH_SIZE}, lr={LR}")
    print(f"{'='*70}\n")

    t_start = time.time()

    for epoch in range(1, EPOCHS + 1):
        # Train
        model.train()
        train_loss_sum = 0.0
        n_batches = 0
        for x, y in train_loader:
            x, y = x.to(device), y.to(device)
            optimizer.zero_grad()
            y_pred = model(x)
            loss = loss_fn(y_pred, y)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            train_loss_sum += loss.item()
            n_batches += 1
        train_loss = train_loss_sum / max(n_batches, 1)

        # Validate
        model.eval()
        val_loss_sum = 0.0
        val_preds, val_targets = [], []
        with torch.no_grad():
            for x, y in val_loader:
                x, y = x.to(device), y.to(device)
                y_pred = model(x)
                val_loss_sum += loss_fn(y_pred, y).item()
                val_preds.append(y_pred.cpu())
                val_targets.append(y.cpu())
        val_loss = val_loss_sum / max(len(val_loader), 1)

        val_pred_cat = torch.cat(val_preds, dim=0).numpy()
        val_tgt_cat = torch.cat(val_targets, dim=0).numpy()
        val_metrics = compute_metrics(val_pred_cat, val_tgt_cat)

        current_lr = optimizer.param_groups[0]["lr"]
        scheduler.step()

        # Record
        history["train_loss"].append(train_loss)
        history["val_loss"].append(val_loss)
        history["val_r2"].append(val_metrics["r2"])
        history["lr"].append(current_lr)

        # Checkpoint best
        is_best = val_loss < best_val_loss
        if is_best:
            best_val_loss = val_loss
            epochs_no_improve = 0
            checkpoint = {
                "epoch": epoch,
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "best_val_loss": best_val_loss,
                "config": {
                    "in_channels": IN_CHANNELS,
                    "out_channels": OUT_CHANNELS,
                    "modes": MODES,
                    "width": WIDTH,
                    "n_layers": N_LAYERS,
                },
                "normalisation": {
                    "param_min": dataset.param_min.tolist(),
                    "param_max": dataset.param_max.tolist(),
                    "field_means": dataset.field_means.tolist(),
                    "field_stds": dataset.field_stds.tolist(),
                    "z_min": float(dataset.z_min),
                    "z_max": float(dataset.z_max),
                },
            }
            torch.save(checkpoint, MODEL_PATH)
        else:
            epochs_no_improve += 1

        # Log
        if epoch % 5 == 0 or epoch == 1 or is_best:
            elapsed = time.time() - t_start
            best_marker = " *BEST*" if is_best else ""
            print(
                f"  Epoch {epoch:>3}/{EPOCHS}  |  "
                f"train={train_loss:.6f}  val={val_loss:.6f}  |  "
                f"R2={val_metrics['r2']:.4f}  relL2={val_metrics['relative_l2']:.4f}  |  "
                f"lr={current_lr:.2e}  |  {elapsed:.1f}s{best_marker}"
            )

        stopped_epoch = epoch
        if epochs_no_improve >= PATIENCE:
            print(f"  Early stopping at epoch {epoch} (patience={PATIENCE})")
            break

    total_time = time.time() - t_start
    print(f"\n[train] Training completed in {total_time:.1f}s "
          f"({stopped_epoch} epochs)")
    print(f"[train] Best validation loss: {best_val_loss:.6f}")

    # ── Test set evaluation ──────────────────────────────────────────
    print(f"\n{'='*70}")
    print("  Test Set Evaluation")
    print(f"{'='*70}\n")

    # Load best model
    best_ckpt = torch.load(MODEL_PATH, weights_only=False)
    model.load_state_dict(best_ckpt["model_state_dict"])
    model.eval()

    test_preds, test_targets = [], []
    inference_times = []

    with torch.no_grad():
        for x, y in test_loader:
            x, y = x.to(device), y.to(device)

            # Measure inference time per sample
            t0 = time.time()
            y_pred = model(x)
            t1 = time.time()
            per_sample_ms = (t1 - t0) / x.shape[0] * 1000.0
            inference_times.append(per_sample_ms)

            test_preds.append(y_pred.cpu())
            test_targets.append(y.cpu())

    test_pred_np = torch.cat(test_preds, dim=0).numpy()
    test_tgt_np = torch.cat(test_targets, dim=0).numpy()
    test_metrics = compute_metrics(test_pred_np, test_tgt_np)

    avg_inference_ms = np.mean(inference_times)

    print("  Test Metrics:")
    print(f"    R2 (overall):       {test_metrics['r2']:.6f}")
    print(f"    Relative L2:        {test_metrics['relative_l2']:.6f}")
    print(f"    MAE:                {test_metrics['mae']:.6f}")
    print(f"    R2 displacement:    {test_metrics['r2_displacement']:.6f}")
    print(f"    R2 pressure:        {test_metrics['r2_pressure']:.6f}")
    print(f"    R2 stress:          {test_metrics['r2_stress']:.6f}")
    print(f"    Inference time:     {avg_inference_ms:.3f} ms/sample")

    # ── Verification ─────────────────────────────────────────────────
    print(f"\n{'='*70}")
    print("  Verification")
    print(f"{'='*70}\n")

    ckpt_exists = os.path.exists(MODEL_PATH)
    r2_positive = test_metrics["r2"] > 0
    fast_inference = avg_inference_ms < 10.0

    print(f"  [{'PASS' if ckpt_exists else 'FAIL'}] Checkpoint exists: {MODEL_PATH}")
    print(f"  [{'PASS' if r2_positive else 'FAIL'}] R2 > 0: {test_metrics['r2']:.6f}")
    print(f"  [{'PASS' if fast_inference else 'FAIL'}] Inference < 10ms: {avg_inference_ms:.3f} ms/sample")

    all_pass = ckpt_exists and r2_positive and fast_inference
    print(f"\n  Overall: {'ALL CHECKS PASSED' if all_pass else 'SOME CHECKS FAILED'}")

    # ── Save results summary ─────────────────────────────────────────
    summary = {
        "training": {
            "epochs": EPOCHS,
            "stopped_epoch": stopped_epoch,
            "early_stopping_patience": PATIENCE,
            "best_val_loss": float(best_val_loss),
            "total_time_s": round(total_time, 1),
            "model_parameters": n_params,
        },
        "test_metrics": test_metrics,
        "inference_time_ms": round(avg_inference_ms, 3),
        "history": {k: [float(v) for v in vs] for k, vs in history.items()},
        "verification": {
            "checkpoint_exists": bool(ckpt_exists),
            "r2_positive": bool(r2_positive),
            "fast_inference": bool(fast_inference),
            "all_passed": bool(all_pass),
        },
    }

    summary_path = os.path.join(MODEL_DIR, "training_summary.json")
    with open(summary_path, "w") as f:
        json.dump(summary, f, indent=2)
    print(f"\n[train] Summary saved to {summary_path}")

    # Copy checkpoint info
    ckpt_size = os.path.getsize(MODEL_PATH) / (1024 * 1024)
    print(f"[train] Checkpoint size: {ckpt_size:.1f} MB")


if __name__ == "__main__":
    main()
