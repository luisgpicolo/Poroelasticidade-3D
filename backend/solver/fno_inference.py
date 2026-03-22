#!/usr/bin/env python3
"""
FNO Inference Engine for Biot Poroelasticity Surrogate Model.

Loads a trained Fourier Neural Operator and predicts displacement, pressure,
and effective stress fields for given material parameters.  Supports:
    - Single-model inference
    - Ensemble uncertainty quantification (multiple seeds)
    - Performance benchmarking vs FEM solver
    - Output in solver-compatible JSON format

Usage:
    python fno_inference.py --model models/fno_biot.pt \\
                            --config config.json \\
                            --output results/fno_prediction.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

import torch
import torch.nn as nn

# Local imports
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)
from fno_model import FNO1d


# ═══════════════════════════════════════════════════════════════════════════
# Inference Engine
# ═══════════════════════════════════════════════════════════════════════════

class FNOInferenceEngine:
    """Load a trained FNO and run inference on new parameter sets.

    The engine handles:
        1. Model loading and device placement
        2. Input normalisation (using training statistics)
        3. Forward pass through the FNO
        4. Output de-normalisation to physical units
        5. Formatting output as solver-compatible JSON

    Args:
        model_path: Path to saved checkpoint (.pt file).
        device:     Compute device ('cpu', 'cuda', or 'auto').
    """

    def __init__(self, model_path: str, device: str = "auto") -> None:
        if device == "auto":
            self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        else:
            self.device = torch.device(device)

        # Load checkpoint
        print(f"[inference] Loading model from {model_path}")
        self.checkpoint = torch.load(
            model_path, map_location=self.device, weights_only=False,
        )

        # Reconstruct model from saved config
        cfg = self.checkpoint["config"]
        self.model = FNO1d(
            in_channels=cfg["in_channels"],
            out_channels=cfg["out_channels"],
            modes=cfg["modes"],
            width=cfg["width"],
            n_layers=cfg["n_layers"],
        ).to(self.device)
        self.model.load_state_dict(self.checkpoint["model_state_dict"])
        self.model.eval()

        # Normalisation statistics
        self.norm_stats = self.checkpoint.get("normalisation", {})

        print(f"[inference] Model loaded on {self.device}")
        print(f"[inference] Architecture: FNO1d(modes={cfg['modes']}, "
              f"width={cfg['width']}, layers={cfg['n_layers']})")
        print(f"[inference] Parameters: {self.model.count_parameters():,}")

    def predict(
        self,
        params: Dict[str, float],
        n_z: int = 21,
        n_t: int = 50,
    ) -> Dict[str, Any]:
        """Predict fields for a given set of material parameters.

        Args:
            params: Dictionary with keys 'k', 'E', 'nu', 'alpha', 'phi'.
            n_z:    Number of spatial nodes.
            n_t:    Number of time steps.

        Returns:
            Dictionary with mesh, fields, time_steps, and timing info.
        """
        t_start = time.perf_counter()

        # Extract and order parameters
        param_vec = np.array([
            params["k"],       # permeability
            params["E"],       # Young's modulus
            params["nu"],      # Poisson's ratio
            params["alpha"],   # Biot coefficient
            params["phi"],     # porosity
        ], dtype=np.float32)

        # Normalise parameters
        param_min = np.array(self.norm_stats.get("param_min", [0]*5), dtype=np.float32)
        param_max = np.array(self.norm_stats.get("param_max", [1]*5), dtype=np.float32)
        param_range = param_max - param_min
        param_range[param_range < 1e-30] = 1.0
        param_norm = (param_vec - param_min) / param_range

        # Build spatial and temporal grids
        z_min = float(self.norm_stats.get("z_min", 0.0))
        z_max = float(self.norm_stats.get("z_max", 1.0))
        t_min = float(self.norm_stats.get("t_min", 0.0))
        t_max = float(self.norm_stats.get("t_max", 1.0))

        z_phys = np.linspace(z_min, z_max, n_z)
        t_phys = np.geomspace(max(t_min, t_max / n_t), t_max, n_t)

        z_norm = (z_phys - z_min) / (z_max - z_min + 1e-30)
        t_norm = (t_phys - t_min) / (t_max - t_min + 1e-30)

        # Construct input tensor: (1, n_t*n_z, 7)
        grid_size = n_t * n_z
        params_broadcast = np.tile(param_norm, (grid_size, 1))        # (TZ, 5)
        zz = np.tile(z_norm, n_t).astype(np.float32)                  # (TZ,)
        tt = np.repeat(t_norm, n_z).astype(np.float32)                # (TZ,)
        x_input = np.column_stack([params_broadcast, zz, tt])         # (TZ, 7)

        x_tensor = torch.tensor(x_input, dtype=torch.float32).unsqueeze(0).to(self.device)

        # Inference
        with torch.no_grad():
            y_pred = self.model(x_tensor)   # (1, TZ, F)

        y_np = y_pred.squeeze(0).cpu().numpy()   # (TZ, F)

        # De-normalise output fields
        field_mean = np.array(self.norm_stats.get("field_mean", [0]*3), dtype=np.float32)
        field_std = np.array(self.norm_stats.get("field_std", [1]*3), dtype=np.float32)
        y_physical = y_np * field_std + field_mean

        # Reshape to (n_t, n_z, n_fields)
        n_fields = y_physical.shape[-1]
        fields_3d = y_physical.reshape(n_t, n_z, n_fields)

        inference_time_ms = (time.perf_counter() - t_start) * 1000.0

        # Build output
        field_names = ["displacement_z", "pressure", "effective_stress"]
        result: Dict[str, Any] = {
            "input_parameters": params,
            "mesh": {
                "z_coordinates": z_phys.tolist(),
                "n_nodes": n_z,
            },
            "time_steps": t_phys.tolist(),
            "n_timesteps": n_t,
            "fields": {},
            "inference_time_ms": round(inference_time_ms, 4),
            "model_info": {
                "type": "FNO1d",
                "parameters": self.model.count_parameters(),
                "device": str(self.device),
            },
        }

        for f_idx in range(min(n_fields, len(field_names))):
            result["fields"][field_names[f_idx]] = fields_3d[:, :, f_idx].tolist()

        return result


# ═══════════════════════════════════════════════════════════════════════════
# Ensemble Uncertainty Quantification
# ═══════════════════════════════════════════════════════════════════════════

class FNOEnsemble:
    """Ensemble of FNO models for uncertainty quantification.

    Trains or loads multiple FNO models (typically 5) with different
    random seeds.  Uncertainty is quantified as the standard deviation
    across ensemble member predictions.

    This deep ensemble approach provides:
        - Epistemic uncertainty estimates (model uncertainty)
        - More robust mean predictions
        - Calibrated prediction intervals

    Args:
        model_paths: List of checkpoint paths, one per ensemble member.
        device:      Compute device.
    """

    def __init__(self, model_paths: List[str], device: str = "auto") -> None:
        self.engines = [
            FNOInferenceEngine(path, device=device) for path in model_paths
        ]
        self.n_members = len(self.engines)
        print(f"[ensemble] Loaded {self.n_members} ensemble members")

    def predict_with_uncertainty(
        self,
        params: Dict[str, float],
        n_z: int = 21,
        n_t: int = 50,
    ) -> Dict[str, Any]:
        """Predict fields with uncertainty estimates.

        Returns:
            Dictionary containing:
                - mean:  Mean prediction across ensemble
                - std:   Standard deviation (epistemic uncertainty)
                - members: Individual member predictions
                - confidence_95: 95% confidence interval bounds
        """
        t_start = time.perf_counter()

        all_predictions = []
        for engine in self.engines:
            pred = engine.predict(params, n_z=n_z, n_t=n_t)
            all_predictions.append(pred)

        # Aggregate field predictions
        field_names = list(all_predictions[0]["fields"].keys())
        result: Dict[str, Any] = {
            "input_parameters": params,
            "mesh": all_predictions[0]["mesh"],
            "time_steps": all_predictions[0]["time_steps"],
            "n_timesteps": n_t,
            "fields_mean": {},
            "fields_std": {},
            "fields_ci95_lower": {},
            "fields_ci95_upper": {},
            "ensemble_size": self.n_members,
        }

        for fname in field_names:
            # Stack predictions: (n_members, n_t, n_z)
            stacked = np.array([p["fields"][fname] for p in all_predictions])
            mean = stacked.mean(axis=0)
            std = stacked.std(axis=0)

            result["fields_mean"][fname] = mean.tolist()
            result["fields_std"][fname] = std.tolist()
            result["fields_ci95_lower"][fname] = (mean - 1.96 * std).tolist()
            result["fields_ci95_upper"][fname] = (mean + 1.96 * std).tolist()

        total_ms = (time.perf_counter() - t_start) * 1000.0
        result["inference_time_ms"] = round(total_ms, 4)

        return result


# ═══════════════════════════════════════════════════════════════════════════
# Benchmarking
# ═══════════════════════════════════════════════════════════════════════════

def benchmark_vs_fem(
    engine: FNOInferenceEngine,
    n_runs: int = 100,
    fem_time_per_sample_s: float = 10.0,
) -> Dict[str, Any]:
    """Benchmark FNO inference speed against FEM solver.

    Args:
        engine: Loaded FNO inference engine.
        n_runs: Number of inference runs for timing.
        fem_time_per_sample_s: Estimated FEM solve time (seconds).

    Returns:
        Benchmark results dictionary.
    """
    print(f"[benchmark] Running {n_runs} inference passes...")

    # Reference parameters
    test_params = {
        "k": 1e-14,
        "E": 10e9,
        "nu": 0.25,
        "alpha": 0.8,
        "phi": 0.2,
    }

    # Warm-up
    for _ in range(3):
        engine.predict(test_params)

    # Timed runs
    times_ms = []
    for _ in range(n_runs):
        t0 = time.perf_counter()
        engine.predict(test_params)
        times_ms.append((time.perf_counter() - t0) * 1000.0)

    times = np.array(times_ms)
    fem_time_ms = fem_time_per_sample_s * 1000.0

    results = {
        "n_runs": n_runs,
        "fno_mean_ms": round(float(times.mean()), 4),
        "fno_median_ms": round(float(np.median(times)), 4),
        "fno_std_ms": round(float(times.std()), 4),
        "fno_min_ms": round(float(times.min()), 4),
        "fno_max_ms": round(float(times.max()), 4),
        "fem_estimated_ms": fem_time_ms,
        "speedup_mean": round(fem_time_ms / times.mean(), 1),
        "speedup_median": round(fem_time_ms / np.median(times), 1),
        "device": str(engine.device),
    }

    print(f"[benchmark] FNO:  {times.mean():.2f} +/- {times.std():.2f} ms")
    print(f"[benchmark] FEM:  ~{fem_time_ms:.0f} ms (estimated)")
    print(f"[benchmark] Speedup: {results['speedup_mean']}x (mean)")

    return results


# ═══════════════════════════════════════════════════════════════════════════
# CLI
# ═══════════════════════════════════════════════════════════════════════════

def main() -> None:
    parser = argparse.ArgumentParser(
        description="FNO inference for Biot poroelasticity",
    )
    parser.add_argument("--model", type=str, required=True,
                        help="Path to trained model checkpoint (.pt)")
    parser.add_argument("--config", type=str, default=None,
                        help="JSON config with input parameters")
    parser.add_argument("--output", type=str, default="results/fno_prediction.json",
                        help="Output JSON file path")
    parser.add_argument("--device", type=str, default="auto",
                        choices=["auto", "cpu", "cuda"])

    # Ensemble mode
    parser.add_argument("--ensemble-dir", type=str, default=None,
                        help="Directory with ensemble model checkpoints")

    # Benchmark mode
    parser.add_argument("--benchmark", action="store_true",
                        help="Run speed benchmark")
    parser.add_argument("--benchmark-runs", type=int, default=100,
                        help="Number of benchmark runs")

    args = parser.parse_args()

    # Load input parameters
    if args.config:
        with open(args.config) as f:
            config = json.load(f)
        params = {
            "k": config.get("k", config.get("permeability", 1e-14)),
            "E": config.get("E", config.get("young_modulus", 10e9)),
            "nu": config.get("nu", config.get("poisson_ratio", 0.25)),
            "alpha": config.get("alpha", config.get("biot_coefficient", 0.8)),
            "phi": config.get("phi", config.get("porosity", 0.2)),
        }
    else:
        # Default test parameters
        params = {
            "k": 1e-14,
            "E": 10e9,
            "nu": 0.25,
            "alpha": 0.8,
            "phi": 0.2,
        }

    # Ensure output directory exists
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)

    # Ensemble or single-model inference
    if args.ensemble_dir:
        # Find all .pt files in ensemble directory
        model_paths = sorted([
            os.path.join(args.ensemble_dir, f)
            for f in os.listdir(args.ensemble_dir)
            if f.endswith(".pt") and "best" in f
        ])
        if not model_paths:
            print(f"ERROR: No checkpoint files found in {args.ensemble_dir}")
            sys.exit(1)

        ensemble = FNOEnsemble(model_paths, device=args.device)
        result = ensemble.predict_with_uncertainty(params)
    else:
        engine = FNOInferenceEngine(args.model, device=args.device)
        result = engine.predict(params)

        if args.benchmark:
            bench = benchmark_vs_fem(engine, n_runs=args.benchmark_runs)
            result["benchmark"] = bench

    # Write output
    with open(args.output, "w") as f:
        json.dump(result, f, indent=2)
    print(f"[inference] Results written to {args.output}")


if __name__ == "__main__":
    main()
