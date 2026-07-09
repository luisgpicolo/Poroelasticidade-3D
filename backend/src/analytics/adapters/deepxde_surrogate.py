"""DeepXDE adapter implementing the MLModelPort.

Provides FNO and PINN training/inference using PyTorch models from
the solver.fno_model module. Replaces the original DeepXDE stubs with
real training loops, physics-informed losses, and MC Dropout uncertainty.
"""

from __future__ import annotations

import io
import logging
import time
import uuid
from datetime import datetime
from typing import Any

import numpy as np
import numpy.typing as npt
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, TensorDataset, random_split

from ..domain.entities import (
    Prediction,
    SurrogateModelType,
    TrainingRun,
    TrainingStatus,
)

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Import the FNO architecture from the solver package; flag availability.
# Same pattern as src/simulation/adapters/fenicsx_solver.py — no sys.path
# manipulation, the ``solver`` package is imported like any other module.
# ---------------------------------------------------------------------------

_FNO_AVAILABLE = True
try:
    from solver.fno_model import FNO1d
except ImportError:
    _FNO_AVAILABLE = False
    FNO1d = None  # type: ignore[assignment, misc]
    logger.warning(
        "solver.fno_model not importable — FNO training/inference in "
        "DeepXDESurrogate is unavailable."
    )


def is_fno_available() -> bool:
    """Return True when the solver FNO architecture is importable."""
    return _FNO_AVAILABLE


def _require_fno() -> None:
    """Raise a clear error when the FNO architecture is missing."""
    if not _FNO_AVAILABLE:
        raise RuntimeError(
            "solver.fno_model.FNO1d is not importable; install the backend "
            "'solver' package to use FNO surrogates."
        )


# ═══════════════════════════════════════════════════════════════════════════
# FNO1d with MC Dropout for uncertainty quantification
# ═══════════════════════════════════════════════════════════════════════════

class FNO1dMCDropout(nn.Module):
    """FNO1d variant with dropout after each Fourier block for MC Dropout.

    At inference time, calling ``model.train()`` keeps dropout active so
    that repeated forward passes produce stochastic outputs whose spread
    quantifies epistemic uncertainty.

    Args:
        in_channels:  Input feature dimension.
        out_channels: Output field dimension.
        modes:        Number of Fourier modes to retain.
        width:        Hidden channel dimension.
        n_layers:     Number of Fourier layers.
        dropout_p:    Dropout probability after each Fourier block.
    """

    def __init__(
        self,
        in_channels: int = 6,
        out_channels: int = 3,
        modes: int = 12,
        width: int = 64,
        n_layers: int = 4,
        dropout_p: float = 0.1,
    ) -> None:
        super().__init__()
        _require_fno()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes = modes
        self.width = width
        self.n_layers = n_layers
        self.dropout_p = dropout_p

        # Build an internal FNO1d and wrap its Fourier blocks with dropout
        self._fno = FNO1d(
            in_channels=in_channels,
            out_channels=out_channels,
            modes=modes,
            width=width,
            n_layers=n_layers,
        )

        # Insert dropout layers (one per Fourier block)
        self.dropouts = nn.ModuleList([
            nn.Dropout(p=dropout_p) for _ in range(n_layers)
        ])

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """Forward pass with dropout after each Fourier block.

        Args:
            x: (batch, grid_size, in_channels)

        Returns:
            (batch, grid_size, out_channels)
        """
        # (B, S, C) -> (B, C, S) for Conv1d
        x = x.permute(0, 2, 1)
        x = self._fno.lifting(x)

        for block, drop in zip(self._fno.fourier_blocks, self.dropouts):
            x = block(x)
            x = drop(x)

        x = F.gelu(self._fno.proj1(x))
        x = self._fno.proj2(x)

        return x.permute(0, 2, 1)

    def count_parameters(self) -> int:
        return sum(p.numel() for p in self.parameters() if p.requires_grad)


# ═══════════════════════════════════════════════════════════════════════════
# PINN MLP architecture
# ═══════════════════════════════════════════════════════════════════════════

class BiotPINN(nn.Module):
    """Simple feedforward MLP with tanh activations for PINN training.

    The network maps input parameters and coordinates to solution fields,
    and is trained with a combined PDE residual + data-fitting loss.

    Args:
        in_dim:  Input dimension (parameters + coordinates).
        out_dim: Output dimension (solution fields).
        layers:  List of hidden layer widths.
    """

    def __init__(
        self,
        in_dim: int = 7,
        out_dim: int = 3,
        layers: list[int] | None = None,
    ) -> None:
        super().__init__()
        if layers is None:
            layers = [64, 64, 64]

        dims = [in_dim] + layers + [out_dim]
        modules: list[nn.Module] = []
        for i in range(len(dims) - 1):
            modules.append(nn.Linear(dims[i], dims[i + 1]))
            if i < len(dims) - 2:
                modules.append(nn.Tanh())
        self.net = nn.Sequential(*modules)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


# ═══════════════════════════════════════════════════════════════════════════
# Relative L2 loss (matches fno_training.py)
# ═══════════════════════════════════════════════════════════════════════════

class RelativeL2Loss(nn.Module):
    """Relative L2 norm: ||pred - target||_2 / ||target||_2."""

    def forward(self, pred: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
        batch_size = pred.shape[0]
        diff_norm = torch.norm(
            pred.reshape(batch_size, -1) - target.reshape(batch_size, -1), dim=1
        )
        target_norm = torch.norm(target.reshape(batch_size, -1), dim=1)
        return (diff_norm / (target_norm + 1e-8)).mean()


# ═══════════════════════════════════════════════════════════════════════════
# PINN PDE residual loss
# ═══════════════════════════════════════════════════════════════════════════

class BiotPDEResidualLoss(nn.Module):
    """PDE residual loss enforcing Biot consolidation equations.

    Computes equilibrium and fluid mass balance residuals via automatic
    differentiation, suitable for PINN training.

    Args:
        weight: Weighting factor for the PDE loss term.
    """

    def __init__(self, weight: float = 1.0) -> None:
        super().__init__()
        self.weight = weight

    def forward(
        self,
        x: torch.Tensor,
        model: nn.Module,
    ) -> torch.Tensor:
        """Compute PDE residuals using autograd.

        Assumes x has columns: [...params..., z, t] where z is the
        second-to-last and t is the last column.  The model outputs
        [u_z, p, sigma_eff].

        Args:
            x: Input tensor with requires_grad=True, shape (N, in_dim).
            model: The PINN network.

        Returns:
            Scalar PDE residual loss.
        """
        x_ad = x.clone().detach().requires_grad_(True)
        y = model(x_ad)

        u_z = y[:, 0:1]   # displacement
        p = y[:, 1:2]     # pore pressure

        # Gradients w.r.t. spatial coordinate z (second-to-last column)
        grad_u = torch.autograd.grad(
            u_z, x_ad, grad_outputs=torch.ones_like(u_z),
            create_graph=True, retain_graph=True,
        )[0]
        du_dz = grad_u[:, -2:-1]

        grad_p = torch.autograd.grad(
            p, x_ad, grad_outputs=torch.ones_like(p),
            create_graph=True, retain_graph=True,
        )[0]
        dp_dz = grad_p[:, -2:-1]
        dp_dt = grad_p[:, -1:]

        # Second derivative of p w.r.t. z
        grad_dp_dz = torch.autograd.grad(
            dp_dz, x_ad, grad_outputs=torch.ones_like(dp_dz),
            create_graph=True, retain_graph=True,
        )[0]
        d2p_dz2 = grad_dp_dz[:, -2:-1]

        # Equilibrium residual: d(sigma')/dz - alpha * dp/dz = 0
        # For 1D Terzaghi: sigma' = E_oed * du/dz, so:
        # E_oed * d2u/dz2 - alpha * dp/dz = 0
        # Simplified: penalise dp/dz (should equal stress gradient)
        grad_du_dz = torch.autograd.grad(
            du_dz, x_ad, grad_outputs=torch.ones_like(du_dz),
            create_graph=True, retain_graph=True,
        )[0]
        d2u_dz2 = grad_du_dz[:, -2:-1]

        # Equilibrium residual (normalised)
        r_eq = d2u_dz2 - dp_dz

        # Mass balance residual: dp/dt - c_v * d2p/dz2 = 0
        # c_v is absorbed into the learned mapping; penalise structure
        r_mass = dp_dt - d2p_dz2

        residual = (r_eq.pow(2).mean() + r_mass.pow(2).mean()) / 2.0
        return self.weight * residual


# ═══════════════════════════════════════════════════════════════════════════
# Metrics
# ═══════════════════════════════════════════════════════════════════════════

def _compute_test_metrics(
    pred: np.ndarray, target: np.ndarray,
) -> dict[str, float]:
    """Compute R2, relative L2, MAE, RMSE on test set."""
    diff = pred - target
    ss_res = float(np.sum(diff ** 2))
    ss_tot = float(np.sum((target - target.mean()) ** 2))
    r2 = 1.0 - ss_res / (ss_tot + 1e-10)
    rel_l2 = float(np.linalg.norm(diff) / (np.linalg.norm(target) + 1e-10))
    mae = float(np.abs(diff).mean())
    rmse = float(np.sqrt(np.mean(diff ** 2)))
    return {"r2": float(r2), "relative_l2": rel_l2, "mae": mae, "rmse": rmse}


# ═══════════════════════════════════════════════════════════════════════════
# DeepXDE Surrogate Adapter
# ═══════════════════════════════════════════════════════════════════════════

class DeepXDESurrogate:
    """MLModelPort implementation using PyTorch FNO and PINN models.

    Supports training and inference for:
    - Fourier Neural Operators (FNO) with MC Dropout uncertainty
    - Physics-Informed Neural Networks (PINN)

    Attributes:
        _loaded_models: In-memory cache of model_id -> (model, metadata).
        _model_artefacts: Persisted model bytes keyed by model_id.
    """

    def __init__(self) -> None:
        self._loaded_models: dict[str, Any] = {}
        self._model_artefacts: dict[str, bytes] = {}
        self._device = torch.device(
            "cuda" if torch.cuda.is_available() else "cpu"
        )

    # ------------------------------------------------------------------
    # MLModelPort implementation
    # ------------------------------------------------------------------

    def train(
        self,
        config: dict[str, Any],
        training_data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a surrogate model.

        Dispatches to FNO or PINN training based on ``config['model_type']``.

        Args:
            config: Must include 'model_type' plus hyperparameters.
            training_data: Array where columns are split into inputs and
                outputs based on config['n_inputs'] (default: all but
                last 3 columns are inputs, last 3 are outputs).

        Returns:
            A TrainingRun describing the completed (or failed) run.
        """
        model_type = config.get("model_type", SurrogateModelType.FNO.value)
        run = TrainingRun(
            id=str(uuid.uuid4()),
            model_id=str(uuid.uuid4()),
            status=TrainingStatus.TRAINING,
            epochs=config.get("epochs", 1000),
            learning_rate=config.get("learning_rate", 1e-3),
            batch_size=config.get("batch_size", 32),
            started_at=datetime.utcnow(),
        )

        try:
            if model_type == SurrogateModelType.FNO.value:
                run = self._train_fno(run, config, training_data)
            elif model_type == SurrogateModelType.PINN.value:
                run = self._train_pinn(run, config, training_data)
            else:
                raise ValueError(f"Unsupported model type: {model_type}")

            run.status = TrainingStatus.COMPLETED
        except Exception:
            logger.exception("Training failed for run %s", run.id)
            run.status = TrainingStatus.FAILED
        finally:
            run.completed_at = datetime.utcnow()

        return run

    def predict(
        self,
        model_id: str,
        params: dict[str, float],
    ) -> Prediction:
        """Run inference on a loaded PyTorch model.

        Args:
            model_id: Identifier of the loaded model.
            params: Physical input parameters.

        Returns:
            Prediction with displacement and pressure fields.

        Raises:
            KeyError: If the model has not been loaded.
        """
        if model_id not in self._loaded_models:
            raise KeyError(
                f"Model {model_id} is not loaded. Call load_model() first."
            )

        entry = self._loaded_models[model_id]
        model = entry["model"]
        metadata = entry.get("metadata", {})

        start = time.perf_counter()

        # Build input tensor from params dict
        param_order = metadata.get(
            "param_order",
            ["permeability", "young_modulus", "poisson_ratio",
             "biot_coefficient", "porosity"],
        )
        grid_size = metadata.get("grid_size", 21)

        # Create a single grid point input: params + z + t
        param_vals = [params.get(k, 0.0) for k in param_order]
        n_z = grid_size
        z_vals = np.linspace(0.0, 1.0, n_z)

        # Build input: for each z point, [params..., z, t=0.5]
        x_list = []
        for z in z_vals:
            row = param_vals + [z, 0.5]
            x_list.append(row)
        x_np = np.array(x_list, dtype=np.float32)
        x_t = torch.tensor(x_np, dtype=torch.float32).unsqueeze(0).to(self._device)

        model.eval()
        with torch.no_grad():
            y_pred = model(x_t)  # (1, n_z, out_channels)

        y_np = y_pred.squeeze(0).cpu().numpy()  # (n_z, out_channels)

        # Split into displacement and pressure
        displacement_field = y_np[:, 0:1] if y_np.shape[1] >= 1 else y_np
        pressure_field = y_np[:, 1:2] if y_np.shape[1] >= 2 else np.zeros((n_z, 1))

        elapsed_ms = (time.perf_counter() - start) * 1000.0

        return Prediction(
            model_id=model_id,
            input_params=params,
            displacement_field=displacement_field,
            pressure_field=pressure_field,
            inference_time_ms=elapsed_ms,
        )

    def predict_with_uncertainty(
        self,
        model_id: str,
        params: dict[str, float],
        n_samples: int = 50,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Run MC Dropout inference for uncertainty quantification.

        Enables dropout at inference time and runs N stochastic forward
        passes to estimate epistemic uncertainty.

        Args:
            model_id: Identifier of the loaded model (must be FNO1dMCDropout).
            params: Physical input parameters.
            n_samples: Number of stochastic forward passes.

        Returns:
            Tuple of (mean_prediction, std_prediction), each of shape
            (grid_size, out_channels).
        """
        if model_id not in self._loaded_models:
            raise KeyError(
                f"Model {model_id} is not loaded. Call load_model() first."
            )

        entry = self._loaded_models[model_id]
        model = entry["model"]
        metadata = entry.get("metadata", {})

        param_order = metadata.get(
            "param_order",
            ["permeability", "young_modulus", "poisson_ratio",
             "biot_coefficient", "porosity"],
        )
        grid_size = metadata.get("grid_size", 21)

        param_vals = [params.get(k, 0.0) for k in param_order]
        n_z = grid_size
        z_vals = np.linspace(0.0, 1.0, n_z)

        x_list = []
        for z in z_vals:
            row = param_vals + [z, 0.5]
            x_list.append(row)
        x_np = np.array(x_list, dtype=np.float32)
        x_t = torch.tensor(x_np, dtype=torch.float32).unsqueeze(0).to(self._device)

        # Enable dropout for MC inference
        model.train()
        predictions = []
        with torch.no_grad():
            for _ in range(n_samples):
                y_pred = model(x_t)
                predictions.append(y_pred.squeeze(0).cpu().numpy())

        preds = np.stack(predictions, axis=0)  # (n_samples, n_z, out_ch)
        mean_pred = preds.mean(axis=0)
        std_pred = preds.std(axis=0)

        return mean_pred, std_pred

    def load_model(self, model_id: str) -> None:
        """Load a persisted model into memory via torch.load.

        Args:
            model_id: Identifier of the model to load.

        Raises:
            KeyError: If model artefact is not found.
        """
        if model_id in self._loaded_models:
            logger.debug("Model %s already loaded", model_id)
            return

        if model_id not in self._model_artefacts:
            raise KeyError(f"No artefact found for model {model_id}")

        logger.info("Loading model %s from artefact store", model_id)
        buf = io.BytesIO(self._model_artefacts[model_id])
        checkpoint = torch.load(buf, map_location=self._device, weights_only=False)

        model_type = checkpoint.get("model_type", "fno")
        cfg = checkpoint.get("config", {})

        if model_type == "fno":
            _require_fno()
            use_mc = checkpoint.get("mc_dropout", False)
            if use_mc:
                model = FNO1dMCDropout(
                    in_channels=cfg.get("in_channels", 7),
                    out_channels=cfg.get("out_channels", 3),
                    modes=cfg.get("modes", 12),
                    width=cfg.get("width", 64),
                    n_layers=cfg.get("n_layers", 4),
                    dropout_p=cfg.get("dropout_p", 0.1),
                )
            else:
                model = FNO1d(
                    in_channels=cfg.get("in_channels", 7),
                    out_channels=cfg.get("out_channels", 3),
                    modes=cfg.get("modes", 12),
                    width=cfg.get("width", 64),
                    n_layers=cfg.get("n_layers", 4),
                )
            model.load_state_dict(checkpoint["model_state_dict"])
        elif model_type == "pinn":
            model = BiotPINN(
                in_dim=cfg.get("in_dim", 7),
                out_dim=cfg.get("out_dim", 3),
                layers=cfg.get("layers", [64, 64, 64]),
            )
            model.load_state_dict(checkpoint["model_state_dict"])
        else:
            raise ValueError(f"Unknown model_type in checkpoint: {model_type}")

        model.to(self._device)
        model.eval()

        self._loaded_models[model_id] = {
            "model": model,
            "metadata": checkpoint.get("metadata", {}),
        }

    def save_model(self, model_id: str, model_data: bytes) -> None:
        """Persist model weights as bytes.

        Args:
            model_id: Identifier to associate with the saved artefact.
            model_data: Serialised model bytes (from torch.save to BytesIO).
        """
        logger.info(
            "Saving model artefact for %s (%d bytes)", model_id, len(model_data)
        )
        self._model_artefacts[model_id] = model_data

    # ------------------------------------------------------------------
    # Private training helpers
    # ------------------------------------------------------------------

    def _train_fno(
        self,
        run: TrainingRun,
        config: dict[str, Any],
        data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a Fourier Neural Operator with MC Dropout.

        Creates an FNO1dMCDropout model, splits data 70/15/15, trains
        with Adam + cosine annealing, relative L2 loss,
        early stopping on validation loss, and computes test metrics.

        Args:
            run: The TrainingRun to update with results.
            config: FNO hyperparameters.
            data: Training data array of shape (N, in_dim + out_dim).

        Returns:
            Updated TrainingRun with loss history and metrics.
        """
        # --- Hyperparameters ---
        modes = config.get("modes", 12)
        width = config.get("width", 64)
        n_layers = config.get("n_layers", 4)
        epochs = config.get("epochs", 500)
        lr = config.get("learning_rate", 1e-3)
        batch_size = config.get("batch_size", 32)
        dropout_p = config.get("dropout_p", 0.1)
        patience = config.get("patience", 10)
        n_inputs = config.get("n_inputs", data.shape[1] - 3)
        n_outputs = data.shape[1] - n_inputs
        grid_size = config.get("grid_size", data.shape[0])

        logger.info(
            "FNO training: modes=%d, width=%d, layers=%d, epochs=%d, "
            "lr=%.1e, data_shape=%s, device=%s",
            modes, width, n_layers, epochs, lr, data.shape, self._device,
        )

        # --- Prepare tensors ---
        X = torch.tensor(data[:, :n_inputs], dtype=torch.float32)
        Y = torch.tensor(data[:, n_inputs:], dtype=torch.float32)

        n_total = X.shape[0]
        n_train = int(0.70 * n_total)
        n_val = int(0.15 * n_total)
        n_test = n_total - n_train - n_val

        dataset = TensorDataset(X, Y)
        train_ds, val_ds, test_ds = random_split(
            dataset, [n_train, n_val, n_test],
            generator=torch.Generator().manual_seed(42),
        )

        train_loader = DataLoader(train_ds, batch_size=batch_size, shuffle=True)
        val_loader = DataLoader(val_ds, batch_size=batch_size, shuffle=False)
        test_loader = DataLoader(test_ds, batch_size=batch_size, shuffle=False)

        # --- Model ---
        in_channels = n_inputs
        out_channels = n_outputs
        model = FNO1dMCDropout(
            in_channels=in_channels,
            out_channels=out_channels,
            modes=modes,
            width=width,
            n_layers=n_layers,
            dropout_p=dropout_p,
        ).to(self._device)

        logger.info("FNO1dMCDropout params: %d", model.count_parameters())

        # --- Loss, optimizer, scheduler ---
        data_loss_fn = RelativeL2Loss()
        optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=1e-5)
        scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(
            optimizer, T_max=epochs, eta_min=lr * 0.01,
        )

        # --- Training loop ---
        loss_history: dict[str, list] = {
            "train_loss": [], "val_loss": [], "lr": [],
        }
        best_val_loss = float("inf")
        best_state_dict = None
        epochs_no_improve = 0

        for epoch in range(1, epochs + 1):
            # -- Train --
            model.train()
            train_loss_sum = 0.0
            n_batches = 0
            for x_batch, y_batch in train_loader:
                x_batch = x_batch.to(self._device)
                y_batch = y_batch.to(self._device)

                # FNO expects (batch, seq, channels) — ensure 3D
                if x_batch.ndim == 2:
                    x_batch = x_batch.unsqueeze(0)
                    y_batch = y_batch.unsqueeze(0)

                optimizer.zero_grad()
                y_pred = model(x_batch)
                loss = data_loss_fn(y_pred, y_batch)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
                optimizer.step()

                train_loss_sum += loss.item()
                n_batches += 1

            avg_train = train_loss_sum / max(n_batches, 1)

            # -- Validate --
            model.eval()
            val_loss_sum = 0.0
            n_val_batches = 0
            with torch.no_grad():
                for x_batch, y_batch in val_loader:
                    x_batch = x_batch.to(self._device)
                    y_batch = y_batch.to(self._device)
                    if x_batch.ndim == 2:
                        x_batch = x_batch.unsqueeze(0)
                        y_batch = y_batch.unsqueeze(0)
                    y_pred = model(x_batch)
                    loss = data_loss_fn(y_pred, y_batch)
                    val_loss_sum += loss.item()
                    n_val_batches += 1

            avg_val = val_loss_sum / max(n_val_batches, 1)
            current_lr = optimizer.param_groups[0]["lr"]
            scheduler.step()

            loss_history["train_loss"].append(avg_train)
            loss_history["val_loss"].append(avg_val)
            loss_history["lr"].append(current_lr)

            # -- Early stopping --
            if avg_val < best_val_loss:
                best_val_loss = avg_val
                best_state_dict = {k: v.cpu().clone() for k, v in model.state_dict().items()}
                epochs_no_improve = 0
            else:
                epochs_no_improve += 1

            if epoch % 50 == 0 or epoch == 1:
                logger.info(
                    "  Epoch %4d/%d  train=%.6f  val=%.6f  lr=%.2e",
                    epoch, epochs, avg_train, avg_val, current_lr,
                )

            if epochs_no_improve >= patience:
                logger.info("Early stopping at epoch %d (patience=%d)", epoch, patience)
                break

        # Restore best weights
        if best_state_dict is not None:
            model.load_state_dict(best_state_dict)
            model.to(self._device)

        # --- Test metrics ---
        model.eval()
        all_pred, all_target = [], []
        t_infer_start = time.perf_counter()
        n_test_samples = 0
        with torch.no_grad():
            for x_batch, y_batch in test_loader:
                x_batch = x_batch.to(self._device)
                y_batch = y_batch.to(self._device)
                if x_batch.ndim == 2:
                    x_batch = x_batch.unsqueeze(0)
                    y_batch = y_batch.unsqueeze(0)
                y_pred = model(x_batch)
                all_pred.append(y_pred.cpu().numpy())
                all_target.append(y_batch.cpu().numpy())
                n_test_samples += x_batch.shape[0]

        t_infer_total = time.perf_counter() - t_infer_start
        inference_time_per_sample = (
            t_infer_total / max(n_test_samples, 1) * 1000.0
        )

        if all_pred:
            pred_np = np.concatenate(all_pred, axis=0)
            target_np = np.concatenate(all_target, axis=0)
            test_metrics = _compute_test_metrics(
                pred_np.reshape(-1, n_outputs),
                target_np.reshape(-1, n_outputs),
            )
        else:
            test_metrics = {"r2": 0.0, "relative_l2": 1.0, "mae": 0.0, "rmse": 0.0}

        test_metrics["inference_time_ms_per_sample"] = inference_time_per_sample

        # --- Save checkpoint ---
        checkpoint = {
            "model_type": "fno",
            "mc_dropout": True,
            "model_state_dict": model.state_dict(),
            "config": {
                "in_channels": in_channels,
                "out_channels": out_channels,
                "modes": modes,
                "width": width,
                "n_layers": n_layers,
                "dropout_p": dropout_p,
            },
            "metadata": {
                "grid_size": grid_size,
            },
            "test_metrics": test_metrics,
        }
        buf = io.BytesIO()
        torch.save(checkpoint, buf)
        model_bytes = buf.getvalue()
        self._model_artefacts[run.model_id] = model_bytes

        # --- Populate run ---
        run.train_loss = loss_history["train_loss"][-1] if loss_history["train_loss"] else 0.0
        run.val_loss = best_val_loss
        # Attach loss_history and metrics as extra attributes
        run.loss_history = loss_history  # type: ignore[attr-defined]
        run.test_metrics = test_metrics  # type: ignore[attr-defined]

        logger.info(
            "FNO training complete: R2=%.4f, relL2=%.4f, MAE=%.6f, RMSE=%.6f, "
            "inference=%.2f ms/sample",
            test_metrics["r2"], test_metrics["relative_l2"],
            test_metrics["mae"], test_metrics["rmse"],
            inference_time_per_sample,
        )

        return run

    def _train_pinn(
        self,
        run: TrainingRun,
        config: dict[str, Any],
        data: npt.NDArray[np.float64],
    ) -> TrainingRun:
        """Train a Physics-Informed Neural Network.

        Creates a BiotPINN MLP, trains with combined PDE residual loss
        and data-fitting MSE loss, using Adam with LR scheduling.

        Args:
            run: The TrainingRun to update with results.
            config: PINN hyperparameters.
            data: Training data array of shape (N, in_dim + out_dim).

        Returns:
            Updated TrainingRun with loss history.
        """
        layers = config.get("layers", [64, 64, 64])
        epochs = config.get("epochs", 10000)
        lr = config.get("learning_rate", 1e-3)
        batch_size = config.get("batch_size", 64)
        pde_weight = config.get("pde_weight", 1.0)
        data_weight = config.get("data_weight", 1.0)
        patience = config.get("patience", 10)
        n_inputs = config.get("n_inputs", data.shape[1] - 3)
        n_outputs = data.shape[1] - n_inputs

        logger.info(
            "PINN training: layers=%s, epochs=%d, lr=%.1e, "
            "pde_w=%.2f, data_w=%.2f, data_shape=%s",
            layers, epochs, lr, pde_weight, data_weight, data.shape,
        )

        # --- Prepare data ---
        X = torch.tensor(data[:, :n_inputs], dtype=torch.float32)
        Y = torch.tensor(data[:, n_inputs:], dtype=torch.float32)

        n_total = X.shape[0]
        n_train = int(0.70 * n_total)
        n_val = int(0.15 * n_total)
        n_test = n_total - n_train - n_val

        dataset = TensorDataset(X, Y)
        train_ds, val_ds, test_ds = random_split(
            dataset, [n_train, n_val, n_test],
            generator=torch.Generator().manual_seed(42),
        )

        train_loader = DataLoader(train_ds, batch_size=batch_size, shuffle=True)
        val_loader = DataLoader(val_ds, batch_size=batch_size, shuffle=False)

        # --- Model ---
        model = BiotPINN(
            in_dim=n_inputs,
            out_dim=n_outputs,
            layers=layers,
        ).to(self._device)

        # --- Loss, optimizer, scheduler ---
        mse_loss_fn = nn.MSELoss()
        pde_loss_fn = BiotPDEResidualLoss(weight=pde_weight)
        optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=1e-5)
        scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(
            optimizer, mode="min", factor=0.5, patience=patience // 4,
            min_lr=lr * 0.001,
        )

        # --- Training loop ---
        loss_history: dict[str, list] = {
            "train_loss": [], "val_loss": [],
            "pde_loss": [], "data_loss": [], "lr": [],
        }
        best_val_loss = float("inf")
        best_state_dict = None
        epochs_no_improve = 0

        for epoch in range(1, epochs + 1):
            model.train()
            train_loss_sum = 0.0
            pde_loss_sum = 0.0
            data_loss_sum = 0.0
            n_batches = 0

            for x_batch, y_batch in train_loader:
                x_batch = x_batch.to(self._device)
                y_batch = y_batch.to(self._device)

                optimizer.zero_grad()

                # Data fitting loss
                y_pred = model(x_batch)
                loss_data = data_weight * mse_loss_fn(y_pred, y_batch)

                # PDE residual loss
                loss_pde = pde_loss_fn(x_batch, model)

                loss = loss_data + loss_pde
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
                optimizer.step()

                train_loss_sum += loss.item()
                pde_loss_sum += loss_pde.item()
                data_loss_sum += loss_data.item()
                n_batches += 1

            avg_train = train_loss_sum / max(n_batches, 1)
            avg_pde = pde_loss_sum / max(n_batches, 1)
            avg_data = data_loss_sum / max(n_batches, 1)

            # -- Validate --
            model.eval()
            val_loss_sum = 0.0
            n_val_batches = 0
            with torch.no_grad():
                for x_batch, y_batch in val_loader:
                    x_batch = x_batch.to(self._device)
                    y_batch = y_batch.to(self._device)
                    y_pred = model(x_batch)
                    loss = mse_loss_fn(y_pred, y_batch)
                    val_loss_sum += loss.item()
                    n_val_batches += 1

            avg_val = val_loss_sum / max(n_val_batches, 1)
            current_lr = optimizer.param_groups[0]["lr"]
            scheduler.step(avg_val)

            loss_history["train_loss"].append(avg_train)
            loss_history["val_loss"].append(avg_val)
            loss_history["pde_loss"].append(avg_pde)
            loss_history["data_loss"].append(avg_data)
            loss_history["lr"].append(current_lr)

            # -- Early stopping --
            if avg_val < best_val_loss:
                best_val_loss = avg_val
                best_state_dict = {k: v.cpu().clone() for k, v in model.state_dict().items()}
                epochs_no_improve = 0
            else:
                epochs_no_improve += 1

            if epoch % 500 == 0 or epoch == 1:
                logger.info(
                    "  Epoch %5d/%d  total=%.6f  data=%.6f  pde=%.6f  "
                    "val=%.6f  lr=%.2e",
                    epoch, epochs, avg_train, avg_data, avg_pde,
                    avg_val, current_lr,
                )

            if epochs_no_improve >= patience:
                logger.info(
                    "Early stopping at epoch %d (patience=%d)", epoch, patience
                )
                break

        # Restore best weights
        if best_state_dict is not None:
            model.load_state_dict(best_state_dict)
            model.to(self._device)

        # --- Save checkpoint ---
        checkpoint = {
            "model_type": "pinn",
            "model_state_dict": model.state_dict(),
            "config": {
                "in_dim": n_inputs,
                "out_dim": n_outputs,
                "layers": layers,
            },
            "metadata": {},
        }
        buf = io.BytesIO()
        torch.save(checkpoint, buf)
        self._model_artefacts[run.model_id] = buf.getvalue()

        # --- Populate run ---
        run.train_loss = loss_history["train_loss"][-1] if loss_history["train_loss"] else 0.0
        run.val_loss = best_val_loss
        run.loss_history = loss_history  # type: ignore[attr-defined]

        logger.info(
            "PINN training complete: final_train=%.6f, best_val=%.6f",
            run.train_loss, best_val_loss,
        )

        return run
