"""Uncertainty quantification predictors for FNO surrogate models.

Provides two complementary uncertainty estimation approaches:

- **MCDropoutPredictor**: Uses MC Dropout on FNO1dMCDropout models to
  estimate epistemic uncertainty via stochastic forward passes.

- **GPUncertaintyPredictor**: Wraps a scikit-learn Gaussian Process
  regressor to provide analytical mean and variance predictions.

Usage::

    from fno_uncertainty import MCDropoutPredictor, GPUncertaintyPredictor

    mc = MCDropoutPredictor(model, device="cpu")
    mean, std = mc.predict(params_tensor, n_samples=50)

    gp = GPUncertaintyPredictor()
    gp.fit(X_train, y_train)
    mean, std = gp.predict(X_test, return_std=True)
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

import numpy as np
import torch
import torch.nn as nn

if TYPE_CHECKING:
    from sklearn.gaussian_process import GaussianProcessRegressor

logger = logging.getLogger(__name__)


class MCDropoutPredictor:
    """Epistemic uncertainty via Monte Carlo Dropout.

    Runs N stochastic forward passes through a dropout-enabled model
    (in ``train()`` mode) and returns the mean and standard deviation
    of the resulting predictions.

    Args:
        model: A PyTorch model with ``nn.Dropout`` layers (e.g.
            ``FNO1dMCDropout``).
        device: Compute device ('cpu', 'cuda', or 'auto').
    """

    def __init__(
        self,
        model: nn.Module,
        device: str = "auto",
    ) -> None:
        if device == "auto":
            self._device = torch.device(
                "cuda" if torch.cuda.is_available() else "cpu"
            )
        else:
            self._device = torch.device(device)

        self.model = model.to(self._device)

    def predict(
        self,
        params: torch.Tensor | np.ndarray,
        n_samples: int = 50,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Run MC Dropout inference.

        Args:
            params: Input tensor of shape ``(batch, seq_len, in_channels)``
                or ``(seq_len, in_channels)`` (batch dim added automatically).
            n_samples: Number of stochastic forward passes.

        Returns:
            Tuple ``(mean, std)`` where each has shape
            ``(batch, seq_len, out_channels)`` (or without batch dim if
            the input was 2-D).
        """
        if isinstance(params, np.ndarray):
            params = torch.tensor(params, dtype=torch.float32)

        squeeze_batch = False
        if params.ndim == 2:
            params = params.unsqueeze(0)
            squeeze_batch = True

        params = params.to(self._device)

        # Enable dropout by switching to train mode
        self.model.train()

        predictions = []
        with torch.no_grad():
            for _ in range(n_samples):
                y_pred = self.model(params)
                predictions.append(y_pred.cpu().numpy())

        preds = np.stack(predictions, axis=0)  # (n_samples, B, S, C)
        mean = preds.mean(axis=0)
        std = preds.std(axis=0)

        if squeeze_batch:
            mean = mean.squeeze(0)
            std = std.squeeze(0)

        logger.debug(
            "MC Dropout: %d passes, mean_range=[%.4f, %.4f], "
            "avg_std=%.4f",
            n_samples, mean.min(), mean.max(), std.mean(),
        )

        return mean, std


class GPUncertaintyPredictor:
    """Gaussian Process uncertainty predictor using scikit-learn.

    Provides analytical predictive mean and standard deviation via a GP
    regressor. Suitable for low-dimensional parameter spaces where the
    GP covariance matrix fits in memory.

    Args:
        kernel: Optional sklearn kernel. Defaults to RBF + WhiteKernel.
        n_restarts: Number of optimizer restarts for kernel hyperparameters.
        alpha: Noise level (regularisation) added to the diagonal.
    """

    def __init__(
        self,
        kernel: object | None = None,
        n_restarts: int = 10,
        alpha: float = 1e-6,
    ) -> None:
        self._kernel = kernel
        self._n_restarts = n_restarts
        self._alpha = alpha
        self._gp: GaussianProcessRegressor | None = None
        self._fitted = False

    def _build_gp(self) -> GaussianProcessRegressor:
        """Lazily construct the GP regressor."""
        from sklearn.gaussian_process import GaussianProcessRegressor
        from sklearn.gaussian_process.kernels import (
            RBF,
            ConstantKernel,
            WhiteKernel,
        )

        if self._kernel is None:
            kernel = ConstantKernel(1.0) * RBF(length_scale=1.0) + WhiteKernel(
                noise_level=1e-3
            )
        else:
            kernel = self._kernel

        return GaussianProcessRegressor(
            kernel=kernel,
            n_restarts_optimizer=self._n_restarts,
            alpha=self._alpha,
            normalize_y=True,
        )

    def fit(
        self,
        X: np.ndarray,
        y: np.ndarray,
    ) -> GPUncertaintyPredictor:
        """Fit the Gaussian Process to training data.

        Args:
            X: Input features, shape ``(n_samples, n_features)``.
            y: Target values, shape ``(n_samples,)`` or
               ``(n_samples, n_outputs)``.

        Returns:
            self, for method chaining.
        """
        self._gp = self._build_gp()
        logger.info(
            "Fitting GP: X=%s, y=%s", X.shape, y.shape,
        )
        self._gp.fit(X, y)
        self._fitted = True
        logger.info(
            "GP fitted. Kernel: %s, log-marginal-likelihood: %.3f",
            self._gp.kernel_,
            self._gp.log_marginal_likelihood_value_,
        )
        return self

    def predict(
        self,
        X: np.ndarray,
        return_std: bool = True,
    ) -> np.ndarray | tuple[np.ndarray, np.ndarray]:
        """Predict mean (and optionally std) at new input points.

        Args:
            X: Input features, shape ``(n_samples, n_features)``.
            return_std: If True, return ``(mean, std)`` tuple.

        Returns:
            Mean predictions, or ``(mean, std)`` if ``return_std=True``.

        Raises:
            RuntimeError: If the model has not been fitted.
        """
        if not self._fitted or self._gp is None:
            raise RuntimeError(
                "GPUncertaintyPredictor has not been fitted. Call fit() first."
            )

        mean, std = self._gp.predict(X, return_std=True)

        if return_std:
            return mean, std
        return mean
