#!/usr/bin/env python3
"""FEM (FEniCSx) Dataset Generator for Poroelasticity Surrogate Models.

Mirror of generate_lhs_dataset.py that replaces the Terzaghi analytical
solver with the real BiotSolver (FEniCSx/DOLFINx, Taylor-Hood P2/P1,
backward Euler). For each Latin Hypercube sample it runs a full 3-D
consolidation simulation on a 1x1x1 column and probes the displacement
and pore-pressure fields along the vertical axis, producing an HDF5 file
with the SAME per-sample layout as the analytical dataset:

  - parameters          (N, 5)          [k, E, nu, alpha, phi]
  - pressure_fields     (N, n_t, n_z)
  - displacement_fields (N, n_t, n_z)
  - stress_fields       (N, n_t, n_z)
  - z_coords, t_coords

plus provenance datasets (sample_t_end, sample_wall_time_s) and a
metadata.json marked with source='fenicsx_fem'.

This script requires DOLFINx and therefore must run inside the FEniCSx
worker image (see the `fem-dataset` Makefile target):

    make fem-dataset
    # or
    docker compose run --rm --no-deps -v "$PWD/data:/app/data" worker \
        python solver/generate_fem_dataset.py --output-dir /app/data/training/fem

Usage:
    python generate_fem_dataset.py
    python generate_fem_dataset.py --n-samples 150 --seed 42
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import numpy as np

try:
    import dolfinx  # noqa: F401
    from mpi4py import MPI  # noqa: F401
except ImportError as exc:
    print(f"ERROR: DOLFINx/FEniCSx is not available ({exc}).")
    print("This script requires the FEniCSx worker Docker image. Run it with:")
    print("  make fem-dataset")
    print('or:')
    print('  docker compose run --rm --no-deps -v "$PWD/data:/app/data" worker \\')
    print("      python solver/generate_fem_dataset.py --output-dir /app/data/training/fem")
    sys.exit(1)

try:
    import h5py
except ImportError:
    print("ERROR: h5py is required.  Install with: pip install h5py")
    sys.exit(1)

from solver.biot_solver import BiotSolver
from solver.generate_lhs_dataset import (
    PARAM_NAMES,
    create_split_indices,
    latin_hypercube_sampling,
    load_params,
)
from solver.material import PoroelasticMaterial

# ---------------------------------------------------------------------------
# Constants (same physics setup as the analytical generator)
# ---------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "data" / "training" / "fem"

P0 = 1e6           # Applied load [Pa]
H = 1.0            # Column height [m]
MU_F = 1e-3        # Dynamic viscosity of water [Pa.s]

DEFAULT_N_SAMPLES = 150
DEFAULT_N_Z = 21          # Probe points along the column height
DEFAULT_N_TIMESTEPS = 50  # Time steps per simulation
DEFAULT_MESH_NZ = 8       # Mesh cells along z (1.2% L2 error vs Terzaghi)


# ---------------------------------------------------------------------------
# Single-sample FEM solve
# ---------------------------------------------------------------------------
def consolidation_coefficient(mat: PoroelasticMaterial) -> float:
    """1-D consolidation coefficient cv for the oedometric column.

    cv = (k / mu_f) / S_eff with S_eff = 1/M + alpha^2 / M_oed,
    where M_oed = lambda + 2*mu is the constrained modulus.
    """
    m_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    s_eff = 1.0 / mat.biot_modulus + mat.alpha ** 2 / m_oed
    return mat.hydraulic_conductivity / s_eff


def run_fem_sample(
    k: float,
    E: float,
    nu: float,
    alpha: float,
    phi: float,
    n_z: int = DEFAULT_N_Z,
    n_timesteps: int = DEFAULT_N_TIMESTEPS,
    mesh_nz: int = DEFAULT_MESH_NZ,
) -> dict:
    """Run one BiotSolver simulation and probe fields along the z axis.

    The total time per sample is adaptive: T = H^2 / cv (dimensionless
    time Tv up to 1.0, i.e. essentially full consolidation), integrated
    with n_timesteps uniform backward-Euler steps.

    Returns
    -------
    dict with keys: z (n_z,), times (n_timesteps,), uz (n_timesteps, n_z),
    p (n_timesteps, n_z), wall_time_s, t_end, dt, cv.
    """
    mat = PoroelasticMaterial(E=E, nu=nu, k=k, alpha=alpha, phi=phi, mu_f=MU_F)
    cv = consolidation_coefficient(mat)
    t_end = H ** 2 / cv if cv > 1e-30 else 1.0
    dt = t_end / n_timesteps

    params = {
        "material": mat,
        "geometry": {"lx": 1.0, "ly": 1.0, "lz": H},
        "mesh": {"element_type": "tet4", "n_elements": [1, 1, mesh_nz]},
        "time": {"T": t_end, "num_steps": n_timesteps, "dt": dt},
        "loading": {"P0": P0},
    }

    solver = BiotSolver(params)

    times: list[float] = []
    uz_fields: list[np.ndarray] = []
    p_fields: list[np.ndarray] = []

    def probe_callback(step, t, u_array, p_array, info):
        line = solver.extract_probe_line(x=0.5, y=0.5, n_points=n_z)
        times.append(t)
        uz_fields.append(np.asarray(line["uz"], dtype=np.float64))
        p_fields.append(np.asarray(line["p"], dtype=np.float64))

    wall0 = time.perf_counter()
    solver.run_pipeline(callback=probe_callback)
    wall_time = time.perf_counter() - wall0

    z = np.linspace(0.0, H, n_z)
    return {
        "z": z,
        "times": np.asarray(times, dtype=np.float64),
        "uz": np.vstack(uz_fields),
        "p": np.vstack(p_fields),
        "wall_time_s": wall_time,
        "t_end": t_end,
        "dt": dt,
        "cv": cv,
    }


def to_positive_pressure(p_fields: np.ndarray) -> np.ndarray:
    """Convert FEM pore pressure to the positive-compression convention.

    BiotSolver yields negative pore pressures under the compressive
    traction (see data/validation/validate_fem.py); the analytical
    dataset uses the positive convention, so the sign is flipped when
    the interior pressures are negative.
    """
    interior = p_fields[:, 1:-1]
    finite = np.isfinite(interior)
    if finite.any() and np.nanmean(interior[finite]) < 0.0:
        return -p_fields
    return p_fields


# ---------------------------------------------------------------------------
# Main generation pipeline
# ---------------------------------------------------------------------------
def generate_dataset(
    n_samples: int = DEFAULT_N_SAMPLES,
    output_dir: str | None = None,
    seed: int = 42,
    bounds: list | None = None,
    n_z: int = DEFAULT_N_Z,
    n_timesteps: int = DEFAULT_N_TIMESTEPS,
    mesh_nz: int = DEFAULT_MESH_NZ,
) -> str:
    """Generate the FEM (FEniCSx) LHS training dataset.

    Produces training_data.h5 and metadata.json (source='fenicsx_fem')
    in the same per-sample format as the analytical dataset.

    Returns
    -------
    str : Absolute path to the HDF5 file.
    """
    out_dir = Path(output_dir) if output_dir else DEFAULT_OUTPUT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)

    h5_path = out_dir / "training_data.h5"
    metadata_path = out_dir / "metadata.json"

    if bounds is None:
        bounds = [
            (1e-15, 1e-12, True),    # k
            (1e9, 5e10, True),       # E
            (0.1, 0.4, False),       # nu
            (0.5, 1.0, False),       # alpha
            (0.05, 0.4, False),      # phi
        ]

    print("=" * 70)
    print("  LHS Dataset Generator -- BiotSolver (FEniCSx FEM)")
    print("=" * 70)
    print(f"  Samples     : {n_samples}")
    print(f"  Probe pts   : {n_z}")
    print(f"  Time steps  : {n_timesteps}")
    print(f"  Mesh (z)    : {mesh_nz} cells (tet4, 1x1x{mesh_nz})")
    print(f"  Seed        : {seed}")
    print(f"  Output dir  : {out_dir}")
    print("=" * 70)

    # ----- 1. Generate LHS parameter samples -----
    print("\n[1/4] Generating LHS parameter samples ...")
    params = latin_hypercube_sampling(n_samples, bounds, seed=seed)
    for j, name in enumerate(PARAM_NAMES):
        print(f"       {name:>20s}  min={params[:, j].min():.4e}  "
              f"max={params[:, j].max():.4e}")

    # ----- 2. Run BiotSolver for all samples -----
    print(f"\n[2/4] Running BiotSolver (FEniCSx) for {n_samples} samples ...")

    pressure_fields = np.zeros((n_samples, n_timesteps, n_z), dtype=np.float32)
    displacement_fields = np.zeros((n_samples, n_timesteps, n_z), dtype=np.float32)
    stress_fields = np.zeros((n_samples, n_timesteps, n_z), dtype=np.float32)
    sample_t_end = np.zeros(n_samples, dtype=np.float64)
    sample_wall_time = np.zeros(n_samples, dtype=np.float64)

    z_coords = np.linspace(0.0, H, n_z)
    t_coords: np.ndarray | None = None

    failed = 0
    t0 = time.time()

    for i in range(n_samples):
        k_i, E_i, nu_i, alpha_i, phi_i = params[i]
        try:
            sample = run_fem_sample(
                k=k_i, E=E_i, nu=nu_i, alpha=alpha_i, phi=phi_i,
                n_z=n_z, n_timesteps=n_timesteps, mesh_nz=mesh_nz,
            )
            p_pos = to_positive_pressure(sample["p"])
            pressure_fields[i] = p_pos.astype(np.float32)
            displacement_fields[i] = sample["uz"].astype(np.float32)
            stress_fields[i] = (P0 - p_pos).astype(np.float32)
            sample_t_end[i] = sample["t_end"]
            sample_wall_time[i] = sample["wall_time_s"]
            if t_coords is None:
                t_coords = sample["times"]
        except Exception as exc:
            print(f"  WARNING: sample {i} failed ({exc}), filling with NaN")
            pressure_fields[i] = np.nan
            displacement_fields[i] = np.nan
            stress_fields[i] = np.nan
            sample_t_end[i] = np.nan
            sample_wall_time[i] = np.nan
            failed += 1

        if (i + 1) % 10 == 0 or i == 0 or i == n_samples - 1:
            elapsed = time.time() - t0
            rate = (i + 1) / elapsed if elapsed > 0 else 0
            eta = (n_samples - i - 1) / rate if rate > 0 else 0
            print(f"       [{i+1:>5}/{n_samples}]  {elapsed:.1f}s elapsed  "
                  f"ETA {eta:.1f}s  ({rate:.2f} samples/s)")

    total_solve_time = time.time() - t0
    if t_coords is None:
        t_coords = np.zeros(n_timesteps, dtype=np.float64)
    print(f"       Solver complete: {total_solve_time:.1f}s  ({failed} failures)")

    # ----- 3. Create train/val/test splits -----
    print("\n[3/4] Creating 70/15/15 train/val/test split ...")
    splits = create_split_indices(n_samples, seed=seed)
    print(f"       Train: {len(splits['train'])}  "
          f"Val: {len(splits['validation'])}  "
          f"Test: {len(splits['test'])}")

    # ----- 4. Save outputs -----
    print("\n[4/4] Saving outputs ...")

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
        # Provenance: per-sample adaptive final time and measured wall time
        hf.create_dataset("sample_t_end", data=sample_t_end)
        hf.create_dataset("sample_wall_time_s", data=sample_wall_time)

        hf.attrs["source"] = "fenicsx_fem"
        hf.attrs["n_samples"] = n_samples
        hf.attrs["n_timesteps"] = n_timesteps
        hf.attrs["n_z"] = n_z
        hf.attrs["mesh_n_elements"] = [1, 1, mesh_nz]
        hf.attrs["mesh_element_type"] = "tet4"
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
            "BiotSolver (FEniCSx/DOLFINx) 3-D consolidation solutions probed "
            "along the column axis, for surrogate model training. Parameters "
            "sampled via Latin Hypercube Sampling."
        )

    h5_size_mb = os.path.getsize(str(h5_path)) / 1e6
    print(f"       HDF5 size: {h5_size_mb:.1f} MB")

    valid_wall = sample_wall_time[np.isfinite(sample_wall_time)]
    metadata = {
        "source": "fenicsx_fem",
        "solver": (
            "BiotSolver — FEniCSx/DOLFINx, Taylor-Hood P2/P1 mixed elements, "
            "monolithic backward Euler"
        ),
        "n_samples": n_samples,
        "n_z": n_z,
        "n_timesteps": n_timesteps,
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
        "mesh": {
            "element_type": "tet4",
            "n_elements": [1, 1, mesh_nz],
            "geometry": {"lx": 1.0, "ly": 1.0, "lz": H},
        },
        "time_integration": {
            "scheme": "backward_euler",
            "num_steps": n_timesteps,
            "dt": "t_end / num_steps with adaptive t_end = H^2 / cv per sample",
            "sample_t_end_s": [
                None if not np.isfinite(v) else round(float(v), 6)
                for v in sample_t_end
            ],
        },
        "sign_conventions": {
            "pressure": (
                "FEM pore pressures negated to the positive-compression "
                "convention used by the analytical dataset"
            ),
            "displacement": "raw FEM uz (settlement is negative)",
        },
        "physics": {
            "applied_load_Pa": P0,
            "column_height_m": H,
            "fluid_viscosity_Pa_s": MU_F,
        },
        "files": {"h5": "training_data.h5"},
        "wall_time_per_sample_s": [
            None if not np.isfinite(v) else round(float(v), 4)
            for v in sample_wall_time
        ],
        "wall_time_mean_s": (
            round(float(valid_wall.mean()), 4) if valid_wall.size else None
        ),
        "generation_time_s": round(total_solve_time, 2),
        "failed_samples": failed,
    }

    print("       Writing metadata.json")
    with open(str(metadata_path), "w") as f:
        json.dump(metadata, f, indent=2)

    print("\n" + "=" * 70)
    print("  GENERATION COMPLETE (FEniCSx FEM)")
    print(f"  Samples: {n_samples} ({failed} failed)")
    print(f"  Fields shape: ({n_samples}, {n_timesteps}, {n_z})")
    print(f"  HDF5: {h5_path}  ({h5_size_mb:.1f} MB)")
    print(f"  Time: {total_solve_time:.1f}s")
    print("=" * 70)

    return str(h5_path)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate LHS training dataset using the FEniCSx BiotSolver",
    )
    parser.add_argument("--n-samples", "--n", type=int, default=DEFAULT_N_SAMPLES,
                        help=f"Number of LHS samples (default: {DEFAULT_N_SAMPLES})")
    parser.add_argument("--output-dir", type=str, default=None,
                        help="Output directory (default: data/training/fem/)")
    parser.add_argument("--seed", type=int, default=None,
                        help="Random seed (default: from params.yaml or 42)")
    parser.add_argument("--params-file", type=str, default=None,
                        help="Path to params.yaml (auto-detected if omitted)")
    parser.add_argument("--n-timesteps", type=int, default=DEFAULT_N_TIMESTEPS,
                        help="Time steps per simulation")
    parser.add_argument("--mesh-nz", type=int, default=DEFAULT_MESH_NZ,
                        help="Mesh cells along the column height")
    args = parser.parse_args()

    # Parameter bounds / seed come from params.yaml (same source as the
    # analytical generator), with CLI overrides.
    cfg = load_params(args.params_file)
    seed = args.seed if args.seed is not None else cfg["seed"]

    generate_dataset(
        n_samples=args.n_samples,
        output_dir=args.output_dir,
        seed=seed,
        bounds=cfg["bounds"],
        n_timesteps=args.n_timesteps,
        mesh_nz=args.mesh_nz,
    )


if __name__ == "__main__":
    main()
