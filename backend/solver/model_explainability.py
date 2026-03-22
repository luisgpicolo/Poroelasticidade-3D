#!/usr/bin/env python3
"""
SHAP and LIME Explainability for Poroelasticity Surrogate Models.

Provides post-hoc interpretability for the FNO and classical surrogate
models (GP, MLP, RF) trained on Biot consolidation data.

Methods implemented:
    - KernelSHAP: Model-agnostic Shapley value approximation.
    - LIME: Local Interpretable Model-agnostic Explanations.

These tools help answer:
    - Which material parameters most influence each output field?
    - How do parameter interactions affect predictions?
    - Why did the model make a specific prediction?

Usage:
    python model_explainability.py --model models/fno_biot.pt \\
                                   --data data/training_data.h5 \\
                                   --output results/explainability
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import warnings
from typing import Any, Callable, Dict, List, Optional, Tuple

import numpy as np

# Local imports
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

# Feature / target names consistent with the rest of the project
FEATURE_NAMES = ["permeability", "young_modulus", "poisson_ratio",
                 "biot_coefficient", "porosity"]
TARGET_NAMES = ["displacement_z", "pressure", "effective_stress"]

RESULTS_DIR = os.path.join(SCRIPT_DIR, "results")


# ═══════════════════════════════════════════════════════════════════════════
# Model Wrappers
# ═══════════════════════════════════════════════════════════════════════════

class FNOWrapper:
    """Wraps the FNO model as a scalar-output function for SHAP/LIME.

    Since SHAP and LIME operate on functions f: R^d → R^k, we need to
    reduce the FNO's spatio-temporal output to summary statistics
    (e.g. max displacement, mean pressure, peak effective stress).

    Args:
        model_path: Path to the trained FNO checkpoint.
        device: Compute device.
    """

    def __init__(self, model_path: str, device: str = "cpu") -> None:
        import torch
        from fno_inference import FNOInferenceEngine

        self.engine = FNOInferenceEngine(model_path, device=device)
        self.device = device

    def predict(self, X: np.ndarray) -> np.ndarray:
        """Predict summary statistics for a batch of parameter vectors.

        Args:
            X: (n_samples, 5) array with columns [k, E, nu, alpha, phi].

        Returns:
            (n_samples, 3) array with [max_|u_z|, max_|p|, max_|sigma'|].
        """
        results = np.zeros((X.shape[0], len(TARGET_NAMES)))

        for i in range(X.shape[0]):
            params = {
                "k": float(X[i, 0]),
                "E": float(X[i, 1]),
                "nu": float(X[i, 2]),
                "alpha": float(X[i, 3]),
                "phi": float(X[i, 4]),
            }
            pred = self.engine.predict(params, n_z=21, n_t=50)

            for f_idx, fname in enumerate(TARGET_NAMES):
                if fname in pred["fields"]:
                    field_data = np.array(pred["fields"][fname])
                    results[i, f_idx] = np.abs(field_data).max()

        return results


class SklearnWrapper:
    """Wraps sklearn surrogate models for SHAP/LIME compatibility.

    Args:
        model_dir: Directory containing saved sklearn models and scalers.
    """

    def __init__(self, model_dir: str) -> None:
        import joblib

        self.model_dir = model_dir
        self.scaler_X = joblib.load(os.path.join(model_dir, "scaler_X.joblib"))

        # Try to load the best available model
        self.model = None
        self.model_name = None
        for name in ["random_forest", "mlp_neural_network"]:
            path = os.path.join(model_dir, f"{name}.joblib")
            if os.path.exists(path):
                self.model = joblib.load(path)
                self.model_name = name
                break

        # Try GP models (per-target)
        if self.model is None:
            gp_models = []
            for tname in ["max_displacement", "max_pressure", "consolidation_time"]:
                path = os.path.join(model_dir, f"gp_{tname}.joblib")
                if os.path.exists(path):
                    gp_models.append(joblib.load(path))
            if gp_models:
                self.model = gp_models
                self.model_name = "gaussian_process"

        if self.model is None:
            raise FileNotFoundError(f"No trained models found in {model_dir}")

        print(f"[explain] Loaded sklearn model: {self.model_name}")

    def predict(self, X: np.ndarray) -> np.ndarray:
        """Predict with the sklearn model.

        Args:
            X: (n_samples, 5) raw parameter values.

        Returns:
            (n_samples, n_targets) predictions.
        """
        X_scaled = self.scaler_X.transform(X)

        if isinstance(self.model, list):
            # GP per-target
            preds = np.column_stack([
                gp.predict(X_scaled) for gp in self.model
            ])
        else:
            preds = self.model.predict(X_scaled)

        return preds


# ═══════════════════════════════════════════════════════════════════════════
# SHAP Analysis
# ═══════════════════════════════════════════════════════════════════════════

class SHAPAnalyser:
    """SHAP (SHapley Additive exPlanations) analysis for surrogate models.

    Uses KernelSHAP, which is model-agnostic and works with any prediction
    function.  KernelSHAP approximates SHAP values by treating the problem
    as a weighted linear regression in the coalitional space.

    Reference:
        Lundberg & Lee, "A Unified Approach to Interpreting Model
        Predictions", NeurIPS 2017.

    Args:
        predict_fn: Callable (n_samples, n_features) → (n_samples, n_outputs).
        background_data: Representative background dataset for KernelSHAP.
        feature_names: Names of input features.
        target_names: Names of output targets.
    """

    def __init__(
        self,
        predict_fn: Callable[[np.ndarray], np.ndarray],
        background_data: np.ndarray,
        feature_names: List[str] = FEATURE_NAMES,
        target_names: List[str] = TARGET_NAMES,
    ) -> None:
        try:
            import shap
        except ImportError:
            raise ImportError(
                "shap is required for SHAP analysis.  pip install shap"
            )

        self.predict_fn = predict_fn
        self.feature_names = feature_names
        self.target_names = target_names

        # Use a subset as background (KernelSHAP is O(2^M) per sample)
        n_bg = min(100, background_data.shape[0])
        self.background = shap.sample(background_data, n_bg)

        # Create KernelSHAP explainer
        self.explainer = shap.KernelExplainer(predict_fn, self.background)
        print(f"[shap] KernelSHAP explainer created with {n_bg} background samples")

    def compute_shap_values(
        self,
        X: np.ndarray,
        n_samples: int = 100,
    ) -> Dict[str, Any]:
        """Compute SHAP values for a set of input samples.

        Args:
            X: (n_samples, n_features) input data to explain.
            n_samples: Number of KernelSHAP coalition samples.

        Returns:
            Dictionary with SHAP values and summary statistics.
        """
        import shap

        print(f"[shap] Computing SHAP values for {X.shape[0]} samples...")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            shap_values = self.explainer.shap_values(X, nsamples=n_samples)

        # shap_values is a list of arrays, one per output target
        if not isinstance(shap_values, list):
            shap_values = [shap_values]

        result: Dict[str, Any] = {
            "feature_names": self.feature_names,
            "target_names": self.target_names[:len(shap_values)],
            "shap_values": {},
            "feature_importance": {},
            "expected_values": [],
        }

        # Expected (base) values
        base_vals = self.explainer.expected_value
        if not hasattr(base_vals, "__len__"):
            base_vals = [base_vals]
        result["expected_values"] = [float(v) for v in base_vals]

        for t_idx, sv in enumerate(shap_values):
            t_name = self.target_names[t_idx] if t_idx < len(self.target_names) else f"target_{t_idx}"

            # sv shape: (n_samples, n_features)
            result["shap_values"][t_name] = sv.tolist()

            # Mean absolute SHAP value per feature (global importance)
            importance = np.abs(sv).mean(axis=0)
            result["feature_importance"][t_name] = {
                fname: round(float(imp), 8)
                for fname, imp in zip(self.feature_names, importance)
            }

        return result

    def generate_plots(
        self,
        X: np.ndarray,
        output_dir: str,
        n_samples: int = 100,
    ) -> List[str]:
        """Generate and save SHAP visualisation plots.

        Creates:
            - Summary (bee swarm) plot per target
            - Feature dependence plots for top features
            - Force plot for a single prediction

        Args:
            X: Input data to explain.
            output_dir: Directory to save plots.
            n_samples: KernelSHAP samples.

        Returns:
            List of generated plot file paths.
        """
        import shap
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt

        os.makedirs(output_dir, exist_ok=True)
        paths: List[str] = []

        print(f"[shap] Generating plots for {X.shape[0]} samples...")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            shap_values = self.explainer.shap_values(X, nsamples=n_samples)

        if not isinstance(shap_values, list):
            shap_values = [shap_values]

        for t_idx, sv in enumerate(shap_values):
            t_name = (self.target_names[t_idx]
                      if t_idx < len(self.target_names)
                      else f"target_{t_idx}")

            # Summary (bee swarm) plot
            fig_path = os.path.join(output_dir, f"shap_summary_{t_name}.png")
            plt.figure(figsize=(10, 6))
            shap.summary_plot(
                sv, X, feature_names=self.feature_names,
                show=False, plot_type="dot",
            )
            plt.title(f"SHAP Summary — {t_name}")
            plt.tight_layout()
            plt.savefig(fig_path, dpi=150)
            plt.close()
            paths.append(fig_path)
            print(f"  Saved: {fig_path}")

            # Bar summary plot
            bar_path = os.path.join(output_dir, f"shap_bar_{t_name}.png")
            plt.figure(figsize=(10, 6))
            shap.summary_plot(
                sv, X, feature_names=self.feature_names,
                show=False, plot_type="bar",
            )
            plt.title(f"SHAP Feature Importance — {t_name}")
            plt.tight_layout()
            plt.savefig(bar_path, dpi=150)
            plt.close()
            paths.append(bar_path)

            # Dependence plot for top-2 most important features
            importance = np.abs(sv).mean(axis=0)
            top_features = np.argsort(importance)[::-1][:2]
            for feat_idx in top_features:
                dep_path = os.path.join(
                    output_dir,
                    f"shap_dependence_{t_name}_{self.feature_names[feat_idx]}.png",
                )
                plt.figure(figsize=(8, 5))
                shap.dependence_plot(
                    feat_idx, sv, X,
                    feature_names=self.feature_names,
                    show=False,
                )
                plt.title(f"SHAP Dependence — {t_name} vs {self.feature_names[feat_idx]}")
                plt.tight_layout()
                plt.savefig(dep_path, dpi=150)
                plt.close()
                paths.append(dep_path)

        return paths


# ═══════════════════════════════════════════════════════════════════════════
# LIME Analysis
# ═══════════════════════════════════════════════════════════════════════════

class LIMEAnalyser:
    """LIME (Local Interpretable Model-agnostic Explanations) analysis.

    LIME explains individual predictions by fitting an interpretable
    surrogate (sparse linear model) in the neighbourhood of the
    prediction point.

    Reference:
        Ribeiro, Singh, Guestrin, "Why Should I Trust You?", KDD 2016.

    Args:
        predict_fn: Callable (n_samples, n_features) → (n_samples, n_outputs).
        training_data: Training data for computing statistics.
        feature_names: Names of input features.
        target_names: Names of output targets.
    """

    def __init__(
        self,
        predict_fn: Callable[[np.ndarray], np.ndarray],
        training_data: np.ndarray,
        feature_names: List[str] = FEATURE_NAMES,
        target_names: List[str] = TARGET_NAMES,
    ) -> None:
        try:
            import lime
            import lime.lime_tabular
        except ImportError:
            raise ImportError(
                "lime is required for LIME analysis.  pip install lime"
            )

        self.predict_fn = predict_fn
        self.feature_names = feature_names
        self.target_names = target_names

        self.explainer = lime.lime_tabular.LimeTabularExplainer(
            training_data=training_data,
            feature_names=feature_names,
            mode="regression",
            verbose=False,
        )
        print(f"[lime] LIME explainer created with "
              f"{training_data.shape[0]} training samples")

    def explain_instance(
        self,
        x: np.ndarray,
        target_idx: int = 0,
        num_features: int = 5,
        num_samples: int = 500,
    ) -> Dict[str, Any]:
        """Generate LIME explanation for a single prediction.

        Args:
            x: (n_features,) input vector.
            target_idx: Which output target to explain.
            num_features: Number of features to include in explanation.
            num_samples: Number of perturbed samples to generate.

        Returns:
            Dictionary with feature weights and local prediction.
        """
        # LIME needs a function that returns predictions for a specific target
        def predict_target(X: np.ndarray) -> np.ndarray:
            full_pred = self.predict_fn(X)
            if full_pred.ndim == 1:
                return full_pred
            return full_pred[:, target_idx]

        explanation = self.explainer.explain_instance(
            x, predict_target,
            num_features=num_features,
            num_samples=num_samples,
        )

        # Extract explanation components
        feature_weights = explanation.as_list()
        t_name = (self.target_names[target_idx]
                  if target_idx < len(self.target_names)
                  else f"target_{target_idx}")

        return {
            "target": t_name,
            "local_prediction": float(explanation.local_pred[0])
                if hasattr(explanation, "local_pred") and explanation.local_pred is not None
                else None,
            "intercept": float(explanation.intercept[target_idx])
                if hasattr(explanation, "intercept")
                else None,
            "feature_weights": [
                {"feature": fw[0], "weight": round(float(fw[1]), 8)}
                for fw in feature_weights
            ],
            "r2_score": float(explanation.score)
                if hasattr(explanation, "score") else None,
        }

    def explain_batch(
        self,
        X: np.ndarray,
        num_features: int = 5,
        num_samples: int = 500,
    ) -> Dict[str, Any]:
        """Generate LIME explanations for multiple predictions.

        Args:
            X: (n_samples, n_features) input data.

        Returns:
            Dictionary with per-sample, per-target explanations.
        """
        n_outputs = self.predict_fn(X[:1]).shape[-1] if self.predict_fn(X[:1]).ndim > 1 else 1

        results: Dict[str, Any] = {
            "n_samples": X.shape[0],
            "n_targets": n_outputs,
            "explanations": [],
        }

        for i in range(X.shape[0]):
            sample_explanations = {}
            for t_idx in range(n_outputs):
                t_name = (self.target_names[t_idx]
                          if t_idx < len(self.target_names)
                          else f"target_{t_idx}")
                exp = self.explain_instance(
                    X[i], target_idx=t_idx,
                    num_features=num_features,
                    num_samples=num_samples,
                )
                sample_explanations[t_name] = exp

            results["explanations"].append({
                "input": X[i].tolist(),
                "targets": sample_explanations,
            })

            if (i + 1) % 10 == 0:
                print(f"[lime] Explained {i+1}/{X.shape[0]} samples")

        return results


# ═══════════════════════════════════════════════════════════════════════════
# Load Background Data
# ═══════════════════════════════════════════════════════════════════════════

def load_background_data(data_path: str) -> np.ndarray:
    """Load parameter data from HDF5 or generate synthetic background."""
    if data_path.endswith(".h5") or data_path.endswith(".hdf5"):
        try:
            import h5py
            with h5py.File(data_path, "r") as hf:
                params = np.array(hf["inputs/parameters"])
            print(f"[explain] Loaded {params.shape[0]} background samples from HDF5")
            return params
        except Exception as e:
            print(f"[explain] Failed to load HDF5: {e}")

    # Fall back to generating synthetic data
    print("[explain] Generating synthetic background data")
    rng = np.random.default_rng(42)
    n = 200
    params = np.column_stack([
        10 ** rng.uniform(-15, -12, n),   # k
        10 ** rng.uniform(9, np.log10(50e9), n),  # E
        rng.uniform(0.1, 0.4, n),          # nu
        rng.uniform(0.5, 1.0, n),          # alpha
        rng.uniform(0.05, 0.4, n),         # phi
    ])
    return params.astype(np.float32)


# ═══════════════════════════════════════════════════════════════════════════
# CLI
# ═══════════════════════════════════════════════════════════════════════════

def main() -> None:
    parser = argparse.ArgumentParser(
        description="SHAP & LIME explainability for poroelasticity surrogates",
    )
    parser.add_argument("--model", type=str, default=None,
                        help="Path to FNO model checkpoint (.pt)")
    parser.add_argument("--sklearn-dir", type=str, default=None,
                        help="Directory with sklearn surrogate models")
    parser.add_argument("--data", type=str, default=None,
                        help="Background data (HDF5 or CSV)")
    parser.add_argument("--output", type=str, default="results/explainability",
                        help="Output directory")
    parser.add_argument("--n-explain", type=int, default=50,
                        help="Number of samples to explain")
    parser.add_argument("--shap", action="store_true", default=True,
                        help="Run SHAP analysis")
    parser.add_argument("--lime", action="store_true", default=True,
                        help="Run LIME analysis")
    parser.add_argument("--plots", action="store_true", default=False,
                        help="Generate SHAP plots (requires matplotlib)")
    parser.add_argument("--device", type=str, default="cpu")

    args = parser.parse_args()
    os.makedirs(args.output, exist_ok=True)

    # Load background data
    bg_data = load_background_data(args.data) if args.data else load_background_data("")

    # Set up prediction function
    if args.model:
        wrapper = FNOWrapper(args.model, device=args.device)
        predict_fn = wrapper.predict
    elif args.sklearn_dir:
        wrapper = SklearnWrapper(args.sklearn_dir)
        predict_fn = wrapper.predict
    else:
        print("ERROR: Specify --model (FNO) or --sklearn-dir (sklearn)")
        sys.exit(1)

    # Select samples to explain
    n_explain = min(args.n_explain, bg_data.shape[0])
    rng = np.random.default_rng(123)
    explain_idx = rng.choice(bg_data.shape[0], n_explain, replace=False)
    X_explain = bg_data[explain_idx]

    # ── SHAP Analysis ────────────────────────────────────────────────────
    if args.shap:
        print("\n" + "=" * 60)
        print("  SHAP Analysis")
        print("=" * 60)

        shap_analyser = SHAPAnalyser(
            predict_fn=predict_fn,
            background_data=bg_data,
            feature_names=FEATURE_NAMES,
            target_names=TARGET_NAMES,
        )

        shap_results = shap_analyser.compute_shap_values(X_explain)

        shap_path = os.path.join(args.output, "shap_values.json")
        with open(shap_path, "w") as f:
            json.dump(shap_results, f, indent=2)
        print(f"[shap] Results saved to {shap_path}")

        # Feature importance summary
        print("\n  Global Feature Importance (mean |SHAP|):")
        for t_name, importance in shap_results["feature_importance"].items():
            print(f"\n  {t_name}:")
            sorted_imp = sorted(importance.items(), key=lambda x: -x[1])
            for fname, val in sorted_imp:
                bar = "#" * int(val / max(importance.values()) * 30)
                print(f"    {fname:<20} {val:.6f}  {bar}")

        # Generate plots if requested
        if args.plots:
            plot_dir = os.path.join(args.output, "shap_plots")
            plot_paths = shap_analyser.generate_plots(
                X_explain, output_dir=plot_dir,
            )
            print(f"[shap] Generated {len(plot_paths)} plots in {plot_dir}")

    # ── LIME Analysis ────────────────────────────────────────────────────
    if args.lime:
        print("\n" + "=" * 60)
        print("  LIME Analysis")
        print("=" * 60)

        lime_analyser = LIMEAnalyser(
            predict_fn=predict_fn,
            training_data=bg_data,
            feature_names=FEATURE_NAMES,
            target_names=TARGET_NAMES,
        )

        # Explain a subset (LIME is per-instance, so keep it manageable)
        n_lime = min(10, n_explain)
        lime_results = lime_analyser.explain_batch(X_explain[:n_lime])

        lime_path = os.path.join(args.output, "lime_explanations.json")
        with open(lime_path, "w") as f:
            json.dump(lime_results, f, indent=2)
        print(f"[lime] Results saved to {lime_path}")

        # Print first explanation as example
        if lime_results["explanations"]:
            first = lime_results["explanations"][0]
            print("\n  Example LIME explanation (sample 0):")
            for t_name, exp in first["targets"].items():
                print(f"\n  {t_name}:")
                for fw in exp["feature_weights"]:
                    print(f"    {fw['feature']:<35} weight={fw['weight']:+.6f}")
                if exp["r2_score"] is not None:
                    print(f"    Local R² = {exp['r2_score']:.4f}")

    print(f"\n[explain] All results saved to {args.output}/")


if __name__ == "__main__":
    main()
