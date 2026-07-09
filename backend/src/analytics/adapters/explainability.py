"""Adapter wrapping the solver's SHAP/LIME explainability module.

Delegates to ``backend/solver/model_explainability.py`` which contains
the full KernelSHAP and LIME implementations.  This adapter translates
between the hexagonal-architecture ports and the solver-level wrappers.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import numpy as np

logger = logging.getLogger(__name__)

# Filesystem location of the solver package (used only to resolve the
# default model artefact directory). The solver code itself is imported
# as a regular package (``from solver.model_explainability import ...``),
# same pattern as src/simulation/adapters/fenicsx_solver.py — no sys.path
# manipulation.
_SOLVER_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "solver")
)


class ExplainabilityAdapter:
    """Adapter that exposes SHAP and LIME analysis via the solver module.

    All heavy lifting is done by ``model_explainability.SHAPAnalyser`` and
    ``model_explainability.LIMEAnalyser``; this class only handles model
    loading and background-data generation.
    """

    def __init__(self, model_dir: str | None = None) -> None:
        self._model_dir = model_dir or os.path.join(
            _SOLVER_DIR, "results", "surrogate_models"
        )

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------

    def _build_wrapper(self) -> Any:
        """Create a ``SklearnWrapper`` from the solver module."""
        from solver.model_explainability import SklearnWrapper

        return SklearnWrapper(self._model_dir)

    @staticmethod
    def _make_background(X: np.ndarray | None = None) -> np.ndarray:
        """Return background data for SHAP (use *X* or synthetic fallback)."""
        if X is not None and X.shape[0] > 0:
            return X
        from solver.model_explainability import load_background_data

        return load_background_data("")

    # ------------------------------------------------------------------
    # SHAP
    # ------------------------------------------------------------------

    def compute_shap(
        self,
        X_explain: np.ndarray,
        n_samples: int = 100,
        background: np.ndarray | None = None,
    ) -> dict[str, Any]:
        """Compute KernelSHAP values for ``X_explain``.

        Args:
            X_explain: (n, 5) parameter vectors to explain.
            n_samples: Number of KernelSHAP coalition samples.
            background: Optional background dataset; synthetic if omitted.

        Returns:
            Dictionary with ``shap_values``, ``feature_importance``,
            ``expected_values``, ``feature_names``, and ``target_names``.
        """
        from solver.model_explainability import SHAPAnalyser

        wrapper = self._build_wrapper()
        bg = self._make_background(background)

        analyser = SHAPAnalyser(
            predict_fn=wrapper.predict,
            background_data=bg,
        )
        return analyser.compute_shap_values(X_explain, n_samples=n_samples)

    # ------------------------------------------------------------------
    # LIME
    # ------------------------------------------------------------------

    def compute_lime(
        self,
        x_instance: np.ndarray,
        target_idx: int = 0,
        num_features: int = 5,
        num_samples: int = 500,
        background: np.ndarray | None = None,
    ) -> dict[str, Any]:
        """Compute a LIME explanation for a single instance.

        Args:
            x_instance: (5,) parameter vector.
            target_idx: Index of the output target to explain.
            num_features: Number of top features to return.
            num_samples: LIME perturbation budget.
            background: Training data for LIME statistics.

        Returns:
            Dictionary with ``target``, ``local_prediction``,
            ``feature_weights``, ``intercept``, and ``r2_score``.
        """
        from solver.model_explainability import LIMEAnalyser

        wrapper = self._build_wrapper()
        bg = self._make_background(background)

        analyser = LIMEAnalyser(
            predict_fn=wrapper.predict,
            training_data=bg,
        )
        return analyser.explain_instance(
            x_instance,
            target_idx=target_idx,
            num_features=num_features,
            num_samples=num_samples,
        )

    # ------------------------------------------------------------------
    # Plot generation
    # ------------------------------------------------------------------

    def generate_shap_plots(
        self,
        X_explain: np.ndarray,
        output_dir: str,
        n_samples: int = 100,
        background: np.ndarray | None = None,
    ) -> list[str]:
        """Generate SHAP summary and dependence plots.

        Returns:
            List of file paths to the generated PNG images.
        """
        from solver.model_explainability import SHAPAnalyser

        wrapper = self._build_wrapper()
        bg = self._make_background(background)

        analyser = SHAPAnalyser(
            predict_fn=wrapper.predict,
            background_data=bg,
        )
        return analyser.generate_plots(X_explain, output_dir, n_samples=n_samples)
