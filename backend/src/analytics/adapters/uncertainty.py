"""Uncertainty-quantification adapters for GP and FNO surrogate models.

* ``GPUncertaintyAdapter`` — loads per-target Gaussian Process models and
  returns predictions together with the posterior standard deviation.
* ``FNOUncertaintyAdapter`` — placeholder for MC-Dropout uncertainty
  estimation on the Fourier Neural Operator.
"""

from __future__ import annotations

import logging
import os
from typing import TYPE_CHECKING, Any

import numpy as np

if TYPE_CHECKING:
    from .deepxde_surrogate import FNO1dMCDropout

logger = logging.getLogger(__name__)

# Filesystem location of the solver package (used only to resolve the
# default model artefact directory — no sys.path manipulation).
_SOLVER_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "solver")
)

# Target names must match those used in surrogate_model.py training
_GP_TARGET_NAMES = ["max_displacement", "max_pressure", "consolidation_time"]
_FEATURE_NAMES = [
    "permeability",
    "young_modulus",
    "biot_coefficient",
    "porosity",
    "poisson_ratio",
]


class GPUncertaintyAdapter:
    """Loads per-target GP models and returns predictions with uncertainty.

    The GP models and scaler are expected to live in *model_dir* with the
    naming convention produced by ``surrogate_model.py``::

        model_dir/
            scaler_X.joblib
            gp_max_displacement.joblib
            gp_max_pressure.joblib
            gp_consolidation_time.joblib
    """

    def __init__(self, model_dir: str | None = None) -> None:
        self._model_dir = model_dir or os.path.join(
            _SOLVER_DIR, "results", "surrogate_models"
        )

    def _check_models_exist(self) -> bool:
        """Return True if all required artefacts are present."""
        scaler_path = os.path.join(self._model_dir, "scaler_X.joblib")
        if not os.path.isfile(scaler_path):
            return False
        for t_name in _GP_TARGET_NAMES:
            if not os.path.isfile(
                os.path.join(self._model_dir, f"gp_{t_name}.joblib")
            ):
                return False
        return True

    def predict_with_uncertainty(
        self, X: np.ndarray
    ) -> dict[str, Any]:
        """Run GP inference and return predictions + std for each target.

        Args:
            X: (n, 5) raw parameter array (columns match ``_FEATURE_NAMES``).

        Returns:
            Dictionary with ``predictions`` (target -> values list),
            ``uncertainty`` (target -> std list), and ``feature_names``.

        Raises:
            FileNotFoundError: If the GP models have not been trained yet.
        """
        import joblib

        if not self._check_models_exist():
            raise FileNotFoundError(
                f"GP models not found in {self._model_dir}. "
                "Train surrogate models first."
            )

        scaler_X = joblib.load(os.path.join(self._model_dir, "scaler_X.joblib"))
        X_scaled = scaler_X.transform(np.atleast_2d(X))

        predictions: dict[str, list] = {}
        uncertainty: dict[str, list] = {}

        for t_name in _GP_TARGET_NAMES:
            gp = joblib.load(
                os.path.join(self._model_dir, f"gp_{t_name}.joblib")
            )
            pred, std = gp.predict(X_scaled, return_std=True)
            predictions[t_name] = [float(v) for v in pred]
            uncertainty[t_name] = [float(v) for v in std]

        return {
            "feature_names": _FEATURE_NAMES,
            "target_names": list(_GP_TARGET_NAMES),
            "predictions": predictions,
            "uncertainty": uncertainty,
        }


class FNOUncertaintyAdapter:
    """MC-Dropout uncertainty estimation for the FNO surrogate.

    Loads an FNO1dMCDropout checkpoint and runs ``n_mc`` stochastic
    forward passes with dropout enabled at inference time.  Returns
    the empirical mean and standard deviation of the predictions.
    """

    def __init__(self, model_path: str | None = None) -> None:
        self._model_path = model_path
        self._model: FNO1dMCDropout | None = None
        self._device = None

    def _load_model(self) -> FNO1dMCDropout:
        """Load the FNO checkpoint with MC Dropout layers."""
        import torch

        from .deepxde_surrogate import FNO1dMCDropout

        self._device = torch.device(
            "cuda" if torch.cuda.is_available() else "cpu"
        )

        checkpoint = torch.load(
            self._model_path, map_location=self._device, weights_only=False
        )
        cfg = checkpoint.get("config", {})

        model = FNO1dMCDropout(
            in_channels=cfg.get("in_channels", 7),
            out_channels=cfg.get("out_channels", 3),
            modes=cfg.get("modes", 12),
            width=cfg.get("width", 64),
            n_layers=cfg.get("n_layers", 4),
            dropout_p=cfg.get("dropout_p", 0.1),
        )
        model.load_state_dict(checkpoint["model_state_dict"])
        model.to(self._device)
        self._model = model
        logger.info("FNO MC-Dropout model loaded from %s", self._model_path)
        return model

    def predict_with_uncertainty(
        self,
        params: dict[str, float],
        n_mc: int = 50,
    ) -> dict[str, Any]:
        """Run MC-Dropout forward passes and aggregate statistics.

        Args:
            params: Physical input parameters (k, E, nu, alpha, phi).
            n_mc: Number of stochastic forward passes.

        Returns:
            Dictionary with ``mean``, ``std``, ``n_mc``, and ``status``.

        Raises:
            FileNotFoundError: If no FNO checkpoint is configured.
        """
        import torch

        if self._model_path is None or not os.path.isfile(self._model_path):
            raise FileNotFoundError(
                "FNO model checkpoint not found. "
                "Train and export the FNO model first."
            )

        model = self._model
        if model is None:
            model = self._load_model()

        # Build input tensor: (1, n_z, in_channels)
        param_order = [
            "permeability", "young_modulus", "poisson_ratio",
            "biot_coefficient", "porosity",
        ]
        param_vals = [params.get(k, 0.0) for k in param_order]
        n_z = 21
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
            for _ in range(n_mc):
                y_pred = model(x_t)
                predictions.append(y_pred.squeeze(0).cpu().numpy())

        preds = np.stack(predictions, axis=0)  # (n_mc, n_z, out_ch)
        mean = preds.mean(axis=0)
        std = preds.std(axis=0)

        field_names = ["displacement_z", "pressure", "effective_stress"]
        mean_dict = {}
        std_dict = {}
        for i, name in enumerate(field_names):
            if i < mean.shape[-1]:
                mean_dict[name] = mean[:, i].tolist()
                std_dict[name] = std[:, i].tolist()

        return {
            "mean": mean_dict,
            "std": std_dict,
            "n_mc": n_mc,
            "status": "completed",
        }
