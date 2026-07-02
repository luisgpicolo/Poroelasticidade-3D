#!/usr/bin/env python3
"""
End-to-end PINN training script for Biot poroelasticity.

Physics-Informed Neural Network (MLP + PDE residual loss) for Biot's consolidation.

Input:  [k, E, nu, alpha, phi, z] (6 features, normalised)
Output: [displacement, pressure, stress] (3 outputs, normalised)

PDE residual: Biot's 1D consolidation diffusion equation
  dp/dt ~ (k / mu) * d2p/dz2

Total loss = data_weight * MSE_data + pde_weight * PDE_residual
"""

import json
import os
import sys
import time

import h5py
import numpy as np

import torch
import torch.nn as nn
from torch.utils.data import DataLoader, Dataset, Subset


# ── PINN Model ────────────────────────────────────────────────────────────

class BiotPINN(nn.Module):
    """MLP with tanh activations for physics-informed learning."""

    def __init__(self, in_features=6, out_features=3, hidden_layers=None):
        super().__init__()
        if hidden_layers is None:
            hidden_layers = [64, 64, 64]

        layers = []
        prev = in_features
        for h in hidden_layers:
            layers.append(nn.Linear(prev, h))
            layers.append(nn.Tanh())
            prev = h
        layers.append(nn.Linear(prev, out_features))
        self.net = nn.Sequential(*layers)

    def forward(self, x):
        return self.net(x)

    def count_parameters(self):
        return sum(p.numel() for p in self.parameters() if p.requires_grad)


# ── Dataset ───────────────────────────────────────────────────────────────

class BiotDataset(Dataset):
    """Dataset that maps [params, z] -> [disp, pressure, stress] at last timestep.

    Each sample is expanded to n_z rows (one per z-node), so total length = n_samples * n_z.
    This gives the PINN pointwise (z-dependent) training data.
    """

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
        self.z_range = z_range

        # Compute output normalisation (mean/std per field)
        self.field_means = np.array([
            self.disp_last.mean(), self.pressure_last.mean(), self.stress_last.mean()
        ])
        self.field_stds = np.array([
            self.disp_last.std(), self.pressure_last.std(), self.stress_last.std()
        ])
        self.field_stds[self.field_stds < 1e-30] = 1.0

        # Pre-build all (sample_idx, z_idx) -> flat input/output
        # Total points = n_samples * n_z
        self.total = self.n_samples * self.n_z

        print(f"[dataset] Loaded {self.n_samples} samples, {self.n_z} z-nodes")
        print(f"  Total pointwise samples: {self.total}")
        print(f"  Param ranges: min={self.param_min}, max={self.param_max}")
        print(f"  Field means: {self.field_means}")
        print(f"  Field stds:  {self.field_stds}")

    def __len__(self):
        return self.total

    def __getitem__(self, idx):
        sample_idx = idx // self.n_z
        z_idx = idx % self.n_z

        # Normalised params
        params_norm = (self.params[sample_idx] - self.param_min) / self.param_range  # (5,)

        # Input: [k_norm, E_norm, nu_norm, alpha_norm, phi_norm, z_norm]
        z_val = self.z_norm[z_idx]
        x = np.concatenate([params_norm, [z_val]])  # (6,)

        # Output: normalised [disp, pressure, stress]
        d = (self.disp_last[sample_idx, z_idx] - self.field_means[0]) / self.field_stds[0]
        p = (self.pressure_last[sample_idx, z_idx] - self.field_means[1]) / self.field_stds[1]
        s = (self.stress_last[sample_idx, z_idx] - self.field_means[2]) / self.field_stds[2]
        y = np.array([d, p, s], dtype=np.float32)

        # Also return raw (unnormalised) permeability for PDE residual
        k_raw = self.params[sample_idx, 0]  # permeability

        return (
            torch.tensor(x, dtype=torch.float32),
            torch.tensor(y, dtype=torch.float32),
            torch.tensor(k_raw, dtype=torch.float32),
        )


# ── PDE Residual ──────────────────────────────────────────────────────────

def pde_residual(model, x_colloc, k_raw, dataset, mu=0.001):
    """
    Compute PDE residual for Biot's consolidation diffusion equation.

    At steady state (last timestep), dp/dt -> 0, so we enforce:
        (k / mu) * d2p/dz2 ~ 0

    We use autograd to compute d2p/dz2 w.r.t. the z input (index 5).

    Args:
        model: BiotPINN model
        x_colloc: input tensor (batch, 6) with requires_grad=True
        k_raw: raw permeability values (batch,)
        dataset: BiotDataset for normalisation constants
        mu: fluid viscosity (Pa.s)

    Returns:
        PDE residual loss (scalar)
    """
    x_colloc = x_colloc.detach().requires_grad_(True)

    out = model(x_colloc)  # (batch, 3) -> [disp, pressure, stress]
    pressure_norm = out[:, 1]  # normalised pressure

    # Compute dp/dz using autograd
    dp_dz = torch.autograd.grad(
        outputs=pressure_norm,
        inputs=x_colloc,
        grad_outputs=torch.ones_like(pressure_norm),
        create_graph=True,
        retain_graph=True,
    )[0][:, 5]  # derivative w.r.t. z (index 5)

    # Compute d2p/dz2
    d2p_dz2 = torch.autograd.grad(
        outputs=dp_dz,
        inputs=x_colloc,
        grad_outputs=torch.ones_like(dp_dz),
        create_graph=True,
        retain_graph=True,
    )[0][:, 5]  # second derivative w.r.t. z

    # At steady state: (k/mu) * d2p/dz2 = 0
    # The coefficient k/mu scales the residual per sample
    # We use normalised pressure, so the residual is in normalised units
    # Scale k to a reasonable range for the loss
    k_norm = k_raw / k_raw.abs().max().clamp(min=1e-30)

    residual = k_norm * d2p_dz2

    return (residual ** 2).mean()


# ── Metrics ───────────────────────────────────────────────────────────────

def compute_metrics(pred_np, target_np):
    """Compute R2, MAE on numpy arrays (N, 3)."""
    diff = pred_np - target_np

    # Overall R2
    ss_res = np.sum(diff ** 2)
    ss_tot = np.sum((target_np - target_np.mean()) ** 2)
    r2 = 1.0 - ss_res / (ss_tot + 1e-10)

    # MAE
    mae = np.abs(diff).mean()

    # Relative L2
    rel_l2 = np.linalg.norm(diff) / (np.linalg.norm(target_np) + 1e-10)

    # Per-field metrics
    field_names = ["displacement", "pressure", "stress"]
    per_field = {}
    for f, name in enumerate(field_names):
        d_f = diff[:, f]
        t_f = target_np[:, f]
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


# ── Training ──────────────────────────────────────────────────────────────

def main():
    # Config
    H5_PATH = "/app/data/training/training_data.h5"
    META_PATH = "/app/data/training/metadata.json"
    MODEL_DIR = "/app/data/models"
    MODEL_PATH = os.path.join(MODEL_DIR, "pinn_biot.pt")
    EPOCHS = 200
    PATIENCE = 10  # early stopping: epochs without val_loss improvement
    BATCH_SIZE = 64
    LR = 1e-3
    HIDDEN_LAYERS = [64, 64, 64]
    IN_FEATURES = 6
    OUT_FEATURES = 3
    DATA_WEIGHT = 1.0
    PDE_WEIGHT = 0.1
    SEED = 42

    os.makedirs(MODEL_DIR, exist_ok=True)

    torch.manual_seed(SEED)
    np.random.seed(SEED)

    device = torch.device("cpu")
    print(f"[pinn] Device: {device}")
    print(f"[pinn] PyTorch: {torch.__version__}")

    # ── Load data ────────────────────────────────────────────────────
    dataset = BiotDataset(H5_PATH)

    # Load split indices from metadata.json
    with open(META_PATH, "r") as f:
        meta = json.load(f)

    train_sample_idx = meta["splits"]["train"]      # sample-level indices
    val_sample_idx = meta["splits"]["validation"]
    test_sample_idx = meta["splits"]["test"]

    n_z = dataset.n_z  # 21

    # Expand sample indices to pointwise indices (sample_idx * n_z + z_idx)
    def expand_indices(sample_indices):
        expanded = []
        for s in sample_indices:
            for z in range(n_z):
                expanded.append(s * n_z + z)
        return expanded

    train_idx = expand_indices(train_sample_idx)
    val_idx = expand_indices(val_sample_idx)
    test_idx = expand_indices(test_sample_idx)

    train_set = Subset(dataset, train_idx)
    val_set = Subset(dataset, val_idx)
    test_set = Subset(dataset, test_idx)

    train_loader = DataLoader(train_set, batch_size=BATCH_SIZE, shuffle=True, drop_last=True)
    val_loader = DataLoader(val_set, batch_size=BATCH_SIZE, shuffle=False)
    test_loader = DataLoader(test_set, batch_size=BATCH_SIZE, shuffle=False)

    n_train = len(train_idx)
    n_val = len(val_idx)
    n_test = len(test_idx)
    print(f"[pinn] Split (pointwise): train={n_train}, val={n_val}, test={n_test}")
    print(f"[pinn] Split (samples):   train={len(train_sample_idx)}, "
          f"val={len(val_sample_idx)}, test={len(test_sample_idx)}")

    # ── Build model ──────────────────────────────────────────────────
    model = BiotPINN(
        in_features=IN_FEATURES,
        out_features=OUT_FEATURES,
        hidden_layers=HIDDEN_LAYERS,
    ).to(device)

    n_params = model.count_parameters()
    print(f"[pinn] Model: BiotPINN(in={IN_FEATURES}, out={OUT_FEATURES}, "
          f"hidden={HIDDEN_LAYERS})")
    print(f"[pinn] Trainable parameters: {n_params:,}")

    # ── Loss, optimiser, scheduler ───────────────────────────────────
    mse_fn = nn.MSELoss()
    optimizer = torch.optim.Adam(model.parameters(), lr=LR, weight_decay=1e-5)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(
        optimizer, mode="min", factor=0.5, patience=15, min_lr=1e-6
    )

    # ── Training loop ────────────────────────────────────────────────
    best_val_loss = float("inf")
    epochs_no_improve = 0
    stopped_epoch = 0
    history = {
        "train_loss": [], "train_data_loss": [], "train_pde_loss": [],
        "val_loss": [], "val_r2": [], "lr": []
    }

    print(f"\n{'='*70}")
    print(f"  PINN Training -- {EPOCHS} epochs, batch={BATCH_SIZE}, lr={LR}")
    print(f"  data_weight={DATA_WEIGHT}, pde_weight={PDE_WEIGHT}")
    print(f"{'='*70}\n")

    t_start = time.time()

    for epoch in range(1, EPOCHS + 1):
        # Train
        model.train()
        train_loss_sum = 0.0
        train_data_sum = 0.0
        train_pde_sum = 0.0
        n_batches = 0

        for x, y, k_raw in train_loader:
            x, y, k_raw = x.to(device), y.to(device), k_raw.to(device)

            optimizer.zero_grad()

            # Data loss
            y_pred = model(x)
            data_loss = mse_fn(y_pred, y)

            # PDE residual loss
            pde_loss = pde_residual(model, x, k_raw, dataset)

            # Total loss
            loss = DATA_WEIGHT * data_loss + PDE_WEIGHT * pde_loss

            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()

            train_loss_sum += loss.item()
            train_data_sum += data_loss.item()
            train_pde_sum += pde_loss.item()
            n_batches += 1

        train_loss = train_loss_sum / max(n_batches, 1)
        train_data = train_data_sum / max(n_batches, 1)
        train_pde = train_pde_sum / max(n_batches, 1)

        # Validate
        model.eval()
        val_loss_sum = 0.0
        val_preds, val_targets = [], []
        with torch.no_grad():
            for x, y, k_raw in val_loader:
                x, y = x.to(device), y.to(device)
                y_pred = model(x)
                val_loss_sum += mse_fn(y_pred, y).item()
                val_preds.append(y_pred.cpu())
                val_targets.append(y.cpu())
        val_loss = val_loss_sum / max(len(val_loader), 1)

        val_pred_cat = torch.cat(val_preds, dim=0).numpy()
        val_tgt_cat = torch.cat(val_targets, dim=0).numpy()
        val_metrics = compute_metrics(val_pred_cat, val_tgt_cat)

        current_lr = optimizer.param_groups[0]["lr"]
        scheduler.step(val_loss)

        # Record
        history["train_loss"].append(train_loss)
        history["train_data_loss"].append(train_data)
        history["train_pde_loss"].append(train_pde)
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
                    "in_features": IN_FEATURES,
                    "out_features": OUT_FEATURES,
                    "hidden_layers": HIDDEN_LAYERS,
                    "activation": "tanh",
                    "model_type": "pinn",
                },
                "training_config": {
                    "data_weight": DATA_WEIGHT,
                    "pde_weight": PDE_WEIGHT,
                    "lr": LR,
                    "batch_size": BATCH_SIZE,
                    "epochs": EPOCHS,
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
        if epoch % 10 == 0 or epoch == 1 or is_best:
            elapsed = time.time() - t_start
            best_marker = " *BEST*" if is_best else ""
            print(
                f"  Epoch {epoch:>3}/{EPOCHS}  |  "
                f"loss={train_loss:.6f} (data={train_data:.6f} pde={train_pde:.6f})  |  "
                f"val={val_loss:.6f}  R2={val_metrics['r2']:.4f}  |  "
                f"lr={current_lr:.2e}  |  {elapsed:.1f}s{best_marker}"
            )

        stopped_epoch = epoch
        if epochs_no_improve >= PATIENCE:
            print(f"  Early stopping at epoch {epoch} (patience={PATIENCE})")
            break

    total_time = time.time() - t_start
    print(f"\n[pinn] Training completed in {total_time:.1f}s "
          f"({stopped_epoch} epochs)")
    print(f"[pinn] Best validation loss: {best_val_loss:.6f}")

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
        for x, y, k_raw in test_loader:
            x = x.to(device)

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
    print(f"    MAE displacement:   {test_metrics['mae_displacement']:.6f}")
    print(f"    MAE pressure:       {test_metrics['mae_pressure']:.6f}")
    print(f"    MAE stress:         {test_metrics['mae_stress']:.6f}")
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
        "model_type": "PINN (Physics-Informed Neural Network)",
        "architecture": {
            "type": "MLP",
            "hidden_layers": HIDDEN_LAYERS,
            "activation": "tanh",
            "in_features": IN_FEATURES,
            "out_features": OUT_FEATURES,
            "trainable_parameters": n_params,
        },
        "training": {
            "epochs": EPOCHS,
            "stopped_epoch": stopped_epoch,
            "early_stopping_patience": PATIENCE,
            "best_epoch": best_ckpt["epoch"],
            "best_val_loss": float(best_val_loss),
            "total_time_s": round(total_time, 1),
            "data_weight": DATA_WEIGHT,
            "pde_weight": PDE_WEIGHT,
            "lr": LR,
            "batch_size": BATCH_SIZE,
            "scheduler": "ReduceLROnPlateau",
        },
        "test_metrics": test_metrics,
        "inference_time_ms": round(avg_inference_ms, 3),
        "verification": {
            "checkpoint_exists": bool(ckpt_exists),
            "r2_positive": bool(r2_positive),
            "fast_inference": bool(fast_inference),
            "all_passed": bool(all_pass),
        },
    }

    summary_path = os.path.join(MODEL_DIR, "pinn_training_summary.json")
    with open(summary_path, "w") as f:
        json.dump(summary, f, indent=2)
    print(f"\n[pinn] Summary saved to {summary_path}")

    ckpt_size = os.path.getsize(MODEL_PATH) / (1024 * 1024)
    print(f"[pinn] Checkpoint size: {ckpt_size:.2f} MB")
    print(f"[pinn] Model saved to: {MODEL_PATH}")


if __name__ == "__main__":
    main()
