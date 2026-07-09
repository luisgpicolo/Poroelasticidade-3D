#!/usr/bin/env python3
"""FEM (FEniCSx) Dataset Generator for Poroelasticity Surrogate Models.

Runs the real BiotSolver (FEniCSx/DOLFINx, Taylor-Hood P2/P1, backward Euler)
over a Latin Hypercube sample of the five material parameters
(k, E, nu, alpha, phi) and probes pore pressure, vertical displacement and
the real von Mises effective stress along the central vertical line of a
1x1x1 m consolidation column.

Output layout (HDF5, same convention as the analytical generate_lhs_dataset.py)
-------------------------------------------------------------------------------
  parameters           (N, 5)            [k, E, nu, alpha, phi], float64
  pressure_fields      (N, n_t, n_z)     pore pressure, positive-compression [Pa]
  displacement_fields  (N, n_t, n_z)     raw FEM uz (settlement is negative) [m]
  stress_fields        (N, n_t, n_z)     effective vertical stress proxy P0 - p [Pa]
  von_mises_fields     (N, n_t, n_z)     REAL von Mises effective stress (DG0) [Pa]
  z_coords             (n_z,)            probe z coordinates [m]
  t_normalized         (n_t,)            time fractions t/t_end in (0, 1]
  sample_times         (N, n_t)          physical times per sample [s]
  sample_t_end         (N,)              adaptive final time per sample [s]
  sample_cv            (N,)              1-D consolidation coefficient [m^2/s]
  t_coords             (n_t,)            times of sample 0 (legacy compatibility)
  targets_settlement   (N,)              max |uz| over line/time [m]
  targets_max_pressure (N,)              max pore pressure over line/time [Pa]
  targets_t90          (N,)              time to 90% consolidation [s]
  sample_wall_time_s   (N,)              solver wall time per sample [s]
  completed            (N,)              bool checkpoint flags (resume support)
  failed               (N,)              bool per-sample failure flags

Time convention (dimensionless, documented per requirement)
-----------------------------------------------------------
Each sample integrates T = TV_FINAL * H^2 / cv with `num_steps` uniform
backward-Euler steps, where cv = (k/mu_f) / (1/M + alpha^2/M_oed) is the 1-D
consolidation coefficient (see data/validation/validate_fem.py).  With
TV_FINAL = 2.0 the final degree of consolidation is U ~ 99.4% for every
sample, so the full consolidation curve (including t90, Tv90 ~ 0.848) is
always captured.  The analytical generator uses geometric time spacing up to
5 * H^2/cv; the FEM dataset uses uniform spacing because BiotSolver assembles
a constant-dt bilinear form.  Per-sample physical times are stored in
`sample_times` / `sample_t_end`.

Checkpoint / resume strategy (single-writer incremental HDF5)
-------------------------------------------------------------
All datasets are pre-allocated at file creation with NaN fill values, so the
HDF5 structure never changes after creation (only raw data is written at
fixed offsets) -- this makes incremental writes crash-safe.  Only the MAIN
process writes to the file: worker processes solve independent samples and
return small (n_t, n_z) float32 arrays through a multiprocessing pool; the
main process ingests each result, writes the sample slice, sets
completed[i] = True LAST and flushes.  On restart the pending samples are
recomputed from the `completed` dataset.  A progress JSON
(<output-dir>/progress.json) is atomically rewritten after every sample for
external monitoring (completed count, mean wall time, ETA).

This shared-nothing design was chosen over per-sample .npz shards because
the pre-allocated single file is already safe for a single writer, needs no
final consolidation pass, and keeps resume logic trivial (one boolean array).

Parallelism
-----------
--workers K (default 2) spawns K independent processes ("spawn" context so
each worker initializes MPI/PETSc from scratch; each solve is serial MUMPS).
With ~1 min/sample at ~19k DOFs and 2 workers, 500 samples take ~4.5 h.
--workers 1 runs fully in-process (no multiprocessing), which is also the
easiest mode to debug.

Determinism
-----------
The full LHS matrix (N x 5) is generated in one shot with
solver.generate_lhs_dataset.latin_hypercube_sampling(seed=42): the same seed
and N always reproduce the same 500 samples.  On resume the stored
`parameters` dataset is validated against the regenerated matrix and the run
aborts on mismatch.  The 70/15/15 split (create_split_indices, seed 42) is
stored in HDF5 attributes and metadata.json.

Running (requires DOLFINx -> FEniCSx docker image)
--------------------------------------------------
    make fem-dataset            # worker image, Makefile passes --output-dir

    # smoke test (2 samples, mesh [2,2,8], end-to-end validation):
    docker run --rm -v <repo>:/repo -w /repo/backend dolfinx/dolfinx:v0.9.0 \
        python solver/generate_fem_dataset.py --smoke --workers 2

    # full production run (N=500, mesh [4,4,32], 50 steps, resume-enabled):
    docker run --rm -v <repo>:/repo -w /repo/backend dolfinx/dolfinx:v0.9.0 \
        python solver/generate_fem_dataset.py --workers 2

Local pipeline validation without DOLFINx (checkpoint/resume/parallel logic
only) is possible with POROELASTIC_FAKE_FEM=1, which swaps the solver for an
analytical Terzaghi stand-in and marks the output source as
'fake_terzaghi_debug' so it can never be mistaken for real FEM data.
"""

from __future__ import annotations

import argparse
import json
import math
import multiprocessing as mp
import os
import platform
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

# ---------------------------------------------------------------------------
# sys.path bootstrap: allow `python solver/generate_fem_dataset.py` from the
# backend/ directory (plain dolfinx image has no PYTHONPATH=/app like the
# worker image does).  Must run before any `solver.*` import.
# ---------------------------------------------------------------------------
_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

try:
    import h5py
except ImportError:
    print("ERROR: h5py is required.  Install with: pip install h5py")
    sys.exit(1)

from solver.generate_lhs_dataset import (  # noqa: E402
    PARAM_NAMES,
    create_split_indices,
    latin_hypercube_sampling,
    load_params,
)
from solver.material import PoroelasticMaterial  # noqa: E402

# ---------------------------------------------------------------------------
# Constants (same physics setup as the analytical generator)
# ---------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "data" / "training" / "fem"

P0 = 1e6           # Applied load [Pa]
H = 1.0            # Column height [m]
LX = 1.0           # Domain width x [m]
LY = 1.0           # Domain width y [m]
MU_F = 1e-3        # Dynamic viscosity of water [Pa.s]

DEFAULT_N_SAMPLES = 500
DEFAULT_N_Z = 33                 # Probe points along the column height
DEFAULT_NUM_STEPS = 50           # Backward-Euler steps per simulation
DEFAULT_MESH = [4, 4, 32]        # tet4 box mesh [nx, ny, nz]
DEFAULT_WORKERS = 2
DEFAULT_TV_FINAL = 2.0           # Dimensionless final time Tv = cv*T/H^2

SMOKE_N_SAMPLES = 2
SMOKE_MESH = [2, 2, 8]

FAKE_SOLVER_ENV = "POROELASTIC_FAKE_FEM"

_H5_NAME = "training_data.h5"
_PROGRESS_NAME = "progress.json"
_METADATA_NAME = "metadata.json"


def _fake_mode() -> bool:
    """True when the analytical debug stand-in replaces the FEM solver."""
    return os.environ.get(FAKE_SOLVER_ENV, "") == "1"


def _require_dolfinx() -> None:
    """Abort with install/run instructions when DOLFINx is unavailable."""
    try:
        import dolfinx  # noqa: F401
        from mpi4py import MPI  # noqa: F401
    except ImportError as exc:
        print(f"ERROR: DOLFINx/FEniCSx is not available ({exc}).")
        print("This script requires the FEniCSx worker Docker image. Run it with:")
        print("  make fem-dataset")
        print("or:")
        print("  docker run --rm -v <repo>:/repo -w /repo/backend dolfinx/dolfinx:v0.9.0 \\")
        print("      python solver/generate_fem_dataset.py --workers 2")
        sys.exit(1)


def _get_versions() -> dict[str, str]:
    versions = {
        "python": platform.python_version(),
        "numpy": np.__version__,
        "h5py": h5py.__version__,
    }
    if _fake_mode():
        versions["dolfinx"] = f"fake-solver ({FAKE_SOLVER_ENV}=1)"
        return versions
    try:
        import dolfinx

        versions["dolfinx"] = dolfinx.__version__
    except ImportError:
        versions["dolfinx"] = "unavailable"
    return versions


# ---------------------------------------------------------------------------
# Physics helpers (pure numpy -- locally testable)
# ---------------------------------------------------------------------------
def consolidation_coefficient(mat: PoroelasticMaterial) -> float:
    """1-D consolidation coefficient cv for the oedometric column.

    cv = (k / mu_f) / S_eff with S_eff = 1/M + alpha^2 / M_oed,
    where M_oed = lambda + 2*mu is the constrained modulus.
    Same convention as data/validation/validate_fem.py::compute_cv.
    """
    m_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    s_eff = 1.0 / mat.biot_modulus + mat.alpha ** 2 / m_oed
    return mat.hydraulic_conductivity / s_eff


def sample_time_grid(
    cv: float, num_steps: int, tv_final: float
) -> tuple[float, np.ndarray]:
    """Adaptive time grid: T = tv_final * H^2 / cv, uniform backward-Euler steps.

    Returns (t_end, times) with times = t_end * [1..num_steps]/num_steps
    (backward Euler starts at t = dt).
    """
    t_end = tv_final * H ** 2 / cv if cv > 1e-30 else 1.0
    times = t_end * np.arange(1, num_steps + 1, dtype=np.float64) / num_steps
    return t_end, times


def to_positive_pressure(p_fields: np.ndarray) -> np.ndarray:
    """Convert FEM pore pressure to the positive-compression convention.

    BiotSolver yields negative pore pressures under the compressive traction
    (see data/validation/validate_fem.py); the analytical dataset uses the
    positive convention, so the sign is flipped when the interior pressures
    are negative.
    """
    interior = p_fields[:, 1:-1]
    finite = np.isfinite(interior)
    if finite.any() and np.nanmean(interior[finite]) < 0.0:
        return -p_fields
    return p_fields


def compute_t90(times: np.ndarray, uz_fields: np.ndarray) -> float:
    """Time to 90% consolidation from the FEM settlement curve.

    Uses the settlement at the loaded/drained face (z = 0, first probe
    point): U(t) = |uz(0, t)| / |uz(0, t_end)|; t90 is the first crossing of
    U = 0.9, linearly interpolated between time steps.  Note: measured
    relative to the settlement at t_end (Tv = TV_FINAL = 2.0, where
    U ~ 99.4% of the true final value), which underestimates the exact t90
    by ~2.4% (Tv90 ~ 0.828 instead of 0.848).
    """
    s = np.abs(uz_fields[:, 0])
    if s.size == 0 or not np.all(np.isfinite(s)) or s[-1] <= 0.0:
        return float("nan")
    target = 0.9 * s[-1]
    idx = int(np.argmax(s >= target))
    if s[idx] < target:
        return float("nan")
    if idx == 0:
        return float(times[0])
    t0, t1 = float(times[idx - 1]), float(times[idx])
    s0, s1 = float(s[idx - 1]), float(s[idx])
    if s1 <= s0:
        return t1
    return t0 + (target - s0) * (t1 - t0) / (s1 - s0)


# ---------------------------------------------------------------------------
# Single-sample FEM solve
# ---------------------------------------------------------------------------
def run_fem_sample(
    k: float,
    E: float,
    nu: float,
    alpha: float,
    phi: float,
    n_z: int = DEFAULT_N_Z,
    num_steps: int = DEFAULT_NUM_STEPS,
    mesh: list[int] | None = None,
    tv_final: float = DEFAULT_TV_FINAL,
) -> dict:
    """Run one BiotSolver simulation and probe fields along the z axis.

    Probes pore pressure, uz and the real von Mises effective stress along
    the central vertical line (x = LX/2, y = LY/2) at every time step.

    Von Mises: sigma'_eff = lambda*tr(eps)*I + 2*mu*eps is projected cell-wise
    (DG0 interpolation, as in solver/results_exporter.py) and evaluated on the
    probe line by averaging the DG0 values of all cells colliding with each
    probe point.  Note the deviatoric part of the TOTAL stress equals that of
    the effective stress (the pore-pressure term -alpha*p*I is isotropic), so
    this IS the von Mises stress of the total stress tensor as well.

    Returns
    -------
    dict with keys: z (n_z,), times (num_steps,), uz, p, von_mises
    (each (num_steps, n_z), float64, FEM sign conventions), wall_time_s,
    t_end, dt, cv.
    """
    if mesh is None:
        mesh = list(DEFAULT_MESH)

    mat = PoroelasticMaterial(E=E, nu=nu, k=k, alpha=alpha, phi=phi, mu_f=MU_F)
    cv = consolidation_coefficient(mat)
    t_end, _ = sample_time_grid(cv, num_steps, tv_final)
    dt = t_end / num_steps

    if _fake_mode():
        return _run_fake_sample(mat, cv, t_end, n_z, num_steps)

    import ufl
    from dolfinx import fem
    from dolfinx.geometry import (
        bb_tree,
        compute_colliding_cells,
        compute_collisions_points,
    )

    from solver.biot_solver import BiotSolver

    params = {
        "material": mat,
        "geometry": {"lx": LX, "ly": LY, "lz": H},
        "mesh": {"element_type": "tet4", "n_elements": list(mesh)},
        "time": {"T": t_end, "num_steps": num_steps, "dt": dt},
        "loading": {"P0": P0},
    }
    solver = BiotSolver(params)

    times: list[float] = []
    uz_rows: list[np.ndarray] = []
    p_rows: list[np.ndarray] = []
    vm_rows: list[np.ndarray] = []

    # Von Mises probe context, built once after the mesh exists (first step).
    vm_ctx: dict[str, Any] = {}

    def _build_vm_probe() -> None:
        domain = solver.domain
        V_c, _ = solver.W.sub(0).collapse()
        u_fn = fem.Function(V_c)

        W_dg = fem.functionspace(domain, ("DG", 0))
        lam = mat.lame_lambda
        mu = mat.lame_mu
        eps = ufl.sym(ufl.grad(u_fn))
        sig = lam * ufl.tr(eps) * ufl.Identity(3) + 2.0 * mu * eps
        dev = sig - (1.0 / 3.0) * ufl.tr(sig) * ufl.Identity(3)
        vm_ufl = ufl.sqrt(3.0 / 2.0 * ufl.inner(dev, dev))
        vm_expr = fem.Expression(vm_ufl, W_dg.element.interpolation_points())
        vm_fn = fem.Function(W_dg)

        # Probe points on the central vertical line; DG0 is evaluated by
        # cell (one dof per cell), averaging over all colliding cells.
        z_vals = np.linspace(0.0, H, n_z)
        pts = np.zeros((n_z, 3), dtype=np.float64)
        pts[:, 0] = LX / 2.0
        pts[:, 1] = LY / 2.0
        pts[:, 2] = z_vals
        bb = bb_tree(domain, solver.tdim)
        candidates = compute_collisions_points(bb, pts)
        colliding = compute_colliding_cells(domain, candidates, pts)
        dofmap = W_dg.dofmap
        dofs_per_point = []
        for i in range(n_z):
            cells = colliding.links(i)
            dofs_per_point.append(
                np.array([dofmap.cell_dofs(c)[0] for c in cells], dtype=np.int64)
            )
        vm_ctx.update(
            u_fn=u_fn, vm_expr=vm_expr, vm_fn=vm_fn, dofs_per_point=dofs_per_point
        )

    def _von_mises_line(u_array: np.ndarray) -> np.ndarray:
        u_fn: Any = vm_ctx["u_fn"]
        u_fn.x.array[:] = u_array
        vm_fn: Any = vm_ctx["vm_fn"]
        vm_fn.interpolate(vm_ctx["vm_expr"])
        vm_cells = vm_fn.x.array
        out = np.full(n_z, np.nan)
        for i, dofs in enumerate(vm_ctx["dofs_per_point"]):
            if dofs.size > 0:
                out[i] = float(np.mean(vm_cells[dofs]))
        return out

    def probe_callback(step, t, u_array, p_array, info) -> None:
        if not vm_ctx:
            _build_vm_probe()
        line = solver.extract_probe_line(x=LX / 2.0, y=LY / 2.0, n_points=n_z)
        times.append(t)
        uz_rows.append(np.asarray(line["uz"], dtype=np.float64))
        p_rows.append(np.asarray(line["p"], dtype=np.float64))
        vm_rows.append(_von_mises_line(u_array))

    wall0 = time.perf_counter()
    solver.run_pipeline(callback=probe_callback)
    wall_time = time.perf_counter() - wall0

    return {
        "z": np.linspace(0.0, H, n_z),
        "times": np.asarray(times, dtype=np.float64),
        "uz": np.vstack(uz_rows),
        "p": np.vstack(p_rows),
        "von_mises": np.vstack(vm_rows),
        "wall_time_s": wall_time,
        "t_end": t_end,
        "dt": dt,
        "cv": cv,
    }


def _run_fake_sample(
    mat: PoroelasticMaterial,
    cv: float,
    t_end: float,
    n_z: int,
    num_steps: int,
    n_fourier: int = 60,
) -> dict:
    """Analytical Terzaghi stand-in used ONLY for local pipeline validation.

    Mimics BiotSolver output shapes and sign conventions (negative pore
    pressure, negative settlement, drained face at z = 0) without DOLFINx.
    Activated exclusively by POROELASTIC_FAKE_FEM=1.
    """
    wall0 = time.perf_counter()
    m_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    m_biot = mat.biot_modulus
    alpha = mat.alpha
    p_init = alpha * m_biot * P0 / (m_oed + alpha ** 2 * m_biot)

    z = np.linspace(0.0, H, n_z)
    times = t_end * np.arange(1, num_steps + 1, dtype=np.float64) / num_steps
    tv = cv * times / H ** 2

    ms = np.array([(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)])
    exp_t = np.exp(-np.outer(tv, ms ** 2))                    # (n_t, n_f)
    sin_z = np.sin(np.outer(z / H, ms))                       # (n_z, n_f)
    # FEM sign convention: negative pore pressure under compression.
    p = -(exp_t * (2.0 / ms)) @ sin_z.T * p_init              # (n_t, n_z)
    u_deg = 1.0 - exp_t @ (2.0 / ms ** 2)                     # U(t), (n_t,)
    s_inf = P0 / m_oed * H
    uz = -s_inf * np.outer(u_deg, 1.0 - z / H)                # settlement < 0
    von_mises = 0.5 * (P0 + p) + 0.1 * P0                     # smooth positive proxy

    return {
        "z": z,
        "times": times,
        "uz": uz,
        "p": p,
        "von_mises": von_mises,
        "wall_time_s": time.perf_counter() - wall0,
        "t_end": t_end,
        "dt": t_end / num_steps,
        "cv": cv,
    }


# ---------------------------------------------------------------------------
# Worker process entry point
# ---------------------------------------------------------------------------
def _worker_init() -> None:
    """Keep each MUMPS solve serial: no BLAS/OpenMP oversubscription."""
    for var in (
        "OMP_NUM_THREADS",
        "OPENBLAS_NUM_THREADS",
        "MKL_NUM_THREADS",
        "NUMEXPR_NUM_THREADS",
    ):
        os.environ.setdefault(var, "1")


def solve_sample_task(task: tuple) -> dict:
    """Solve one LHS sample; runs inside a worker process (or in-process).

    Returns a small picklable payload; the MAIN process is the only HDF5
    writer.  Failures are captured and reported, never raised.
    """
    idx, k, E, nu, alpha, phi, cfg = task
    try:
        res = run_fem_sample(
            k=k, E=E, nu=nu, alpha=alpha, phi=phi,
            n_z=cfg["n_z"], num_steps=cfg["num_steps"],
            mesh=cfg["mesh"], tv_final=cfg["tv_final"],
        )
        expected = (cfg["num_steps"], cfg["n_z"])
        for key in ("p", "uz", "von_mises"):
            if res[key].shape != expected:
                raise RuntimeError(
                    f"field '{key}' has shape {res[key].shape}, expected {expected}"
                )
        p_pos = to_positive_pressure(res["p"])
        return {
            "index": idx,
            "ok": True,
            "pressure": p_pos.astype(np.float32),
            "displacement": res["uz"].astype(np.float32),
            "stress": (P0 - p_pos).astype(np.float32),
            "von_mises": res["von_mises"].astype(np.float32),
            "t_end": float(res["t_end"]),
            "cv": float(res["cv"]),
            "wall_time_s": float(res["wall_time_s"]),
            "settlement": float(np.nanmax(np.abs(res["uz"]))),
            "max_pressure": float(np.nanmax(p_pos)),
            "t90": compute_t90(res["times"], res["uz"]),
        }
    except Exception as exc:  # noqa: BLE001 -- worker must never crash the pool
        return {
            "index": idx,
            "ok": False,
            "error": f"{type(exc).__name__}: {exc}",
            "wall_time_s": float("nan"),
        }


# ---------------------------------------------------------------------------
# HDF5 checkpoint file
# ---------------------------------------------------------------------------
def _init_h5(
    hf: h5py.File,
    params: np.ndarray,
    sample_cv: np.ndarray,
    sample_t_end: np.ndarray,
    sample_times: np.ndarray,
    splits: dict[str, list[int]],
    cfg: dict,
    bounds: list,
) -> None:
    """Pre-allocate every dataset so the file structure is fixed at creation."""
    n = cfg["n_samples"]
    n_t = cfg["num_steps"]
    n_z = cfg["n_z"]
    field_kw = {
        "shape": (n, n_t, n_z),
        "dtype": np.float32,
        "chunks": (1, n_t, n_z),
        "compression": "gzip",
        "compression_opts": 4,
        "fillvalue": np.nan,
    }
    for name in (
        "pressure_fields",
        "displacement_fields",
        "stress_fields",
        "von_mises_fields",
    ):
        hf.create_dataset(name, **field_kw)

    hf.create_dataset("parameters", data=params.astype(np.float64))
    hf.create_dataset("z_coords", data=np.linspace(0.0, H, n_z))
    hf.create_dataset(
        "t_normalized",
        data=np.arange(1, n_t + 1, dtype=np.float64) / n_t,
    )
    hf.create_dataset("sample_times", data=sample_times)
    hf.create_dataset("sample_t_end", data=sample_t_end)
    hf.create_dataset("sample_cv", data=sample_cv)
    # Legacy single time axis (analytical-format compatibility): sample 0.
    hf.create_dataset("t_coords", data=sample_times[0])

    for name in ("targets_settlement", "targets_max_pressure", "targets_t90",
                 "sample_wall_time_s"):
        hf.create_dataset(name, shape=(n,), dtype=np.float64, fillvalue=np.nan)
    hf.create_dataset("completed", shape=(n,), dtype=np.bool_, fillvalue=False)
    hf.create_dataset("failed", shape=(n,), dtype=np.bool_, fillvalue=False)

    hf.attrs["source"] = cfg["source"]
    hf.attrs["n_samples"] = n
    hf.attrs["n_timesteps"] = n_t
    hf.attrs["n_z"] = n_z
    hf.attrs["mesh_n_elements"] = cfg["mesh"]
    hf.attrs["mesh_element_type"] = "tet4"
    hf.attrs["seed"] = cfg["seed"]
    hf.attrs["tv_final"] = cfg["tv_final"]
    hf.attrs["column_height"] = H
    hf.attrs["domain_lx_ly_lz"] = [LX, LY, H]
    hf.attrs["applied_load"] = P0
    hf.attrs["fluid_viscosity"] = MU_F
    hf.attrs["sampling_method"] = "latin_hypercube"
    hf.attrs["param_names"] = PARAM_NAMES
    hf.attrs["param_bounds"] = json.dumps(
        {name: [float(b[0]), float(b[1])] for name, b in zip(PARAM_NAMES, bounds)}
    )
    hf.attrs["log_scale_params"] = json.dumps(
        [name for name, b in zip(PARAM_NAMES, bounds) if b[2]]
    )
    hf.attrs["train_indices"] = np.asarray(splits["train"], dtype=np.int64)
    hf.attrs["validation_indices"] = np.asarray(splits["validation"], dtype=np.int64)
    hf.attrs["test_indices"] = np.asarray(splits["test"], dtype=np.int64)
    hf.attrs["versions"] = json.dumps(_get_versions())
    hf.attrs["units"] = json.dumps(
        {
            "permeability": "m^2",
            "young_modulus": "Pa",
            "poisson_ratio": "-",
            "biot_coefficient": "-",
            "porosity": "-",
            "pressure_fields": "Pa (positive-compression convention)",
            "displacement_fields": "m (raw FEM uz; settlement is negative)",
            "stress_fields": "Pa (effective vertical stress proxy P0 - p)",
            "von_mises_fields": "Pa (real von Mises effective stress, DG0)",
            "time": "s",
            "z": "m",
        }
    )
    hf.attrs["time_convention"] = (
        "Per-sample T = tv_final * H^2 / cv with uniform backward-Euler steps; "
        "physical times in sample_times = t_normalized * sample_t_end. "
        "t_coords is sample 0 only (legacy compatibility)."
    )
    hf.attrs["sign_conventions"] = (
        "FEM pore pressures negated to the positive-compression convention; "
        "displacement_fields keep raw FEM uz (settlement negative)."
    )
    hf.attrs["description"] = (
        "BiotSolver (FEniCSx/DOLFINx) 3-D consolidation solutions probed along "
        "the central vertical line, for surrogate model training. Parameters "
        "sampled via Latin Hypercube Sampling; per-sample checkpointing via the "
        "'completed' dataset."
    )


def _validate_resume(hf: h5py.File, params: np.ndarray, cfg: dict) -> None:
    """Ensure the existing file matches the current configuration exactly."""
    required = (
        "parameters", "pressure_fields", "displacement_fields", "stress_fields",
        "von_mises_fields", "completed", "failed", "targets_settlement",
        "targets_max_pressure", "targets_t90", "sample_wall_time_s",
    )
    missing = [name for name in required if name not in hf]
    if missing:
        raise ValueError(f"existing file is missing datasets {missing}")

    checks = {
        "source": cfg["source"],
        "n_samples": cfg["n_samples"],
        "n_timesteps": cfg["num_steps"],
        "n_z": cfg["n_z"],
        "seed": cfg["seed"],
    }
    for attr, expected in checks.items():
        found = hf.attrs.get(attr)
        if found != expected:
            raise ValueError(f"attribute '{attr}' mismatch: file={found!r}, run={expected!r}")
    if list(hf.attrs.get("mesh_n_elements", [])) != list(cfg["mesh"]):
        raise ValueError(
            f"mesh mismatch: file={list(hf.attrs.get('mesh_n_elements', []))}, "
            f"run={list(cfg['mesh'])}"
        )
    if not np.isclose(float(hf.attrs.get("tv_final", np.nan)), cfg["tv_final"]):
        raise ValueError(
            f"tv_final mismatch: file={hf.attrs.get('tv_final')}, run={cfg['tv_final']}"
        )
    stored = hf["parameters"][:]
    if stored.shape != params.shape or not np.allclose(
        stored, params, rtol=1e-9, atol=0.0
    ):
        raise ValueError(
            "stored LHS parameter matrix differs from the regenerated one "
            "(seed / n-samples / bounds changed?)"
        )


def _open_or_create_h5(
    h5_path: Path,
    params: np.ndarray,
    sample_cv: np.ndarray,
    sample_t_end: np.ndarray,
    sample_times: np.ndarray,
    splits: dict[str, list[int]],
    cfg: dict,
    bounds: list,
    resume: bool,
) -> tuple[h5py.File, bool]:
    """Open an existing checkpoint file (resume) or create a fresh one."""
    if h5_path.exists() and resume:
        hf = h5py.File(str(h5_path), "r+")
        try:
            _validate_resume(hf, params, cfg)
        except ValueError as exc:
            hf.close()
            raise SystemExit(
                f"ERROR: cannot resume {h5_path}: {exc}\n"
                "Use --no-resume to overwrite, or point --output-dir elsewhere."
            ) from exc
        return hf, True

    if h5_path.exists():
        print(f"  WARNING: --no-resume: overwriting existing {h5_path}")

    hf = h5py.File(str(h5_path), "w")
    _init_h5(hf, params, sample_cv, sample_t_end, sample_times, splits, cfg, bounds)
    hf.flush()
    return hf, False


# ---------------------------------------------------------------------------
# Progress / metadata artifacts
# ---------------------------------------------------------------------------
def _atomic_write_json(path: Path, payload: dict) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w") as fh:
        json.dump(payload, fh, indent=2)
    os.replace(tmp, path)


def _human_duration(seconds: float) -> str:
    if not np.isfinite(seconds):
        return "unknown"
    seconds = int(round(seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}h{m:02d}m{s:02d}s"
    if m:
        return f"{m}m{s:02d}s"
    return f"{s}s"


def _write_progress(
    out_dir: Path,
    hf: h5py.File,
    n_samples: int,
    workers: int,
    run_started_iso: str,
    run_walls: list[float],
    completed_this_run: int,
    last_error: str | None,
) -> None:
    completed = hf["completed"][:]
    failed = hf["failed"][:]
    n_completed = int(completed.sum())
    n_pending = n_samples - n_completed
    finite_walls = [w for w in run_walls if np.isfinite(w)]
    mean_wall = float(np.mean(finite_walls)) if finite_walls else float("nan")
    eta_s = (
        n_pending * mean_wall / max(workers, 1)
        if finite_walls and n_pending
        else 0.0 if n_pending == 0 else float("nan")
    )
    _atomic_write_json(
        out_dir / _PROGRESS_NAME,
        {
            "updated_at": datetime.now(UTC).isoformat(),
            "run_started_at": run_started_iso,
            "n_samples": n_samples,
            "n_completed": n_completed,
            "n_failed": int(failed.sum()),
            "n_pending": n_pending,
            "completed_this_run": completed_this_run,
            "workers": workers,
            "mean_wall_time_s": None if not np.isfinite(mean_wall) else round(mean_wall, 3),
            "eta_s": None if not np.isfinite(eta_s) else round(eta_s, 1),
            "eta_human": _human_duration(eta_s),
            "failed_indices": np.where(failed)[0].tolist(),
            "last_error": last_error,
        },
    )


def _write_run_artifacts(
    out_dir: Path,
    hf: h5py.File,
    params: np.ndarray,
    splits: dict[str, list[int]],
    cfg: dict,
    bounds: list,
    run_elapsed_s: float,
) -> None:
    """Write metadata.json plus classical-ML .npy files (analytical layout)."""
    completed = hf["completed"][:]
    failed = hf["failed"][:]
    wall = hf["sample_wall_time_s"][:]
    valid_wall = wall[np.isfinite(wall)]
    t_end = hf["sample_t_end"][:]

    np.save(str(out_dir / "features.npy"), params.astype(np.float64))
    np.save(str(out_dir / "targets_displacement.npy"), hf["targets_settlement"][:])
    np.save(str(out_dir / "targets_pressure.npy"), hf["targets_max_pressure"][:])
    np.save(str(out_dir / "targets_consolidation.npy"), hf["targets_t90"][:])

    metadata = {
        "source": cfg["source"],
        "solver": (
            "BiotSolver -- FEniCSx/DOLFINx, Taylor-Hood P2/P1 mixed elements, "
            "monolithic backward Euler, MUMPS LU"
            if cfg["source"] == "fenicsx_fem"
            else "FAKE analytical Terzaghi stand-in (POROELASTIC_FAKE_FEM=1) -- "
            "pipeline debugging only, NOT real FEM data"
        ),
        "n_samples": cfg["n_samples"],
        "n_z": cfg["n_z"],
        "n_timesteps": cfg["num_steps"],
        "seed": cfg["seed"],
        "sampling_method": "latin_hypercube",
        "param_names": PARAM_NAMES,
        "param_bounds": {
            name: [float(b[0]), float(b[1])] for name, b in zip(PARAM_NAMES, bounds)
        },
        "log_scale_params": [name for name, b in zip(PARAM_NAMES, bounds) if b[2]],
        "splits": splits,
        "split_ratios": {"train": 0.70, "validation": 0.15, "test": 0.15},
        "mesh": {
            "element_type": "tet4",
            "n_elements": list(cfg["mesh"]),
            "geometry": {"lx": LX, "ly": LY, "lz": H},
        },
        "time_integration": {
            "scheme": "backward_euler",
            "num_steps": cfg["num_steps"],
            "tv_final": cfg["tv_final"],
            "convention": (
                "Per-sample T = tv_final * H^2 / cv (uniform steps); "
                "see HDF5 datasets sample_t_end / sample_times / sample_cv"
            ),
            "sample_t_end_range_s": [
                float(np.nanmin(t_end)),
                float(np.nanmax(t_end)),
            ],
        },
        "probe_line": {
            "x": LX / 2.0,
            "y": LY / 2.0,
            "n_points": cfg["n_z"],
            "fields": ["pressure", "uz", "stress_proxy", "von_mises"],
        },
        "scalar_targets": {
            "targets_settlement": "max |uz| over probe line and time [m]",
            "targets_max_pressure": (
                "max pore pressure over probe line and time [Pa] "
                "(NOTE: the analytical generator reports residual p at t=10 s instead)"
            ),
            "targets_t90": "time to 90% consolidation from the FEM settlement curve [s]",
        },
        "sign_conventions": {
            "pressure": (
                "FEM pore pressures negated to the positive-compression "
                "convention used by the analytical dataset"
            ),
            "displacement": "raw FEM uz (settlement is negative)",
            "von_mises": (
                "computed from the effective stress; identical to the total-stress "
                "von Mises because the pore-pressure contribution is isotropic"
            ),
        },
        "physics": {
            "applied_load_Pa": P0,
            "column_height_m": H,
            "fluid_viscosity_Pa_s": MU_F,
        },
        "versions": _get_versions(),
        "files": {
            "h5": _H5_NAME,
            "features": "features.npy",
            "targets_displacement": "targets_displacement.npy",
            "targets_pressure": "targets_pressure.npy",
            "targets_consolidation": "targets_consolidation.npy",
            "progress": _PROGRESS_NAME,
        },
        "checkpointing": {
            "strategy": (
                "pre-allocated HDF5, single-writer main process, per-sample "
                "'completed' flags, flush after every sample"
            ),
            "resume": "rerun with the same output-dir (default --resume)",
        },
        "n_completed": int(completed.sum()),
        "failed_samples": int(failed.sum()),
        "failed_indices": np.where(failed)[0].tolist(),
        "wall_time_mean_s": (
            round(float(valid_wall.mean()), 4) if valid_wall.size else None
        ),
        "last_run_elapsed_s": round(run_elapsed_s, 2),
        "updated_at": datetime.now(UTC).isoformat(),
    }
    _atomic_write_json(out_dir / _METADATA_NAME, metadata)


# ---------------------------------------------------------------------------
# Main generation pipeline
# ---------------------------------------------------------------------------
def generate_dataset(
    n_samples: int = DEFAULT_N_SAMPLES,
    output_dir: str | None = None,
    seed: int = 42,
    bounds: list | None = None,
    n_z: int = DEFAULT_N_Z,
    num_steps: int = DEFAULT_NUM_STEPS,
    mesh: list[int] | None = None,
    tv_final: float = DEFAULT_TV_FINAL,
    workers: int = DEFAULT_WORKERS,
    resume: bool = True,
    retry_failed: bool = False,
) -> str:
    """Generate (or resume) the FEM (FEniCSx) LHS training dataset.

    Returns
    -------
    str : Absolute path to the HDF5 file.
    """
    _worker_init()  # thread caps also apply to the in-process path

    if mesh is None:
        mesh = list(DEFAULT_MESH)
    if bounds is None:
        bounds = load_params(None)["bounds"]

    out_dir = Path(output_dir) if output_dir else DEFAULT_OUTPUT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    h5_path = out_dir / _H5_NAME

    source = "fake_terzaghi_debug" if _fake_mode() else "fenicsx_fem"
    cfg = {
        "n_samples": n_samples,
        "n_z": n_z,
        "num_steps": num_steps,
        "mesh": list(mesh),
        "tv_final": tv_final,
        "seed": seed,
        "source": source,
    }

    print("=" * 70)
    print("  LHS Dataset Generator -- BiotSolver (FEniCSx FEM)")
    if _fake_mode():
        print("  *** FAKE SOLVER MODE (POROELASTIC_FAKE_FEM=1) -- DEBUG ONLY ***")
    print("=" * 70)
    print(f"  Samples     : {n_samples}")
    print(f"  Probe pts   : {n_z}")
    print(f"  Time steps  : {num_steps}  (Tv_final = {tv_final})")
    print(f"  Mesh        : {mesh} (tet4, {LX}x{LY}x{H} m)")
    print(f"  Workers     : {workers}")
    print(f"  Seed        : {seed}")
    print(f"  Resume      : {resume}")
    print(f"  Output dir  : {out_dir}")
    print("=" * 70)

    # ----- 1. Deterministic LHS matrix (full N in one shot) -----
    print("\n[1/4] Generating LHS parameter samples ...")
    params = latin_hypercube_sampling(n_samples, bounds, seed=seed)
    for j, name in enumerate(PARAM_NAMES):
        print(f"       {name:>20s}  min={params[:, j].min():.4e}  "
              f"max={params[:, j].max():.4e}")

    # Per-sample cv / t_end are pure material functions -- precompute upfront.
    sample_cv = np.zeros(n_samples, dtype=np.float64)
    sample_t_end = np.zeros(n_samples, dtype=np.float64)
    sample_times = np.zeros((n_samples, num_steps), dtype=np.float64)
    for i in range(n_samples):
        k_i, e_i, nu_i, alpha_i, phi_i = params[i]
        mat = PoroelasticMaterial(
            E=e_i, nu=nu_i, k=k_i, alpha=alpha_i, phi=phi_i, mu_f=MU_F
        )
        sample_cv[i] = consolidation_coefficient(mat)
        sample_t_end[i], sample_times[i] = sample_time_grid(
            sample_cv[i], num_steps, tv_final
        )
    print(f"       cv range    : [{sample_cv.min():.4e}, {sample_cv.max():.4e}] m^2/s")
    print(f"       t_end range : [{sample_t_end.min():.4e}, {sample_t_end.max():.4e}] s")

    # ----- 2. Split + checkpoint file -----
    splits = create_split_indices(n_samples, seed=seed)
    print("\n[2/4] Opening checkpoint HDF5 ...")
    hf, resumed = _open_or_create_h5(
        h5_path, params, sample_cv, sample_t_end, sample_times,
        splits, cfg, bounds, resume,
    )
    print(f"       {'Resumed existing' if resumed else 'Created new'} file: {h5_path}")
    print(f"       Split: train={len(splits['train'])} "
          f"val={len(splits['validation'])} test={len(splits['test'])}")

    completed = hf["completed"][:]
    failed = hf["failed"][:]
    if retry_failed and failed.any():
        retry_idx = np.where(failed)[0]
        print(f"       --retry-failed: re-queueing {len(retry_idx)} failed samples "
              f"{retry_idx.tolist()}")
        hf["completed"][retry_idx] = False
        hf["failed"][retry_idx] = False
        hf.flush()
        completed = hf["completed"][:]
        failed = hf["failed"][:]

    pending = np.where(~completed)[0]
    print(f"       Completed: {int(completed.sum())}/{n_samples}  "
          f"Failed: {int(failed.sum())}  Pending: {len(pending)}")

    # ----- 3. Solve pending samples -----
    run_started_iso = datetime.now(UTC).isoformat()
    run_walls: list[float] = []
    completed_this_run = 0
    last_error: str | None = None
    t0 = time.time()

    def _ingest(payload: dict) -> None:
        nonlocal completed_this_run, last_error
        i = int(payload["index"])
        if payload["ok"]:
            hf["pressure_fields"][i] = payload["pressure"]
            hf["displacement_fields"][i] = payload["displacement"]
            hf["stress_fields"][i] = payload["stress"]
            hf["von_mises_fields"][i] = payload["von_mises"]
            hf["targets_settlement"][i] = payload["settlement"]
            hf["targets_max_pressure"][i] = payload["max_pressure"]
            hf["targets_t90"][i] = payload["t90"]
            hf["sample_wall_time_s"][i] = payload["wall_time_s"]
            hf["failed"][i] = False
            run_walls.append(payload["wall_time_s"])
        else:
            last_error = f"sample {i}: {payload['error']}"
            print(f"  WARNING: {last_error}  (fields stay NaN)")
            hf["failed"][i] = True
        # 'completed' is set LAST so a crash mid-write just re-runs the sample.
        hf["completed"][i] = True
        hf.flush()

        completed_this_run += 1
        _write_progress(
            out_dir, hf, n_samples, workers, run_started_iso,
            run_walls, completed_this_run, last_error,
        )
        n_done = int(hf["completed"][:].sum())
        finite = [w for w in run_walls if np.isfinite(w)]
        mean_w = float(np.mean(finite)) if finite else float("nan")
        eta = (n_samples - n_done) * mean_w / max(workers, 1) if finite else float("nan")
        status = "ok" if payload["ok"] else "FAILED"
        print(
            f"  [{n_done:>4}/{n_samples}] sample {i:>4} {status:>6} "
            f"wall={payload['wall_time_s']:.1f}s  mean={mean_w:.1f}s  "
            f"ETA {_human_duration(eta)}"
        )

    if len(pending) > 0:
        print(f"\n[3/4] Solving {len(pending)} samples with {workers} worker(s) ...")
        tasks = [
            (
                int(i),
                float(params[i, 0]), float(params[i, 1]), float(params[i, 2]),
                float(params[i, 3]), float(params[i, 4]),
                {"n_z": n_z, "num_steps": num_steps, "mesh": list(mesh),
                 "tv_final": tv_final},
            )
            for i in pending
        ]
        try:
            if workers <= 1:
                for task in tasks:
                    _ingest(solve_sample_task(task))
            else:
                ctx = mp.get_context("spawn")
                with ctx.Pool(processes=workers, initializer=_worker_init) as pool:
                    for payload in pool.imap_unordered(
                        solve_sample_task, tasks, chunksize=1
                    ):
                        _ingest(payload)
        except KeyboardInterrupt:
            hf.flush()
            n_done = int(hf["completed"][:].sum())
            print(
                f"\nInterrupted -- checkpoint is safe ({n_done}/{n_samples} completed)."
            )
            print("Re-run the same command to resume from the next pending sample.")
            _write_run_artifacts(
                out_dir, hf, params, splits, cfg, bounds, time.time() - t0
            )
            hf.close()
            sys.exit(130)
    else:
        print("\n[3/4] Nothing to solve -- all samples already completed.")

    run_elapsed = time.time() - t0

    # ----- 4. Final artifacts -----
    print("\n[4/4] Writing metadata.json, progress.json and .npy targets ...")
    _write_progress(
        out_dir, hf, n_samples, workers, run_started_iso,
        run_walls, completed_this_run, last_error,
    )
    _write_run_artifacts(out_dir, hf, params, splits, cfg, bounds, run_elapsed)

    n_done = int(hf["completed"][:].sum())
    n_failed = int(hf["failed"][:].sum())
    hf.close()

    h5_size_mb = os.path.getsize(str(h5_path)) / 1e6
    print("\n" + "=" * 70)
    print("  GENERATION " + ("COMPLETE" if n_done == n_samples else "PARTIAL"))
    print(f"  Samples: {n_done}/{n_samples} completed ({n_failed} failed)")
    print(f"  Fields shape: ({n_samples}, {num_steps}, {n_z})")
    print(f"  HDF5: {h5_path}  ({h5_size_mb:.1f} MB)")
    print(f"  This run: {completed_this_run} samples in {run_elapsed:.1f}s")
    print("=" * 70)

    return str(h5_path)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def _parse_mesh(spec: str) -> list[int]:
    try:
        parts = [int(p) for p in spec.split(",")]
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            f"invalid --mesh '{spec}': expected 'nx,ny,nz'"
        ) from exc
    if len(parts) != 3 or any(p <= 0 for p in parts):
        raise argparse.ArgumentTypeError(
            f"invalid --mesh '{spec}': expected three positive integers 'nx,ny,nz'"
        )
    return parts


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate LHS training dataset using the FEniCSx BiotSolver "
        "(checkpointed, resumable, parallel)",
    )
    parser.add_argument("--n-samples", "--n", type=int, default=None,
                        help=f"Number of LHS samples (default: {DEFAULT_N_SAMPLES})")
    parser.add_argument("--mesh", type=str, default=None,
                        help="Mesh cells 'nx,ny,nz' (default: 4,4,32)")
    parser.add_argument("--num-steps", "--n-timesteps", dest="num_steps", type=int,
                        default=None,
                        help=f"Backward-Euler steps per sample (default: {DEFAULT_NUM_STEPS})")
    parser.add_argument("--n-z", type=int, default=None,
                        help=f"Probe points along z (default: {DEFAULT_N_Z})")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS,
                        help=f"Parallel solver processes (default: {DEFAULT_WORKERS})")
    parser.add_argument("--output-dir", type=str, default=None,
                        help="Output directory (default: data/training/fem)")
    parser.add_argument("--seed", type=int, default=None,
                        help="Random seed (default: from params.yaml or 42)")
    parser.add_argument("--params-file", type=str, default=None,
                        help="Path to params.yaml (auto-detected if omitted)")
    parser.add_argument("--tv-final", type=float, default=None,
                        help=f"Dimensionless final time Tv (default: {DEFAULT_TV_FINAL})")
    parser.add_argument("--smoke", action="store_true",
                        help=f"End-to-end pre-validation: {SMOKE_N_SAMPLES} samples, "
                             f"mesh {SMOKE_MESH}, separate output dir")
    parser.add_argument("--resume", action=argparse.BooleanOptionalAction, default=True,
                        help="Resume from an existing checkpoint file (default: true)")
    parser.add_argument("--retry-failed", action="store_true",
                        help="Also re-queue samples that previously failed")
    parser.add_argument("--mesh-nz", type=int, default=None, help=argparse.SUPPRESS)
    args = parser.parse_args()

    if _fake_mode():
        print("*" * 70)
        print(f"*  {FAKE_SOLVER_ENV}=1 -- FAKE analytical solver, debug/pipeline only  *")
        print("*" * 70)
    else:
        _require_dolfinx()

    cfg_yaml = load_params(args.params_file)
    seed = args.seed if args.seed is not None else cfg_yaml["seed"]

    if args.mesh is not None:
        mesh = _parse_mesh(args.mesh)
    elif args.mesh_nz is not None:
        print(f"  WARNING: --mesh-nz is deprecated; using legacy column mesh "
              f"[1, 1, {args.mesh_nz}]. Prefer --mesh nx,ny,nz.")
        mesh = [1, 1, args.mesh_nz]
    elif args.smoke:
        mesh = list(SMOKE_MESH)
    else:
        mesh = list(DEFAULT_MESH)

    if args.smoke:
        n_samples = args.n_samples if args.n_samples is not None else SMOKE_N_SAMPLES
        default_out = DEFAULT_OUTPUT_DIR.with_name(DEFAULT_OUTPUT_DIR.name + "_smoke")
    else:
        n_samples = args.n_samples if args.n_samples is not None else DEFAULT_N_SAMPLES
        default_out = DEFAULT_OUTPUT_DIR

    generate_dataset(
        n_samples=n_samples,
        output_dir=args.output_dir if args.output_dir else str(default_out),
        seed=seed,
        bounds=cfg_yaml["bounds"],
        n_z=args.n_z if args.n_z is not None else DEFAULT_N_Z,
        num_steps=args.num_steps if args.num_steps is not None else DEFAULT_NUM_STEPS,
        mesh=mesh,
        tv_final=args.tv_final if args.tv_final is not None else DEFAULT_TV_FINAL,
        workers=args.workers,
        resume=args.resume,
        retry_failed=args.retry_failed,
    )


if __name__ == "__main__":
    main()
