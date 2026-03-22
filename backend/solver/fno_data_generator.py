#!/usr/bin/env python3
"""
FNO Training Data Generator for 3D Biot Poroelasticity.

Generates training datasets by running the Terzaghi analytical consolidation
solver across a Latin Hypercube–sampled parameter space.  Outputs are stored
in HDF5 format suitable for Fourier Neural Operator training.

Parameter ranges:
    k     ∈ [1e-15, 1e-12]  m²   (permeability, log-uniform)
    E     ∈ [1e9,   50e9]   Pa   (Young's modulus, log-uniform)
    nu    ∈ [0.1,   0.4]          (Poisson's ratio)
    alpha ∈ [0.5,   1.0]          (Biot coefficient)
    phi   ∈ [0.05,  0.4]          (porosity)

Usage:
    python fno_data_generator.py --n-samples 500 --output data/training_data.h5
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from typing import Tuple

import numpy as np

# ---------------------------------------------------------------------------
# Attempt h5py import
# ---------------------------------------------------------------------------
try:
    import h5py
except ImportError:
    print("ERROR: h5py is required.  pip install h5py")
    sys.exit(1)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_DIR = os.path.join(SCRIPT_DIR, "results")
PROGRESS_FILE = os.path.join(RESULTS_DIR, "fno_datagen_progress.json")

os.makedirs(RESULTS_DIR, exist_ok=True)

PARAM_NAMES = ["permeability", "young_modulus", "poisson_ratio",
               "biot_coefficient", "porosity"]

# Physical constants
P0 = 1e6          # Applied load [Pa]
H = 1.0           # Column height [m]
MU_F = 1e-3       # Dynamic viscosity of water [Pa·s]
K_F = 2.2e9        # Bulk modulus of fluid [Pa]
K_S = 36.0e9       # Bulk modulus of solid grains [Pa]
N_FOURIER = 40     # Fourier series terms for Terzaghi solution

# Mesh / discretisation for field outputs
N_Z = 21           # Spatial nodes along column height
N_TIMESTEPS = 50   # Temporal snapshots

# Output field indices
FIELD_NAMES = ["displacement_z", "pressure", "effective_stress"]
N_FIELDS = len(FIELD_NAMES)


# ---------------------------------------------------------------------------
# Latin Hypercube Sampling
# ---------------------------------------------------------------------------
def latin_hypercube_sampling(
    n_samples: int,
    bounds: list[tuple[float, float, bool]],
    seed: int = 42,
) -> np.ndarray:
    """Generate LHS samples.

    Args:
        n_samples: Number of samples to generate.
        bounds: List of (lower, upper, log_scale) per dimension.
        seed: Random seed for reproducibility.

    Returns:
        Array of shape (n_samples, n_dims) with physical-scale values.
    """
    rng = np.random.default_rng(seed)
    n_dims = len(bounds)
    samples = np.zeros((n_samples, n_dims))

    for j, (lo, hi, log_scale) in enumerate(bounds):
        if log_scale:
            lo_t, hi_t = np.log10(lo), np.log10(hi)
        else:
            lo_t, hi_t = lo, hi

        # Stratified sampling: divide [0,1] into n_samples equal bins
        perm = rng.permutation(n_samples)
        for i in range(n_samples):
            u = (perm[i] + rng.random()) / n_samples
            val = lo_t + u * (hi_t - lo_t)
            if log_scale:
                val = 10.0 ** val
            samples[i, j] = val

    return samples


# ---------------------------------------------------------------------------
# Terzaghi 1-D consolidation — full field solution
# ---------------------------------------------------------------------------
def terzaghi_field_solution(
    k: float, E: float, nu: float, alpha: float, phi: float,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Compute displacement, pressure and effective stress fields.

    Returns:
        z:     Spatial coordinate array  (N_Z,)
        times: Time array               (N_TIMESTEPS,)
        uz:    Displacement field        (N_TIMESTEPS, N_Z)
        p:     Pore-pressure field       (N_TIMESTEPS, N_Z)
        sigma: Effective stress field    (N_TIMESTEPS, N_Z)
    """
    # Derived elastic constants
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))
    M_biot = 1.0 / (phi / K_F + (alpha - phi) / K_S)
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (MU_F * S_e)                       # consolidation coefficient
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)           # constrained compressibility

    # Fourier series wave numbers
    Ms = np.array([(2 * n + 1) * math.pi / 2.0 for n in range(N_FOURIER)])

    # Spatial and temporal discretisation
    z = np.linspace(0.0, H, N_Z)
    # Time vector — logarithmically spaced to capture early transient
    t_char = H ** 2 / cv if cv > 1e-30 else 1.0
    t_end = max(5.0 * t_char, 1.0)
    times = np.geomspace(t_end / N_TIMESTEPS, t_end, N_TIMESTEPS)

    # Pre-compute non-dimensional times
    T = cv * times / (H ** 2) if H > 0 else np.zeros_like(times)

    # Initialize output arrays
    uz = np.zeros((N_TIMESTEPS, N_Z))
    p = np.zeros((N_TIMESTEPS, N_Z))
    sigma = np.zeros((N_TIMESTEPS, N_Z))

    for ti, T_val in enumerate(T):
        # Exponential decay coefficients for each Fourier mode
        exp_coeff = np.exp(-Ms ** 2 * T_val)   # (N_FOURIER,)

        # Degree of consolidation at time t
        U_t = 1.0 - np.sum(2.0 / (Ms ** 2) * exp_coeff)

        for zi, z_val in enumerate(z):
            zN = z_val / H  # normalised coordinate [0..1]

            # Pore pressure: p(z,t) = P0 * Σ (2/M_n) sin(M_n z/H) exp(-M_n² T)
            p_val = P0 * np.sum((2.0 / Ms) * np.sin(Ms * zN) * exp_coeff)
            p[ti, zi] = p_val

            # Displacement (settlement from top): u_z(z,t) = mv * P0 * U(t) * z
            # Using linear distribution assumption for 1-D consolidation
            uz_val = mv * P0 * U_t * z_val
            uz[ti, zi] = uz_val

            # Effective stress: σ'(z,t) = P0 - p(z,t)
            sigma[ti, zi] = P0 - p_val

    return z, times, uz, p, sigma


# ---------------------------------------------------------------------------
# Progress helper
# ---------------------------------------------------------------------------
def write_progress(step: int, total: int, status: str = "running",
                   extra: dict | None = None) -> None:
    """Write progress to JSON file for monitoring."""
    progress = {
        "status": status,
        "step": step,
        "total_steps": total,
        "progress_pct": round(step / total * 100, 1) if total > 0 else 0,
    }
    if extra:
        progress.update(extra)
    try:
        with open(PROGRESS_FILE, "w") as f:
            json.dump(progress, f)
    except OSError:
        pass


# ---------------------------------------------------------------------------
# Main generation pipeline
# ---------------------------------------------------------------------------
def generate_dataset(
    n_samples: int = 500,
    output_path: str = "data/training_data.h5",
    seed: int = 42,
) -> str:
    """Generate the full FNO training dataset.

    Args:
        n_samples: Number of parameter-space samples.
        output_path: HDF5 output file path.
        seed: Random seed.

    Returns:
        Absolute path to the created HDF5 file.
    """
    print(f"[fno-datagen] Generating {n_samples} samples (seed={seed})")

    # Parameter bounds: (lower, upper, log_scale)
    bounds = [
        (1e-15, 1e-12, True),    # permeability k
        (1e9,   50e9,  True),    # Young's modulus E
        (0.1,   0.4,   False),   # Poisson's ratio nu
        (0.5,   1.0,   False),   # Biot coefficient alpha
        (0.05,  0.4,   False),   # porosity phi
    ]

    # Generate parameter samples via LHS
    params = latin_hypercube_sampling(n_samples, bounds, seed=seed)
    print(f"[fno-datagen] LHS parameter matrix shape: {params.shape}")

    # Run a single probe to determine array shapes
    z_probe, t_probe, _, _, _ = terzaghi_field_solution(
        k=params[0, 0], E=params[0, 1], nu=params[0, 2],
        alpha=params[0, 3], phi=params[0, 4],
    )
    n_t = len(t_probe)
    n_z = len(z_probe)

    # Allocate output arrays
    all_fields = np.zeros((n_samples, n_t, n_z, N_FIELDS), dtype=np.float32)

    t0 = time.time()
    for i in range(n_samples):
        k_i, E_i, nu_i, alpha_i, phi_i = params[i]
        try:
            _, _, uz_i, p_i, sigma_i = terzaghi_field_solution(
                k=k_i, E=E_i, nu=nu_i, alpha=alpha_i, phi=phi_i,
            )
            all_fields[i, :, :, 0] = uz_i.astype(np.float32)
            all_fields[i, :, :, 1] = p_i.astype(np.float32)
            all_fields[i, :, :, 2] = sigma_i.astype(np.float32)
        except Exception as exc:
            print(f"  WARNING: sample {i} failed ({exc}), filling with NaN")
            all_fields[i] = np.nan

        if (i + 1) % 50 == 0 or i == 0:
            elapsed = time.time() - t0
            rate = (i + 1) / elapsed
            eta = (n_samples - i - 1) / rate
            print(f"  [{i+1:>5}/{n_samples}]  {elapsed:.1f}s elapsed  "
                  f"ETA {eta:.1f}s  ({rate:.1f} samples/s)")
            write_progress(i + 1, n_samples, "running", {
                "elapsed_s": round(elapsed, 1),
                "eta_s": round(eta, 1),
            })

    # Ensure output directory exists
    out_dir = os.path.dirname(os.path.abspath(output_path))
    os.makedirs(out_dir, exist_ok=True)

    # Write HDF5 file
    abs_path = os.path.abspath(output_path)
    print(f"[fno-datagen] Writing HDF5 to {abs_path}")

    with h5py.File(abs_path, "w") as hf:
        # Parameter inputs: (N_samples, N_params)
        hf.create_dataset("inputs/parameters", data=params.astype(np.float32),
                          compression="gzip", compression_opts=4)
        hf.create_dataset("inputs/param_names",
                          data=np.array(PARAM_NAMES, dtype="S"))

        # Field outputs: (N_samples, N_timesteps, N_nodes, N_fields)
        hf.create_dataset("outputs/fields", data=all_fields,
                          compression="gzip", compression_opts=4)
        hf.create_dataset("outputs/field_names",
                          data=np.array(FIELD_NAMES, dtype="S"))

        # Mesh topology (shared across samples)
        hf.create_dataset("mesh/z_coordinates", data=z_probe.astype(np.float32))
        hf.create_dataset("mesh/time_steps", data=t_probe.astype(np.float32))

        # Metadata
        hf.attrs["n_samples"] = n_samples
        hf.attrs["n_timesteps"] = n_t
        hf.attrs["n_nodes"] = n_z
        hf.attrs["n_fields"] = N_FIELDS
        hf.attrs["seed"] = seed
        hf.attrs["column_height"] = H
        hf.attrs["applied_load"] = P0
        hf.attrs["description"] = (
            "Terzaghi 1-D consolidation solutions for FNO training.  "
            "Parameters sampled via Latin Hypercube."
        )

    total_time = time.time() - t0
    file_mb = os.path.getsize(abs_path) / 1e6
    print(f"[fno-datagen] Done — {n_samples} samples, {file_mb:.1f} MB, "
          f"{total_time:.1f}s total")
    write_progress(n_samples, n_samples, "completed", {
        "file": abs_path,
        "file_size_mb": round(file_mb, 2),
        "total_time_s": round(total_time, 1),
    })

    return abs_path


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate FNO training data from Terzaghi consolidation solver",
    )
    parser.add_argument("--n-samples", type=int, default=500,
                        help="Number of parameter-space samples (default: 500)")
    parser.add_argument("--output", type=str, default="data/training_data.h5",
                        help="Output HDF5 file path")
    parser.add_argument("--seed", type=int, default=42,
                        help="Random seed for reproducibility")
    args = parser.parse_args()

    generate_dataset(
        n_samples=args.n_samples,
        output_path=args.output,
        seed=args.seed,
    )


if __name__ == "__main__":
    main()
