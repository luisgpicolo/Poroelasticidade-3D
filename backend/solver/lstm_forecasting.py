"""
LSTM-based time-series forecasting for poroelastic simulation data.

Uses PyTorch to build a multi-layer LSTM that predicts future pressure,
displacement, and von-Mises stress at probe points given a sliding-window
history.  Confidence intervals are estimated via MC-Dropout.

CLI
---
    python lstm_forecasting.py --config config.json --id lstm-123 --output-dir results
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import warnings
from pathlib import Path
from typing import Any

import numpy as np

# ------------------------------------------------------------------ #
#  Optional PyTorch import                                            #
# ------------------------------------------------------------------ #
try:
    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader, Dataset, TensorDataset

    HAS_TORCH = True
except (ImportError, OSError):
    HAS_TORCH = False

warnings.filterwarnings("ignore")

SCRIPT_DIR = Path(__file__).resolve().parent
RESULTS_DIR = SCRIPT_DIR / "results"


# ====================================================================
#  Data helpers
# ====================================================================

class MinMaxScaler:
    """Simple min-max scaler that mirrors sklearn API without the dependency."""

    def __init__(self) -> None:
        self.min_: np.ndarray | None = None
        self.max_: np.ndarray | None = None

    def fit(self, X: np.ndarray) -> "MinMaxScaler":
        self.min_ = X.min(axis=0)
        self.max_ = X.max(axis=0)
        return self

    def transform(self, X: np.ndarray) -> np.ndarray:
        assert self.min_ is not None and self.max_ is not None
        denom = self.max_ - self.min_
        denom[denom == 0] = 1.0
        return (X - self.min_) / denom

    def fit_transform(self, X: np.ndarray) -> np.ndarray:
        return self.fit(X).transform(X)

    def inverse_transform(self, X: np.ndarray) -> np.ndarray:
        assert self.min_ is not None and self.max_ is not None
        denom = self.max_ - self.min_
        denom[denom == 0] = 1.0
        return X * denom + self.min_


def create_sliding_windows(
    data: np.ndarray, lookback: int = 20
) -> tuple[np.ndarray, np.ndarray]:
    """
    Convert a (T, n_features) array into sliding-window (X, y) pairs.

    X : (N, lookback, n_features)
    y : (N, n_features)       — next-step target
    """
    X, y = [], []
    for i in range(len(data) - lookback):
        X.append(data[i : i + lookback])
        y.append(data[i + lookback])
    return np.array(X, dtype=np.float32), np.array(y, dtype=np.float32)


def train_val_test_split(
    X: np.ndarray,
    y: np.ndarray,
    train_frac: float = 0.70,
    val_frac: float = 0.15,
) -> tuple[
    tuple[np.ndarray, np.ndarray],
    tuple[np.ndarray, np.ndarray],
    tuple[np.ndarray, np.ndarray],
]:
    """Chronological 70/15/15 split (no shuffling — time series)."""
    n = len(X)
    t1 = int(n * train_frac)
    t2 = int(n * (train_frac + val_frac))
    return (X[:t1], y[:t1]), (X[t1:t2], y[t1:t2]), (X[t2:], y[t2:])


# ====================================================================
#  LSTM model
# ====================================================================

if HAS_TORCH:

    class PoroelasticLSTM(nn.Module):
        """
        2-layer LSTM with dropout for multivariate time-series forecasting.

        Parameters
        ----------
        input_size  : number of input features per timestep
        hidden_size : LSTM hidden units  (default 64)
        num_layers  : stacked LSTM layers (default 2)
        dropout     : dropout probability (default 0.2)
        output_size : number of predicted features
        """

        def __init__(
            self,
            input_size: int,
            hidden_size: int = 64,
            num_layers: int = 2,
            dropout: float = 0.2,
            output_size: int | None = None,
        ) -> None:
            super().__init__()
            if output_size is None:
                output_size = input_size

            self.hidden_size = hidden_size
            self.num_layers = num_layers

            self.lstm = nn.LSTM(
                input_size=input_size,
                hidden_size=hidden_size,
                num_layers=num_layers,
                batch_first=True,
                dropout=dropout if num_layers > 1 else 0.0,
            )
            self.dropout = nn.Dropout(p=dropout)
            self.fc = nn.Linear(hidden_size, output_size)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            """
            Parameters
            ----------
            x : (batch, seq_len, input_size)

            Returns
            -------
            (batch, output_size)
            """
            # lstm_out: (batch, seq_len, hidden_size)
            lstm_out, _ = self.lstm(x)
            # Take the last timestep
            last = lstm_out[:, -1, :]           # (batch, hidden_size)
            last = self.dropout(last)
            return self.fc(last)                 # (batch, output_size)


# ====================================================================
#  Training utilities
# ====================================================================

def _compute_metrics(
    y_true: np.ndarray, y_pred: np.ndarray
) -> dict[str, float]:
    """MSE, MAE, MAPE, R^2 across all features (flattened)."""
    yt = y_true.flatten()
    yp = y_pred.flatten()
    mse = float(np.mean((yt - yp) ** 2))
    mae = float(np.mean(np.abs(yt - yp)))
    # MAPE: avoid division by zero
    nonzero = np.abs(yt) > 1e-12
    if nonzero.sum() > 0:
        mape = float(np.mean(np.abs((yt[nonzero] - yp[nonzero]) / yt[nonzero]))) * 100.0
    else:
        mape = float("nan")
    ss_res = float(np.sum((yt - yp) ** 2))
    ss_tot = float(np.sum((yt - np.mean(yt)) ** 2))
    r2 = 1.0 - ss_res / ss_tot if ss_tot > 1e-30 else 0.0
    return {
        "mse": round(mse, 8),
        "mae": round(mae, 8),
        "mape": round(mape, 4),
        "r_squared": round(r2, 6),
    }


class EarlyStopping:
    """Stop training when validation loss stops improving."""

    def __init__(self, patience: int = 10, min_delta: float = 0.0) -> None:
        self.patience = patience
        self.min_delta = min_delta
        self.counter = 0
        self.best_loss: float | None = None
        self.should_stop = False

    def step(self, val_loss: float) -> bool:
        if self.best_loss is None or val_loss < self.best_loss - self.min_delta:
            self.best_loss = val_loss
            self.counter = 0
        else:
            self.counter += 1
            if self.counter >= self.patience:
                self.should_stop = True
        return self.should_stop


def train_lstm(
    model: "PoroelasticLSTM",
    train_X: np.ndarray,
    train_y: np.ndarray,
    val_X: np.ndarray,
    val_y: np.ndarray,
    epochs: int = 200,
    batch_size: int = 32,
    learning_rate: float = 1e-3,
    patience: int = 10,
    max_grad_norm: float = 1.0,
    device: str = "cpu",
) -> dict[str, Any]:
    """
    Full training loop with Adam, ReduceLROnPlateau, early stopping,
    gradient clipping.  Returns training history dict.
    """
    model = model.to(device)
    criterion = nn.MSELoss()
    optimizer = torch.optim.Adam(model.parameters(), lr=learning_rate)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(
        optimizer, mode="min", factor=0.5, patience=5, verbose=False
    )
    early_stop = EarlyStopping(patience=patience)

    # Tensor datasets
    train_ds = TensorDataset(
        torch.tensor(train_X, dtype=torch.float32),
        torch.tensor(train_y, dtype=torch.float32),
    )
    val_ds = TensorDataset(
        torch.tensor(val_X, dtype=torch.float32),
        torch.tensor(val_y, dtype=torch.float32),
    )
    train_loader = DataLoader(train_ds, batch_size=batch_size, shuffle=False)
    val_loader = DataLoader(val_ds, batch_size=batch_size, shuffle=False)

    history: dict[str, list[float]] = {
        "train_loss": [],
        "val_loss": [],
        "learning_rate": [],
    }
    best_state: dict[str, Any] | None = None
    best_val = float("inf")

    for epoch in range(1, epochs + 1):
        # ── Train ────────────────────────────────────────────────────
        model.train()
        epoch_loss = 0.0
        n_batches = 0
        for xb, yb in train_loader:
            xb, yb = xb.to(device), yb.to(device)
            optimizer.zero_grad()
            pred = model(xb)
            loss = criterion(pred, yb)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), max_grad_norm)
            optimizer.step()
            epoch_loss += loss.item()
            n_batches += 1
        train_loss = epoch_loss / max(n_batches, 1)

        # ── Validate ─────────────────────────────────────────────────
        model.eval()
        val_loss_sum = 0.0
        val_n = 0
        with torch.no_grad():
            for xb, yb in val_loader:
                xb, yb = xb.to(device), yb.to(device)
                pred = model(xb)
                val_loss_sum += criterion(pred, yb).item()
                val_n += 1
        val_loss = val_loss_sum / max(val_n, 1)

        current_lr = optimizer.param_groups[0]["lr"]
        history["train_loss"].append(round(train_loss, 8))
        history["val_loss"].append(round(val_loss, 8))
        history["learning_rate"].append(current_lr)

        scheduler.step(val_loss)

        if val_loss < best_val:
            best_val = val_loss
            best_state = {k: v.clone() for k, v in model.state_dict().items()}

        if early_stop.step(val_loss):
            break

    # Restore best model
    if best_state is not None:
        model.load_state_dict(best_state)

    history["epochs_trained"] = epoch  # type: ignore[assignment]
    return history


# ====================================================================
#  Multi-step forecasting with MC-Dropout confidence intervals
# ====================================================================

def mc_dropout_forecast(
    model: "PoroelasticLSTM",
    last_window: np.ndarray,
    scaler: MinMaxScaler,
    forecast_horizon: int = 20,
    n_mc: int = 50,
    device: str = "cpu",
) -> dict[str, Any]:
    """
    Multi-step ahead prediction using recursive forecasting.
    Confidence intervals are estimated by running *n_mc* stochastic
    forward passes with dropout enabled (MC-Dropout).

    Parameters
    ----------
    model          : trained PoroelasticLSTM
    last_window    : (lookback, n_features) — last training window (scaled)
    scaler         : fitted MinMaxScaler for inverse transform
    forecast_horizon : how many steps ahead to predict
    n_mc           : number of MC-Dropout forward passes
    device         : torch device

    Returns
    -------
    dict with keys: mean, lower, upper  — each (horizon, n_features)
    """
    model.to(device)

    all_forecasts: list[np.ndarray] = []  # (n_mc, horizon, n_features)

    for _ in range(n_mc):
        # Enable dropout at inference for MC sampling
        model.train()
        window = last_window.copy()  # (lookback, n_features)
        preds = []
        for _ in range(forecast_horizon):
            x_t = torch.tensor(window[np.newaxis, :, :], dtype=torch.float32).to(device)
            with torch.no_grad():
                # We use model.train() to keep dropout active but
                # torch.no_grad() to skip gradient computation.
                y_hat = model(x_t).cpu().numpy()[0]  # (n_features,)
            preds.append(y_hat)
            # Slide window forward
            window = np.vstack([window[1:], y_hat.reshape(1, -1)])
        all_forecasts.append(np.array(preds))

    forecasts = np.array(all_forecasts)  # (n_mc, horizon, n_features)

    mean_scaled = forecasts.mean(axis=0)
    std_scaled = forecasts.std(axis=0)

    # Inverse transform
    n_features = mean_scaled.shape[1]
    mean_orig = scaler.inverse_transform(mean_scaled)
    lower_orig = scaler.inverse_transform(mean_scaled - 1.96 * std_scaled)
    upper_orig = scaler.inverse_transform(mean_scaled + 1.96 * std_scaled)

    return {
        "mean": mean_orig.tolist(),
        "lower_95": lower_orig.tolist(),
        "upper_95": upper_orig.tolist(),
    }


# ====================================================================
#  Loading simulation data (reuses time_series_analysis helpers)
# ====================================================================

def _load_simulation(sim_id: str, results_dir: Path | None = None) -> dict:
    rd = results_dir or RESULTS_DIR
    fpath = rd / f"{sim_id}.json"
    if not fpath.exists():
        raise FileNotFoundError(f"Result file not found: {fpath}")
    with open(fpath, "r", encoding="utf-8") as f:
        return json.load(f)


def _extract_multivariate_series(data: dict) -> tuple[np.ndarray, list[float]]:
    """
    Extract (T, 3) array of [pressure, displacement_z, von_mises] and times
    from a simulation JSON.
    """
    probe_lines = data.get("probes", {}).get("probe_lines", [])
    if not probe_lines:
        raise ValueError("No probe_lines in simulation data")

    probe = probe_lines[0]
    positions: list[float] = probe["positions"]
    timesteps: list[dict] = probe["timesteps"]

    params = data.get("parameters", {})
    H = params.get("H", max(positions) if positions else 1.0)

    mid_idx = int(np.argmin([abs(p - H / 2.0) for p in positions]))
    bot_idx = int(np.argmin([abs(p) for p in positions]))

    times: list[float] = []
    rows: list[list[float]] = []
    for ts in timesteps:
        times.append(float(ts["time"]))
        rows.append([
            float(ts["pressure"][mid_idx]),
            float(ts["displacement_z"][bot_idx]),
            float(ts["von_mises"][mid_idx]),
        ])
    return np.array(rows, dtype=np.float64), times


# ====================================================================
#  End-to-end pipeline
# ====================================================================

def run_lstm_pipeline(
    sim_id: str,
    *,
    lookback: int = 20,
    hidden_size: int = 64,
    num_layers: int = 2,
    dropout: float = 0.2,
    epochs: int = 200,
    batch_size: int = 32,
    learning_rate: float = 1e-3,
    patience: int = 10,
    forecast_horizon: int = 20,
    n_mc_samples: int = 50,
    results_dir: str | None = None,
) -> dict[str, Any]:
    """
    Full LSTM pipeline: load data -> scale -> train -> forecast -> metrics.

    Returns a JSON-serialisable dict.
    """
    if not HAS_TORCH:
        return {"error": "PyTorch is not installed. Install with: pip install torch>=2.4"}

    rd = Path(results_dir) if results_dir else RESULTS_DIR
    data = _load_simulation(sim_id, rd)
    raw, times = _extract_multivariate_series(data)

    if len(raw) < lookback + 5:
        return {
            "error": (
                f"Time series too short ({len(raw)} steps) for lookback={lookback}. "
                "Need at least lookback+5 steps."
            )
        }

    # ── Scaling ──────────────────────────────────────────────────────
    scaler = MinMaxScaler()
    scaled = scaler.fit_transform(raw).astype(np.float32)

    # ── Sliding windows ──────────────────────────────────────────────
    X, y = create_sliding_windows(scaled, lookback=lookback)
    (train_X, train_y), (val_X, val_y), (test_X, test_y) = train_val_test_split(X, y)

    if len(train_X) == 0:
        return {"error": "Not enough samples for training after windowing."}

    n_features = raw.shape[1]  # 3
    device = "cuda" if torch.cuda.is_available() else "cpu"

    # ── Model ────────────────────────────────────────────────────────
    model = PoroelasticLSTM(
        input_size=n_features,
        hidden_size=hidden_size,
        num_layers=num_layers,
        dropout=dropout,
        output_size=n_features,
    )

    # ── Train ────────────────────────────────────────────────────────
    history = train_lstm(
        model,
        train_X,
        train_y,
        val_X if len(val_X) > 0 else train_X,
        val_y if len(val_y) > 0 else train_y,
        epochs=epochs,
        batch_size=batch_size,
        learning_rate=learning_rate,
        patience=patience,
        device=device,
    )

    # ── Evaluation on test set ───────────────────────────────────────
    model.eval()
    if len(test_X) > 0:
        with torch.no_grad():
            test_pred_scaled = (
                model(torch.tensor(test_X, dtype=torch.float32).to(device))
                .cpu()
                .numpy()
            )
        test_pred = scaler.inverse_transform(test_pred_scaled)
        test_true = scaler.inverse_transform(test_y)
        metrics = _compute_metrics(test_true, test_pred)
    else:
        metrics = {"mse": None, "mae": None, "mape": None, "r_squared": None}
        test_pred = np.array([])
        test_true = np.array([])

    # ── Multi-step forecast with MC-Dropout ──────────────────────────
    last_window = scaled[-lookback:]  # (lookback, n_features)
    forecast = mc_dropout_forecast(
        model,
        last_window,
        scaler,
        forecast_horizon=forecast_horizon,
        n_mc=n_mc_samples,
        device=device,
    )

    # Build forecast times
    dt = times[-1] - times[-2] if len(times) > 1 else 0.1
    forecast_times = [
        round(times[-1] + dt * (i + 1), 6) for i in range(forecast_horizon)
    ]

    # ── Assemble output ──────────────────────────────────────────────
    result: dict[str, Any] = {
        "simulation_id": sim_id,
        "model": {
            "architecture": "LSTM",
            "input_size": n_features,
            "hidden_size": hidden_size,
            "num_layers": num_layers,
            "dropout": dropout,
            "lookback": lookback,
            "device": device,
        },
        "data": {
            "total_timesteps": len(raw),
            "train_samples": len(train_X),
            "val_samples": len(val_X),
            "test_samples": len(test_X),
            "features": ["pressure", "displacement_z", "von_mises"],
        },
        "training_history": {
            "epochs_trained": history.get("epochs_trained"),
            "final_train_loss": history["train_loss"][-1] if history["train_loss"] else None,
            "final_val_loss": history["val_loss"][-1] if history["val_loss"] else None,
            "train_loss": history["train_loss"],
            "val_loss": history["val_loss"],
            "learning_rate": history["learning_rate"],
        },
        "metrics": metrics,
        "predictions": {
            "forecast_horizon": forecast_horizon,
            "forecast_times": forecast_times,
            "mean": [
                [round(v, 8) for v in step] for step in forecast["mean"]
            ],
            "confidence_intervals": {
                "level": 0.95,
                "lower": [
                    [round(v, 8) for v in step] for step in forecast["lower_95"]
                ],
                "upper": [
                    [round(v, 8) for v in step] for step in forecast["upper_95"]
                ],
            },
            "mc_dropout_samples": n_mc_samples,
        },
    }

    return result


# ====================================================================
#  CLI
# ====================================================================

def main() -> None:
    parser = argparse.ArgumentParser(
        description="LSTM forecasting for poroelastic simulation time series"
    )
    parser.add_argument(
        "--config",
        type=str,
        default=None,
        help="Path to JSON configuration file (overrides defaults)",
    )
    parser.add_argument(
        "--id",
        required=True,
        help="Run identifier (used in output filename)",
    )
    parser.add_argument(
        "--sim-id",
        default=None,
        help="Simulation ID whose results to analyse (defaults to --id value)",
    )
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Directory for output JSON (default: backend/solver/results)",
    )

    args = parser.parse_args()

    # Load optional config
    cfg: dict[str, Any] = {}
    if args.config:
        with open(args.config, "r", encoding="utf-8") as f:
            cfg = json.load(f)

    sim_id = args.sim_id or cfg.get("simulation_id", args.id)
    output_dir = Path(args.output_dir) if args.output_dir else RESULTS_DIR
    output_dir.mkdir(parents=True, exist_ok=True)

    try:
        result = run_lstm_pipeline(
            sim_id,
            lookback=cfg.get("lookback", 20),
            hidden_size=cfg.get("hidden_size", 64),
            num_layers=cfg.get("num_layers", 2),
            dropout=cfg.get("dropout", 0.2),
            epochs=cfg.get("epochs", 200),
            batch_size=cfg.get("batch_size", 32),
            learning_rate=cfg.get("learning_rate", 1e-3),
            patience=cfg.get("patience", 10),
            forecast_horizon=cfg.get("forecast_horizon", 20),
            n_mc_samples=cfg.get("n_mc_samples", 50),
            results_dir=cfg.get("results_dir"),
        )

        out_path = output_dir / f"lstm_{args.id}.json"
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2, ensure_ascii=False)

        # Also print to stdout for API capture
        print(json.dumps(result, ensure_ascii=False))

    except Exception as exc:
        err = {"error": str(exc)}
        print(json.dumps(err), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
