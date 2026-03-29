#!/usr/bin/env python3
"""
LHS Dataset Generator for Poroelasticity Surrogate Models.

Generates training datasets by running the Terzaghi 1-D analytical consolidation
solver across a Latin Hypercube-sampled parameter space.  Outputs include:

  - HDF5 file with full spatiotemporal fields (pressure, displacement, stress)
  - NumPy arrays with scalar targets for classical ML pipelines
  - JSON metadata with split indices and parameter ranges

Parameter ranges (configurable via params.yaml):
    k     : permeability       [m^2]   (log-uniform)
    E     : Young's modulus    [Pa]    (log-uniform)
    nu    : Poisson's ratio    [-]
    alpha : Biot coefficient   [-]
    phi   : porosity           [-]

Usage:
    python generate_lhs_dataset.py
    python generate_lhs_dataset.py --n-samples 1000 --seed 123
    python generate_lhs_dataset.py --params-file ../../params.yaml
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np

try:
    import h5py
except ImportError:
    print("ERROR: h5py is required.  Install with: pip install h5py")
    sys.exit(1)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "data" / "training"

PARAM_NAMES = ["permeability", "young_modulus", "poisson_ratio",
               "biot_coefficient", "porosity"]

# Physical constants
P0 = 1e6           # Applied load [Pa]
H = 1.0            # Column height [m]
MU_F = 1e-3         # Dynamic viscosity of water [Pa.s]
K_F = 2.2e9          # Bulk modulus of fluid [Pa]
K_S = 36.0e9         # Bulk modulus of solid grains [Pa]

# Default discretisation
N_Z = 21             # Spatial nodes along column height
N_TIMESTEPS = 50     # Temporal snapshots
N_FOURIER = 40       # Fourier series terms for Terzaghi solution


# ---------------------------------------------------------------------------
# Latin Hypercube Sampling
# ---------------------------------------------------------------------------
def latin_hypercube_sampling(
    n_samples: int,
    bounds: List[Tuple[float, float, bool]],
    seed: int = 42,
) -> np.ndarray:
    """Generate LHS samples with stratified random sampling.

    Parameters
    ----------
    n_samples : int
        Number of samples.
    bounds : list of (lower, upper, log_scale)
        Parameter bounds.  If log_scale is True, sampling is uniform
        in log10 space.
    seed : int
        Random seed for reproducibility.

    Returns
    -------
    np.ndarray of shape (n_samples, n_dims)
        Sampled parameter values in physical units.
    """
    rng = np.random.default_rng(seed)
    n_dims = len(bounds)
    samples = np.zeros((n_samples, n_dims))

    for j, (lo, hi, log_scale) in enumerate(bounds):
        lo_t = np.log10(lo) if log_scale else lo
        hi_t = np.log10(hi) if log_scale else hi

        perm = rng.permutation(n_samples)
        for i in range(n_samples):
            u = (perm[i] + rng.random()) / n_samples
            val = lo_t + u * (hi_t - lo_t)
            samples[i, j] = 10.0 ** val if log_scale else val

    return samples


# ---------------------------------------------------------------------------
# Terzaghi 1-D consolidation -- full field solution
# ---------------------------------------------------------------------------
def terzaghi_field_solution(
    k: float,
    E: float,
    nu: float,
    alpha: float,
    phi: float,
    n_z: int = N_Z,
    n_timesteps: int = N_TIMESTEPS,
    n_fourier: int = N_FOURIER,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Compute displacement, pressure and effective stress fields.

    Parameters
    ----------
    k : float      Permeability [m^2]
    E : float      Young's modulus [Pa]
    nu : float     Poisson's ratio [-]
    alpha : float  Biot coefficient [-]
    phi : float    Porosity [-]
    n_z : int      Number of spatial nodes
    n_timesteps : int  Number of temporal snapshots
    n_fourier : int    Number of Fourier terms

    Returns
    -------
    z      : (n_z,)              spatial coordinates
    times  : (n_timesteps,)      time array
    uz     : (n_timesteps, n_z)  displacement field
    p      : (n_timesteps, n_z)  pore-pressure field
    sigma  : (n_timesteps, n_z)  effective stress field
    """
    # Derived elastic constants
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    M_biot = 1.0 / (phi / K_F + (alpha - phi) / K_S)
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (MU_F * S_e)                        # consolidation coefficient
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)            # constrained compressibility

    # Fourier wave numbers
    Ms = np.array([(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)])

    # Spatial and temporal grids
    z = np.linspace(0.0, H, n_z)

    t_char = H ** 2 / cv if cv > 1e-30 else 1.0
    t_end = max(5.0 * t_char, 1.0)
    times = np.geomspace(t_end / n_timesteps, t_end, n_timesteps)

    # Non-dimensional times
    T = cv * times / (H ** 2) if H > 0 else np.zeros_like(times)

    # Output arrays
    uz = np.zeros((n_timesteps, n_z))
    p = np.zeros((n_timesteps, n_z))
    sigma = np.zeros((n_timesteps, n_z))

    for ti, T_val in enumerate(T):
        exp_coeff = np.exp(-Ms ** 2 * T_val)
        U_t = 1.0 - np.sum(2.0 / (Ms ** 2) * exp_coeff)

        for zi, z_val in enumerate(z):
            zN = z_val / H

            # Pore pressure
            p_val = P0 * np.sum((2.0 / Ms) * np.sin(Ms * zN) * exp_coeff)
            p[ti, zi] = p_val

            # Displacement (1-D consolidation)
            uz[ti, zi] = mv * P0 * U_t * z_val

            # Effective stress
            sigma[ti, zi] = P0 - p_val

    return z, times, uz, p, sigma


# ---------------------------------------------------------------------------
# Scalar metrics (for classical ML targets)
# ---------------------------------------------------------------------------
def terzaghi_metrics(
    k: float, E: float, nu: float, alpha: float, phi: float,
    n_fourier: int = N_FOURIER,
) -> Tuple[float, float, float]:
    """Compute scalar targets: max_displacement, max_pressure, consolidation_time_90.

    Uses the same physics as the field solution but returns only summary
    scalars needed by the classical ML pipeline.
    """
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    M_biot = 1.0 / (phi / K_F + (alpha - phi) / K_S)
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (MU_F * S_e)
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)

    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]

    # Maximum settlement (fully consolidated)
    max_settlement = mv * P0 * H

    # Max residual pore pressure at a reference time
    t_ref = 10.0
    T_ref = cv * t_ref / (H ** 2) if H > 0 else 0.0
    max_pres = 0.0
    for zN in [i / 20.0 for i in range(21)]:
        p_val = sum(
            (2.0 / M) * math.sin(M * zN) * math.exp(-M ** 2 * T_ref)
            for M in Ms
        ) * P0
        if abs(p_val) > abs(max_pres):
            max_pres = abs(p_val)

    # 90% consolidation time via bisection
    t_low, t_high = 0.0, t_ref * 100
    t90 = t_high
    for _ in range(80):
        t_mid = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid / (H ** 2) if H > 0 else 0.0
        U_mid = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid) for M in Ms)
        if U_mid < 0.9:
            t_low = t_mid
        else:
            t_high = t_mid
            t90 = t_mid
    if cv < 1e-30:
        t90 = float("inf")

    return float(max_settlement), float(max_pres), float(t90)


# ---------------------------------------------------------------------------
# Train / validation / test split indices
# ---------------------------------------------------------------------------
def create_split_indices(
    n_samples: int,
    train_frac: float = 0.70,
    val_frac: float = 0.15,
    seed: int = 42,
) -> Dict[str, List[int]]:
    """Create reproducible 70/15/15 split indices."""
    rng = np.random.default_rng(seed)
    indices = rng.permutation(n_samples)
    n_train = int(n_samples * train_frac)
    n_val = int(n_samples * val_frac)

    return {
        "train": indices[:n_train].tolist(),
        "validation": indices[n_train:n_train + n_val].tolist(),
        "test": indices[n_train + n_val:].tolist(),
    }


# ---------------------------------------------------------------------------
# Load params.yaml if available
# ---------------------------------------------------------------------------
def load_params(params_file: str | None) -> Dict[str, Any]:
    """Load parameters from params.yaml, falling back to defaults."""
    defaults = {
        "n_samples": 500,
        "seed": 42,
        "bounds": [
            (1e-15, 1e-12, True),    # k
            (1e9, 50e9, True),       # E
            (0.1, 0.4, False),       # nu
            (0.5, 1.0, False),       # alpha
            (0.05, 0.4, False),      # phi
        ],
        "n_z": N_Z,
        "n_timesteps": N_TIMESTEPS,
        "n_fourier": N_FOURIER,
    }

    if params_file is None:
        candidate = PROJECT_ROOT / "params.yaml"
        if candidate.exists():
            params_file = str(candidate)

    if params_file and os.path.exists(params_file):
        try:
            import yaml
        except ImportError:
            print("[lhs-datagen] PyYAML not installed, using defaults")
            return defaults

        with open(params_file) as f:
            cfg = yaml.safe_load(f)

        td = cfg.get("training_data", {})
        defaults["n_samples"] = td.get("n_samples", defaults["n_samples"])
        defaults["seed"] = td.get("random_seed", defaults["seed"])

        fem = td.get("fem", {})
        defaults["n_timesteps"] = fem.get("num_time_steps", defaults["n_timesteps"])
        defaults["n_fourier"] = fem.get("n_fourier_terms", defaults["n_fourier"])

        # Build bounds from params.yaml ranges
        pr = td.get("parameter_ranges", {})
        log_params = set(td.get("log_scale_params", []))
        if pr:
            bounds = []
            # Order: k, E, nu, alpha, phi  (matching PARAM_NAMES)
            param_keys = [
                ("permeability", True),
                ("young_modulus", True),
                ("poisson_ratio", False),
                ("biot_coefficient", False),
                ("porosity", False),
            ]
            for key, default_log in param_keys:
                if key in pr:
                    lo, hi = pr[key]
                    is_log = key in log_params or default_log
                    bounds.append((lo, hi, is_log))
            if len(bounds) == 5:
                defaults["bounds"] = bounds

    return defaults


# ---------------------------------------------------------------------------
# Main generation pipeline
# ---------------------------------------------------------------------------
def generate_dataset(
    n_samples: int = 500,
    output_dir: str | None = None,
    seed: int = 42,
    bounds: list | None = None,
    n_z: int = N_Z,
    n_timesteps: int = N_TIMESTEPS,
    n_fourier: int = N_FOURIER,
) -> str:
    """Generate the full LHS training dataset.

    Produces:
      - data/training/training_data.h5   (full spatiotemporal fields)
      - data/training/features.npy       (N, 5) parameter samples
      - data/training/targets_*.npy      scalar targets
      - data/training/metadata.json      split indices + metadata

    Returns
    -------
    str : Absolute path to HDF5 file.
    """
    out_dir = Path(output_dir) if output_dir else DEFAULT_OUTPUT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)

    h5_path = out_dir / "training_data.h5"
    features_path = out_dir / "features.npy"
    targets_disp_path = out_dir / "targets_displacement.npy"
    targets_pres_path = out_dir / "targets_pressure.npy"
    targets_cons_path = out_dir / "targets_consolidation.npy"
    metadata_path = out_dir / "metadata.json"

    if bounds is None:
        bounds = [
            (1e-15, 1e-12, True),    # k
            (1e9, 50e9, True),       # E
            (0.1, 0.4, False),       # nu
            (0.5, 1.0, False),       # alpha
            (0.05, 0.4, False),      # phi
        ]

    print("=" * 70)
    print("  LHS Dataset Generator -- Terzaghi Analytical Solver")
    print("=" * 70)
    print(f"  Samples     : {n_samples}")
    print(f"  Spatial pts : {n_z}")
    print(f"  Time steps  : {n_timesteps}")
    print(f"  Fourier terms: {n_fourier}")
    print(f"  Seed        : {seed}")
    print(f"  Output dir  : {out_dir}")
    print("=" * 70)

    # ----- 1. Generate LHS parameter samples -----
    print("\n[1/4] Generating LHS parameter samples ...")
    params = latin_hypercube_sampling(n_samples, bounds, seed=seed)
    print(f"       Parameter matrix shape: {params.shape}")
    for j, name in enumerate(PARAM_NAMES):
        print(f"       {name:>20s}  min={params[:, j].min():.4e}  "
              f"max={params[:, j].max():.4e}")

    # ----- 2. Run Terzaghi solver for all samples -----
    print(f"\n[2/4] Running Terzaghi solver for {n_samples} samples ...")

    # Probe first sample to get array shapes
    z_coords, t_coords, _, _, _ = terzaghi_field_solution(
        k=params[0, 0], E=params[0, 1], nu=params[0, 2],
        alpha=params[0, 3], phi=params[0, 4],
        n_z=n_z, n_timesteps=n_timesteps, n_fourier=n_fourier,
    )
    actual_nz = len(z_coords)
    actual_nt = len(t_coords)

    # Allocate field arrays
    pressure_fields = np.zeros((n_samples, actual_nt, actual_nz), dtype=np.float32)
    displacement_fields = np.zeros((n_samples, actual_nt, actual_nz), dtype=np.float32)
    stress_fields = np.zeros((n_samples, actual_nt, actual_nz), dtype=np.float32)

    # Allocate scalar target arrays
    targets_disp = np.zeros(n_samples, dtype=np.float64)
    targets_pres = np.zeros(n_samples, dtype=np.float64)
    targets_cons = np.zeros(n_samples, dtype=np.float64)

    failed = 0
    t0 = time.time()

    for i in range(n_samples):
        k_i, E_i, nu_i, alpha_i, phi_i = params[i]
        try:
            _, _, uz_i, p_i, sigma_i = terzaghi_field_solution(
                k=k_i, E=E_i, nu=nu_i, alpha=alpha_i, phi=phi_i,
                n_z=n_z, n_timesteps=n_timesteps, n_fourier=n_fourier,
            )
            pressure_fields[i] = p_i.astype(np.float32)
            displacement_fields[i] = uz_i.astype(np.float32)
            stress_fields[i] = sigma_i.astype(np.float32)

            # Scalar metrics
            d, p, t90 = terzaghi_metrics(k_i, E_i, nu_i, alpha_i, phi_i,
                                         n_fourier=n_fourier)
            targets_disp[i] = d
            targets_pres[i] = p
            targets_cons[i] = t90

        except Exception as exc:
            print(f"  WARNING: sample {i} failed ({exc}), filling with NaN")
            pressure_fields[i] = np.nan
            displacement_fields[i] = np.nan
            stress_fields[i] = np.nan
            targets_disp[i] = np.nan
            targets_pres[i] = np.nan
            targets_cons[i] = np.nan
            failed += 1

        if (i + 1) % 50 == 0 or i == 0 or i == n_samples - 1:
            elapsed = time.time() - t0
            rate = (i + 1) / elapsed if elapsed > 0 else 0
            eta = (n_samples - i - 1) / rate if rate > 0 else 0
            print(f"       [{i+1:>5}/{n_samples}]  {elapsed:.1f}s elapsed  "
                  f"ETA {eta:.1f}s  ({rate:.1f} samples/s)")

    total_solve_time = time.time() - t0
    print(f"       Solver complete: {total_solve_time:.1f}s  "
          f"({failed} failures)")

    # ----- 3. Create train/val/test splits -----
    print("\n[3/4] Creating 70/15/15 train/val/test split ...")
    splits = create_split_indices(n_samples, seed=seed)
    print(f"       Train: {len(splits['train'])}  "
          f"Val: {len(splits['validation'])}  "
          f"Test: {len(splits['test'])}")

    # ----- 4. Save outputs -----
    print("\n[4/4] Saving outputs ...")

    # 4a. HDF5 with full spatiotemporal fields
    print(f"       Writing HDF5: {h5_path}")
    with h5py.File(str(h5_path), "w") as hf:
        hf.create_dataset("parameters", data=params.astype(np.float32),
                          compression="gzip", compression_opts=4)
        hf.create_dataset("pressure_fields", data=pressure_fields,
                          compression="gzip", compression_opts=4)
        hf.create_dataset("displacement_fields", data=displacement_fields,
                          compression="gzip", compression_opts=4)
        hf.create_dataset("stress_fields", data=stress_fields,
                          compression="gzip", compression_opts=4)
        hf.create_dataset("z_coords", data=z_coords.astype(np.float32))
        hf.create_dataset("t_coords", data=t_coords.astype(np.float32))

        # Metadata attributes
        hf.attrs["n_samples"] = n_samples
        hf.attrs["n_timesteps"] = actual_nt
        hf.attrs["n_z"] = actual_nz
        hf.attrs["n_fourier"] = n_fourier
        hf.attrs["seed"] = seed
        hf.attrs["column_height"] = H
        hf.attrs["applied_load"] = P0
        hf.attrs["fluid_viscosity"] = MU_F
        hf.attrs["sampling_method"] = "latin_hypercube"
        hf.attrs["param_names"] = PARAM_NAMES
        hf.attrs["param_bounds"] = json.dumps(
            {name: [float(b[0]), float(b[1])]
             for name, b in zip(PARAM_NAMES, bounds)}
        )
        hf.attrs["description"] = (
            "Terzaghi 1-D consolidation solutions for surrogate model training. "
            "Parameters sampled via Latin Hypercube Sampling."
        )

    h5_size_mb = os.path.getsize(str(h5_path)) / 1e6
    print(f"       HDF5 size: {h5_size_mb:.1f} MB")

    # 4b. NumPy arrays for classical ML
    print(f"       Writing features.npy ({params.shape})")
    np.save(str(features_path), params.astype(np.float64))

    print(f"       Writing targets_displacement.npy ({targets_disp.shape})")
    np.save(str(targets_disp_path), targets_disp)

    print(f"       Writing targets_pressure.npy ({targets_pres.shape})")
    np.save(str(targets_pres_path), targets_pres)

    print(f"       Writing targets_consolidation.npy ({targets_cons.shape})")
    np.save(str(targets_cons_path), targets_cons)

    # 4c. Metadata JSON
    metadata = {
        "n_samples": n_samples,
        "n_z": actual_nz,
        "n_timesteps": actual_nt,
        "n_fourier": n_fourier,
        "seed": seed,
        "sampling_method": "latin_hypercube",
        "param_names": PARAM_NAMES,
        "param_bounds": {
            name: [float(b[0]), float(b[1])]
            for name, b in zip(PARAM_NAMES, bounds)
        },
        "log_scale_params": [
            name for name, b in zip(PARAM_NAMES, bounds) if b[2]
        ],
        "splits": splits,
        "split_ratios": {"train": 0.70, "validation": 0.15, "test": 0.15},
        "physics": {
            "applied_load_Pa": P0,
            "column_height_m": H,
            "fluid_viscosity_Pa_s": MU_F,
            "fluid_bulk_modulus_Pa": K_F,
            "solid_bulk_modulus_Pa": K_S,
        },
        "files": {
            "h5": "training_data.h5",
            "features": "features.npy",
            "targets_displacement": "targets_displacement.npy",
            "targets_pressure": "targets_pressure.npy",
            "targets_consolidation": "targets_consolidation.npy",
        },
        "generation_time_s": round(total_solve_time, 2),
        "failed_samples": failed,
    }

    print(f"       Writing metadata.json")
    with open(str(metadata_path), "w") as f:
        json.dump(metadata, f, indent=2)

    # Summary
    print("\n" + "=" * 70)
    print("  GENERATION COMPLETE")
    print(f"  Samples: {n_samples} ({failed} failed)")
    print(f"  Fields shape: ({n_samples}, {actual_nt}, {actual_nz})")
    print(f"  HDF5: {h5_path}  ({h5_size_mb:.1f} MB)")
    print(f"  Time: {total_solve_time:.1f}s")
    print("=" * 70)

    return str(h5_path)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate LHS training dataset using Terzaghi analytical solver",
    )
    parser.add_argument("--n-samples", type=int, default=None,
                        help="Number of LHS samples (default: from params.yaml or 500)")
    parser.add_argument("--output-dir", type=str, default=None,
                        help="Output directory (default: data/training/)")
    parser.add_argument("--seed", type=int, default=None,
                        help="Random seed (default: from params.yaml or 42)")
    parser.add_argument("--params-file", type=str, default=None,
                        help="Path to params.yaml (auto-detected if omitted)")
    args = parser.parse_args()

    # Load configuration from params.yaml (with CLI overrides)
    cfg = load_params(args.params_file)

    n_samples = args.n_samples if args.n_samples is not None else cfg["n_samples"]
    seed = args.seed if args.seed is not None else cfg["seed"]

    generate_dataset(
        n_samples=n_samples,
        output_dir=args.output_dir,
        seed=seed,
        bounds=cfg["bounds"],
        n_z=cfg["n_z"],
        n_timesteps=cfg["n_timesteps"],
        n_fourier=cfg["n_fourier"],
    )


if __name__ == "__main__":
    main()
