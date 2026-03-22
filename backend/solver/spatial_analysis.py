#!/usr/bin/env python3
"""
Spatial Statistical Analysis: Variograms and Kriging.

Performs geostatistical analysis on poroelastic simulation fields
(pressure, displacement) using variogram modelling and Ordinary Kriging.

Features:
  - Variogram computation for pressure and displacement fields
  - Models: Spherical, Exponential, Gaussian, Matern
  - Ordinary Kriging interpolation on regular grids
  - Leave-one-out cross-validation
  - Output: variogram parameters (sill, range, nugget), kriging maps

Usage:
    python spatial_analysis.py --input field_data.json --output-dir results
"""

import argparse
import json
import math
import os
import sys
import time
from typing import Any

try:
    import numpy as np
except ImportError as exc:
    print(f"ERROR: Missing dependency - {exc}")
    sys.exit(1)

try:
    import skgstat as skg
    from skgstat import Variogram, OrdinaryKriging
    HAS_SKGSTAT = True
except ImportError:
    HAS_SKGSTAT = False

# ---------------------------------------------------------------------------
# Variogram models (fallback if skgstat unavailable)
# ---------------------------------------------------------------------------

def spherical_model(h, sill, rng, nugget=0.0):
    """Spherical variogram model."""
    h = np.asarray(h, dtype=float)
    gamma = np.where(
        h <= rng,
        nugget + (sill - nugget) * (1.5 * h / rng - 0.5 * (h / rng) ** 3),
        sill,
    )
    gamma[h == 0] = 0.0
    return gamma


def exponential_model(h, sill, rng, nugget=0.0):
    """Exponential variogram model."""
    h = np.asarray(h, dtype=float)
    gamma = nugget + (sill - nugget) * (1.0 - np.exp(-3.0 * h / rng))
    gamma[h == 0] = 0.0
    return gamma


def gaussian_model(h, sill, rng, nugget=0.0):
    """Gaussian variogram model."""
    h = np.asarray(h, dtype=float)
    gamma = nugget + (sill - nugget) * (1.0 - np.exp(-3.0 * (h / rng) ** 2))
    gamma[h == 0] = 0.0
    return gamma


def matern_model(h, sill, rng, nugget=0.0, nu=1.5):
    """Matern variogram model (simplified for nu=0.5,1.5,2.5)."""
    h = np.asarray(h, dtype=float)
    eps = 1e-30
    scaled = np.sqrt(2.0 * nu) * h / max(rng, eps)

    if abs(nu - 0.5) < 0.01:
        # Exponential
        cov = np.exp(-scaled)
    elif abs(nu - 1.5) < 0.01:
        cov = (1.0 + scaled) * np.exp(-scaled)
    elif abs(nu - 2.5) < 0.01:
        cov = (1.0 + scaled + scaled ** 2 / 3.0) * np.exp(-scaled)
    else:
        # Fallback to exponential
        cov = np.exp(-scaled)

    gamma = nugget + (sill - nugget) * (1.0 - cov)
    gamma[h == 0] = 0.0
    return gamma


VARIOGRAM_MODELS = {
    "spherical": spherical_model,
    "exponential": exponential_model,
    "gaussian": gaussian_model,
    "matern": matern_model,
}


# ---------------------------------------------------------------------------
# Empirical variogram computation
# ---------------------------------------------------------------------------
def compute_empirical_variogram(coords: np.ndarray, values: np.ndarray,
                                 n_lags: int = 15, max_lag: float | None = None):
    """Compute empirical (experimental) variogram.

    Args:
        coords: (n, 2) or (n, 3) array of spatial coordinates.
        values: (n,) array of field values.
        n_lags: number of lag bins.
        max_lag: maximum lag distance (default: half of max pairwise distance).

    Returns:
        lag_centers: (n_lags,) bin centres.
        semivariance: (n_lags,) experimental semivariance.
        counts: (n_lags,) number of pairs per bin.
    """
    n = len(values)
    # Compute pairwise distances and squared differences
    dists = []
    sq_diffs = []
    for i in range(n):
        for j in range(i + 1, n):
            d = np.linalg.norm(coords[i] - coords[j])
            dists.append(d)
            sq_diffs.append((values[i] - values[j]) ** 2)

    dists = np.array(dists)
    sq_diffs = np.array(sq_diffs)

    if max_lag is None:
        max_lag = dists.max() / 2.0

    bin_edges = np.linspace(0, max_lag, n_lags + 1)
    lag_centers = (bin_edges[:-1] + bin_edges[1:]) / 2.0
    semivariance = np.zeros(n_lags)
    counts = np.zeros(n_lags, dtype=int)

    for b in range(n_lags):
        mask = (dists >= bin_edges[b]) & (dists < bin_edges[b + 1])
        if mask.sum() > 0:
            semivariance[b] = 0.5 * sq_diffs[mask].mean()
            counts[b] = mask.sum()

    return lag_centers, semivariance, counts


# ---------------------------------------------------------------------------
# Variogram fitting (least squares)
# ---------------------------------------------------------------------------
def fit_variogram_model(lag_centers: np.ndarray, semivariance: np.ndarray,
                         model_name: str = "spherical"):
    """Fit a variogram model to experimental data using least squares.

    Returns:
        dict with sill, range, nugget, model, rmse.
    """
    from scipy.optimize import minimize as scipy_minimize

    model_func = VARIOGRAM_MODELS.get(model_name, spherical_model)

    # Initial guesses
    data_var = np.var(semivariance[semivariance > 0]) if np.any(semivariance > 0) else 1.0
    sill0 = float(semivariance.max()) if semivariance.max() > 0 else data_var
    range0 = float(lag_centers[len(lag_centers) // 2])
    nugget0 = float(semivariance[0]) if semivariance[0] > 0 else 0.0

    # Filter out zero-count bins
    valid = semivariance > 0
    if valid.sum() < 3:
        return {
            "sill": sill0, "range": range0, "nugget": nugget0,
            "model": model_name, "rmse": float("inf"),
        }

    lags_v = lag_centers[valid]
    sv_v = semivariance[valid]

    def residuals(params):
        s, r, n = params
        if s <= 0 or r <= 0 or n < 0 or n > s:
            return 1e10
        pred = model_func(lags_v, s, r, n)
        return float(np.mean((sv_v - pred) ** 2))

    result = scipy_minimize(
        residuals,
        x0=[sill0, range0, nugget0],
        method="Nelder-Mead",
        options={"maxiter": 5000, "xatol": 1e-8, "fatol": 1e-8},
    )

    sill, rng, nugget = result.x
    sill = max(sill, 1e-30)
    rng = max(rng, 1e-30)
    nugget = max(nugget, 0.0)

    pred = model_func(lags_v, sill, rng, nugget)
    rmse = float(np.sqrt(np.mean((sv_v - pred) ** 2)))

    return {
        "sill": float(sill),
        "range": float(rng),
        "nugget": float(nugget),
        "model": model_name,
        "rmse": rmse,
    }


# ---------------------------------------------------------------------------
# Ordinary Kriging
# ---------------------------------------------------------------------------
def ordinary_kriging(
    coords: np.ndarray, values: np.ndarray,
    grid_x: np.ndarray, grid_y: np.ndarray,
    model_name: str = "spherical",
    sill: float = 1.0, rng: float = 1.0, nugget: float = 0.0,
):
    """Ordinary Kriging interpolation on a regular grid.

    Args:
        coords: (n, 2) observation locations.
        values: (n,) observed values.
        grid_x, grid_y: 1D arrays defining the prediction grid.
        model_name: variogram model name.
        sill, rng, nugget: fitted variogram parameters.

    Returns:
        predictions: (ny, nx) kriging predictions.
        variances: (ny, nx) kriging variances.
    """
    model_func = VARIOGRAM_MODELS.get(model_name, spherical_model)
    n = len(values)

    # Build kriging matrix (n+1 x n+1) with Lagrange multiplier
    K = np.zeros((n + 1, n + 1))
    for i in range(n):
        for j in range(n):
            h = np.linalg.norm(coords[i] - coords[j])
            K[i, j] = model_func(np.array([h]), sill, rng, nugget)[0]
        K[i, n] = 1.0
        K[n, i] = 1.0
    K[n, n] = 0.0

    # Regularize for numerical stability
    K[:n, :n] += np.eye(n) * 1e-10

    try:
        K_inv = np.linalg.inv(K)
    except np.linalg.LinAlgError:
        K_inv = np.linalg.pinv(K)

    nx, ny = len(grid_x), len(grid_y)
    predictions = np.zeros((ny, nx))
    variances = np.zeros((ny, nx))

    for iy, gy in enumerate(grid_y):
        for ix, gx in enumerate(grid_x):
            target = np.array([gx, gy])
            k_vec = np.zeros(n + 1)
            for i in range(n):
                h = np.linalg.norm(coords[i] - target)
                k_vec[i] = model_func(np.array([h]), sill, rng, nugget)[0]
            k_vec[n] = 1.0

            weights = K_inv @ k_vec
            predictions[iy, ix] = np.dot(weights[:n], values)
            variances[iy, ix] = max(0.0, np.dot(weights, k_vec))

    return predictions, variances


# ---------------------------------------------------------------------------
# Cross-validation (leave-one-out)
# ---------------------------------------------------------------------------
def leave_one_out_cv(
    coords: np.ndarray, values: np.ndarray,
    model_name: str = "spherical",
    sill: float = 1.0, rng: float = 1.0, nugget: float = 0.0,
):
    """Leave-one-out cross-validation for kriging.

    Returns:
        dict with mae, rmse, r2, residuals.
    """
    model_func = VARIOGRAM_MODELS.get(model_name, spherical_model)
    n = len(values)
    predictions = np.zeros(n)
    residuals = np.zeros(n)

    for leave_out in range(n):
        # Build system without point leave_out
        idx = [i for i in range(n) if i != leave_out]
        m = len(idx)
        sub_coords = coords[idx]
        sub_values = values[idx]

        K = np.zeros((m + 1, m + 1))
        for i in range(m):
            for j in range(m):
                h = np.linalg.norm(sub_coords[i] - sub_coords[j])
                K[i, j] = model_func(np.array([h]), sill, rng, nugget)[0]
            K[i, m] = 1.0
            K[m, i] = 1.0
        K[m, m] = 0.0
        K[:m, :m] += np.eye(m) * 1e-10

        try:
            K_inv = np.linalg.inv(K)
        except np.linalg.LinAlgError:
            K_inv = np.linalg.pinv(K)

        k_vec = np.zeros(m + 1)
        for i in range(m):
            h = np.linalg.norm(sub_coords[i] - coords[leave_out])
            k_vec[i] = model_func(np.array([h]), sill, rng, nugget)[0]
        k_vec[m] = 1.0

        weights = K_inv @ k_vec
        predictions[leave_out] = np.dot(weights[:m], sub_values)
        residuals[leave_out] = values[leave_out] - predictions[leave_out]

    mae = float(np.mean(np.abs(residuals)))
    rmse = float(np.sqrt(np.mean(residuals ** 2)))
    ss_res = np.sum(residuals ** 2)
    ss_tot = np.sum((values - values.mean()) ** 2)
    r2 = float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0

    return {
        "mae": mae,
        "rmse": rmse,
        "r2": r2,
        "residuals": residuals.tolist(),
        "predictions": predictions.tolist(),
    }


# ---------------------------------------------------------------------------
# Main spatial analysis pipeline
# ---------------------------------------------------------------------------
class SpatialAnalyzer:
    """Geostatistical analysis for poroelastic fields."""

    SUPPORTED_MODELS = ["spherical", "exponential", "gaussian", "matern"]

    def __init__(self, output_dir: str = "results"):
        self.output_dir = output_dir
        os.makedirs(output_dir, exist_ok=True)

    def analyze_field(
        self,
        coords: np.ndarray,
        values: np.ndarray,
        field_name: str = "field",
        n_lags: int = 15,
        grid_resolution: int = 50,
    ) -> dict[str, Any]:
        """Run full geostatistical analysis on a field.

        Args:
            coords: (n, 2) or (n, 3) spatial coordinates. If 3D, uses first 2 dims.
            values: (n,) field values.
            field_name: name of the field for reporting.
            n_lags: number of variogram lag bins.
            grid_resolution: resolution of kriging grid.

        Returns:
            Analysis results dict.
        """
        if coords.shape[1] > 2:
            coords_2d = coords[:, :2]
        else:
            coords_2d = coords

        print(f"[Spatial] Analysing field '{field_name}' ({len(values)} points)...")

        # 1. Compute empirical variogram
        lag_centers, semivariance, counts = compute_empirical_variogram(
            coords_2d, values, n_lags=n_lags,
        )

        # 2. Fit all variogram models
        model_fits = {}
        best_model = None
        best_rmse = float("inf")

        for model_name in self.SUPPORTED_MODELS:
            try:
                fit = fit_variogram_model(lag_centers, semivariance, model_name)
                model_fits[model_name] = fit
                if fit["rmse"] < best_rmse:
                    best_rmse = fit["rmse"]
                    best_model = model_name
            except Exception as exc:
                model_fits[model_name] = {"error": str(exc)}

        if best_model is None:
            best_model = "spherical"

        best_fit = model_fits[best_model]
        print(f"  Best model: {best_model} "
              f"(sill={best_fit.get('sill', 0):.4e}, "
              f"range={best_fit.get('range', 0):.4f}, "
              f"nugget={best_fit.get('nugget', 0):.4e})")

        # 3. Ordinary Kriging on a regular grid
        x_min, x_max = coords_2d[:, 0].min(), coords_2d[:, 0].max()
        y_min, y_max = coords_2d[:, 1].min(), coords_2d[:, 1].max()
        pad_x = (x_max - x_min) * 0.05 or 0.1
        pad_y = (y_max - y_min) * 0.05 or 0.1

        grid_x = np.linspace(x_min - pad_x, x_max + pad_x, grid_resolution)
        grid_y = np.linspace(y_min - pad_y, y_max + pad_y, grid_resolution)

        predictions, variances = ordinary_kriging(
            coords_2d, values, grid_x, grid_y,
            model_name=best_model,
            sill=best_fit["sill"],
            rng=best_fit["range"],
            nugget=best_fit["nugget"],
        )

        # 4. Leave-one-out cross-validation
        cv_results = leave_one_out_cv(
            coords_2d, values,
            model_name=best_model,
            sill=best_fit["sill"],
            rng=best_fit["range"],
            nugget=best_fit["nugget"],
        )
        print(f"  LOO-CV: RMSE={cv_results['rmse']:.4e}, R2={cv_results['r2']:.4f}")

        result = {
            "field_name": field_name,
            "n_points": len(values),
            "empirical_variogram": {
                "lag_centers": lag_centers.tolist(),
                "semivariance": semivariance.tolist(),
                "counts": counts.tolist(),
            },
            "model_fits": model_fits,
            "best_model": best_model,
            "best_variogram_params": {
                "sill": best_fit.get("sill"),
                "range": best_fit.get("range"),
                "nugget": best_fit.get("nugget"),
            },
            "kriging": {
                "grid_x": grid_x.tolist(),
                "grid_y": grid_y.tolist(),
                "predictions": predictions.tolist(),
                "variances": variances.tolist(),
                "prediction_stats": {
                    "mean": float(np.mean(predictions)),
                    "std": float(np.std(predictions)),
                    "min": float(np.min(predictions)),
                    "max": float(np.max(predictions)),
                },
                "variance_stats": {
                    "mean": float(np.mean(variances)),
                    "max": float(np.max(variances)),
                },
            },
            "cross_validation": cv_results,
        }

        return result

    def analyze(
        self,
        data: dict[str, Any],
        run_id: str = "spatial",
    ) -> dict[str, Any]:
        """Run spatial analysis on input data.

        Args:
            data: dict with 'coordinates' (list of [x,y] or [x,y,z]) and
                  field arrays like 'pressure', 'displacement'.
            run_id: identifier for the run.

        Returns:
            Full results dict.
        """
        t0 = time.time()

        coords = np.array(data["coordinates"])
        results: dict[str, Any] = {
            "run_id": run_id,
            "n_points": len(coords),
            "fields": {},
        }

        # Analyze each field present in data
        for field_name in ["pressure", "displacement", "porosity", "permeability"]:
            if field_name in data and data[field_name] is not None:
                values = np.array(data[field_name], dtype=float)
                if len(values) == len(coords):
                    field_result = self.analyze_field(
                        coords, values, field_name=field_name,
                    )
                    results["fields"][field_name] = field_result

        results["elapsed_seconds"] = round(time.time() - t0, 2)

        # Save
        results_file = os.path.join(self.output_dir, f"spatial_results_{run_id}.json")
        with open(results_file, "w") as f:
            json.dump(results, f, indent=2)
        print(f"[Spatial] Results saved to {results_file}")

        return results

    def analyze_with_skgstat(
        self,
        coords: np.ndarray,
        values: np.ndarray,
        field_name: str = "field",
    ) -> dict[str, Any]:
        """Variogram analysis using scikit-gstat (if available).

        Falls back to built-in implementation if skgstat is not installed.
        """
        if not HAS_SKGSTAT:
            print("[Spatial] scikit-gstat not available, using built-in implementation.")
            return self.analyze_field(coords, values, field_name)

        coords_2d = coords[:, :2] if coords.shape[1] > 2 else coords

        model_results = {}
        best_model = None
        best_rmse = float("inf")

        for model_name in ["spherical", "exponential", "gaussian", "matern"]:
            try:
                V = Variogram(
                    coords_2d, values,
                    model=model_name,
                    n_lags=15,
                    normalize=False,
                )
                params = V.parameters
                model_results[model_name] = {
                    "sill": float(params[1]) if len(params) > 1 else float(V.sill),
                    "range": float(params[0]) if len(params) > 0 else float(V.effective_range),
                    "nugget": float(V.nugget) if hasattr(V, 'nugget') else 0.0,
                    "rmse": float(V.rmse) if hasattr(V, 'rmse') else 0.0,
                    "model": model_name,
                }
                rmse = model_results[model_name]["rmse"]
                if rmse < best_rmse:
                    best_rmse = rmse
                    best_model = model_name
            except Exception as exc:
                model_results[model_name] = {"error": str(exc)}

        # Kriging with best model
        kriging_result = {}
        if best_model:
            try:
                V_best = Variogram(
                    coords_2d, values,
                    model=best_model,
                    n_lags=15,
                )
                ok = OrdinaryKriging(V_best)

                x_min, x_max = coords_2d[:, 0].min(), coords_2d[:, 0].max()
                y_min, y_max = coords_2d[:, 1].min(), coords_2d[:, 1].max()
                grid_x = np.linspace(x_min, x_max, 50)
                grid_y = np.linspace(y_min, y_max, 50)
                xx, yy = np.meshgrid(grid_x, grid_y)
                grid_pts = np.column_stack([xx.ravel(), yy.ravel()])

                predictions = ok.transform(grid_pts)
                kriging_result = {
                    "grid_x": grid_x.tolist(),
                    "grid_y": grid_y.tolist(),
                    "predictions": predictions.reshape(50, 50).tolist(),
                }
            except Exception as exc:
                kriging_result = {"error": str(exc)}

        return {
            "field_name": field_name,
            "backend": "scikit-gstat",
            "model_fits": model_results,
            "best_model": best_model,
            "kriging": kriging_result,
        }


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def parse_args():
    parser = argparse.ArgumentParser(
        description="Spatial analysis (variograms + kriging) for poroelastic fields"
    )
    parser.add_argument("--input", type=str, required=True,
                        help="Path to JSON input file with coordinates and field data")
    parser.add_argument("--output-dir", type=str, default="results",
                        help="Output directory (default: results)")
    parser.add_argument("--id", type=str, default="spatial",
                        help="Run identifier (default: spatial)")
    return parser.parse_args()


def main():
    args = parse_args()

    with open(args.input) as f:
        data = json.load(f)

    analyzer = SpatialAnalyzer(output_dir=args.output_dir)
    result = analyzer.analyze(data, run_id=args.id)

    print(f"\n=== Spatial Analysis Results ===")
    print(f"  Fields analysed: {list(result['fields'].keys())}")
    for fname, fdata in result["fields"].items():
        bp = fdata.get("best_variogram_params", {})
        cv = fdata.get("cross_validation", {})
        print(f"  {fname}: model={fdata.get('best_model')}, "
              f"sill={bp.get('sill', 0):.4e}, range={bp.get('range', 0):.4f}, "
              f"CV-R2={cv.get('r2', 0):.4f}")
    print(f"  Elapsed: {result['elapsed_seconds']}s")


if __name__ == "__main__":
    main()
