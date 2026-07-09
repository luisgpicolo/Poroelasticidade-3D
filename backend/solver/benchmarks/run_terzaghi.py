"""Terzaghi 1-D consolidation benchmark runner.

Re-runs the Terzaghi validation with the SAME physics and metric as
``data/validation/validate_fem.py`` (drained bottom z=0 with traction
-P0*e_z, fixed top, roller laterals; relative L2 error via trapezoidal
rule along the central vertical line), using the Berea Sandstone
material preset, and produces standardized outputs in
``resultados/terzaghi/`` at the repository root:

- ``summary.json``            : parameters, meshes, L2 errors, PASS/FAIL
- ``curves_profiles.json``    : p(z) FEM vs analytical at selected times
- ``curves_settlement.json``  : settlement history FEM vs analytical
- ``curves_convergence.json`` : mesh-convergence data (h, L2, rate)
- ``perfil_pressao.png``      : normalized pressure profiles
- ``assentamento.png``        : normalized settlement curve
- ``convergencia.png``        : log-log convergence with fitted rate
- ``xdmf/``                   : XDMF fields of the finest-mesh case

Time discretization: each Tv target gets its OWN simulation from t=0
with ``steps_per_target`` uniform backward-Euler steps.  A single long
run with shared dt would place the early targets (Tv=0.05) on the 2nd
step, making the temporal error dominate and hiding the spatial
convergence.

Note on the undrained initial condition: in this monolithic backward-
Euler formulation the previous state enters the RHS only through the
fluid-content term (1/M)*p_n + alpha*div(u_n), which vanishes
identically for the consistent undrained state — so imposing it via
``set_initial_conditions`` produces results bit-identical to starting
from the zero state (verified numerically).  The extension point is
kept (and exercised) for benchmarks where the initial state is NOT
fluid-content-free, e.g. Mandel/Cryer.

Usage (inside the dolfinx/dolfinx:v0.9.0 container, from ``backend/``):

    python -m solver.benchmarks.run_terzaghi --quick
    python -m solver.benchmarks.run_terzaghi --full

Analytical self-test (pure numpy, does NOT require DOLFINx):

    python -m solver.benchmarks.run_terzaghi --self-test
"""

from __future__ import annotations

import argparse
import json
import sys
import time as _time
from pathlib import Path

import numpy as np

from solver.material import PoroelasticMaterial
from solver.presets import BEREA_SANDSTONE

# ======================================================================
# Analytical solution (pure numpy — importable without DOLFINx)
#
# terzaghi_analytical, compute_cv and compute_initial_pressure are
# duplicated from data/validation/validate_fem.py so that this package
# is self-contained; keep both copies in sync.
# ======================================================================


def terzaghi_analytical(z, t, H, cv, P0, n_terms=200):
    """Terzaghi 1-D consolidation analytical solution.

    Duplicated from data/validation/validate_fem.py.

    BCs matching the solver setup:
      - z=0: drained (p=0)
      - z=H: impermeable (dp/dz=0)

    Initial condition: p(z, 0) = P0 (undrained instantaneous response).

    p(z,t) = sum_{n=0}^{inf} (4*P0/pi) * [1/(2n+1)]
             * sin(M_n * z/H) * exp(-M_n^2 * Tv)

    where M_n = (2n+1)*pi/2 and Tv = cv*t/H^2.
    """
    p = np.zeros_like(z, dtype=float)
    Tv = cv * t / H**2

    for n in range(n_terms):
        M_n = (2 * n + 1) * np.pi / 2.0
        coeff = (4.0 * P0) / (np.pi * (2 * n + 1))
        p += coeff * np.sin(M_n * z / H) * np.exp(-M_n**2 * Tv)

    return p


def compute_cv(mat) -> float:
    """Consolidation coefficient cv for the Terzaghi problem.

    Duplicated from data/validation/validate_fem.py.

    1-D oedometric conditions with Biot coupling and storage:
      S_eff = 1/M + alpha^2 / M_oed,   cv = (k/mu_f) / S_eff
    where M_oed = lambda + 2*mu is the constrained modulus.
    """
    M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    kappa = mat.hydraulic_conductivity  # k / mu_f
    M_biot = mat.biot_modulus
    alpha = mat.alpha

    S_eff = 1.0 / M_biot + alpha**2 / M_oed
    return kappa / S_eff


def compute_initial_pressure(mat, P0) -> float:
    """Undrained initial pore pressure for Biot 1-D consolidation.

    Duplicated from data/validation/validate_fem.py.

    Skempton-like response in 1-D:
      p_0 = alpha * M * P0 / (M_oed + alpha^2 * M)
    """
    M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    M_biot = mat.biot_modulus
    alpha = mat.alpha

    return alpha * M_biot * P0 / (M_oed + alpha**2 * M_biot)


def degree_of_consolidation(Tv, n_terms=200):
    """Average degree of consolidation U(Tv) for Terzaghi.

    U(Tv) = 1 - sum_{n} (2 / M_n^2) * exp(-M_n^2 * Tv),
    M_n = (2n+1)*pi/2.  U(0)=0, U(inf)=1.
    """
    Tv_arr = np.asarray(Tv, dtype=float)
    U = np.ones_like(Tv_arr)
    for n in range(n_terms):
        M_n = (2 * n + 1) * np.pi / 2.0
        U = U - (2.0 / M_n**2) * np.exp(-M_n**2 * Tv_arr)
    return U


def settlement_analytical(t, mat, H, P0, cv, n_terms=200):
    """Analytical surface settlement magnitude s(t) at the loaded face.

    s(t) = s_0 + (s_inf - s_0) * U(Tv), with the undrained instantaneous
    settlement s_0 = P0*H/M_u (M_u = M_oed + alpha^2*M) and the final
    drained settlement s_inf = P0*H/M_oed.
    """
    M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    M_u = M_oed + mat.alpha**2 * mat.biot_modulus
    s0 = P0 * H / M_u
    s_inf = P0 * H / M_oed
    Tv = cv * np.asarray(t, dtype=float) / H**2
    return s0 + (s_inf - s0) * degree_of_consolidation(Tv, n_terms=n_terms)


# ======================================================================
# L2 metric (same convention as data/validation/validate_fem.py)
# ======================================================================


def apply_sign_convention(z, p_fem_raw, p_analytical, H):
    """Negate the FEM pressure if it has the opposite sign convention.

    The solver produces negative pore pressures for the -P0*e_z traction
    at z=0 (see the sign-convention note in validate_fem.py); the
    analytical solution uses the positive-pressure convention.
    """
    mask_interior = (z > 0.1 * H) & (z < 0.9 * H) & (~np.isnan(p_fem_raw))
    if np.sum(mask_interior) > 0:
        sign_fem = np.sign(np.mean(p_fem_raw[mask_interior]))
        sign_ana = np.sign(np.mean(p_analytical[mask_interior]))
        if sign_fem * sign_ana < 0:
            return -p_fem_raw
    return p_fem_raw


def relative_l2_error(z, p_fem, p_analytical):
    """Relative L2 error via trapezoidal rule along the vertical line.

    Excludes the drained boundary node (z=0, where p=0 is a Dirichlet BC)
    and NaN probe points, exactly like validate_fem.py.
    """
    mask = z > 1e-10
    valid = ~np.isnan(p_fem[mask])
    if np.sum(valid) == 0:
        return float("nan")

    z_v = z[mask][valid]
    p_f = p_fem[mask][valid]
    p_a = p_analytical[mask][valid]

    l2_num = np.sqrt(np.trapezoid((p_f - p_a) ** 2, z_v))
    l2_den = np.sqrt(np.trapezoid(p_a**2, z_v))
    return float(l2_num / l2_den) if l2_den > 1e-30 else float(l2_num)


# ======================================================================
# FEM machinery (lazy DOLFINx imports)
# ======================================================================

_SOLVER_CLS = None


def _get_solver_class():
    """Build (once) the Terzaghi benchmark subclass of BiotSolver."""
    global _SOLVER_CLS
    if _SOLVER_CLS is not None:
        return _SOLVER_CLS

    from dolfinx import fem

    from solver.biot_solver import BiotSolver

    class TerzaghiBenchmarkSolver(BiotSolver):
        """BiotSolver with the undrained initial state for Terzaghi.

        Uses the set_initial_conditions() extension point: imposes the
        uniform undrained pressure (in the solver sign convention, i.e.
        negative for the -P0*e_z bottom traction) and the matching
        uniform-strain displacement u_z = eps_zz * (z - H) in ``wh_n``.
        """

        def __init__(self, params: dict, apply_undrained_ic: bool = True) -> None:
            super().__init__(params)
            self.apply_undrained_ic = apply_undrained_ic

        def set_initial_conditions(self) -> None:
            if not self.apply_undrained_ic:
                return

            mat = self.mat
            P0 = self.loading["P0"]
            H = self.geom["lz"]

            M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
            M_u = M_oed + mat.alpha**2 * mat.biot_modulus

            # Solver sign convention (see validate_fem.py): the bottom
            # traction -P0*e_z is tensile w.r.t. the outward normal, so
            # the undrained response has NEGATIVE pore pressure and a
            # positive (stretching) vertical strain.
            p_init = compute_initial_pressure(mat, P0)
            eps_zz = P0 / M_u

            # -- Pressure: uniform undrained value -------------------- #
            Q_sub, Q_map = self.W.sub(1).collapse()
            p0_fun = fem.Function(Q_sub)
            p0_fun.x.array[:] = -p_init
            self.wh_n.x.array[Q_map] = p0_fun.x.array

            # -- Displacement: uniform strain, u_z = eps_zz*(z - H) ---- #
            V_sub, V_map = self.W.sub(0).collapse()
            u0_fun = fem.Function(V_sub)

            def _u_init(x):
                vals = np.zeros((3, x.shape[1]))
                vals[2] = eps_zz * (x[2] - H)
                return vals

            u0_fun.interpolate(_u_init)
            self.wh_n.x.array[V_map] = u0_fun.x.array
            self.wh_n.x.scatter_forward()

    _SOLVER_CLS = TerzaghiBenchmarkSolver
    return _SOLVER_CLS


def _extract_pressure_line(solver, x, y, n_points=50):
    """Extract pressure along a vertical line at (x, y).

    Duplicated from data/validation/validate_fem.py
    (_extract_pressure_line), handling the DOLFINx eval() shape.
    """
    from dolfinx.geometry import (
        bb_tree,
        compute_colliding_cells,
        compute_collisions_points,
    )

    lz = solver.geom["lz"]
    z_vals = np.linspace(0.0, lz, n_points)
    points = np.zeros((3, n_points))
    points[0, :] = x
    points[1, :] = y
    points[2, :] = z_vals

    p_sub = solver.wh.sub(1).collapse()

    bb = bb_tree(solver.domain, solver.tdim)
    cell_candidates = compute_collisions_points(bb, points.T)
    colliding = compute_colliding_cells(solver.domain, cell_candidates, points.T)

    p_arr = np.full(n_points, np.nan)
    for i in range(n_points):
        cells = colliding.links(i)
        if len(cells) > 0:
            pt = points[:, i].reshape(1, 3)
            p_val = p_sub.eval(pt, [cells[0]])
            p_arr[i] = float(p_val.flat[0])

    return z_vals, p_arr


def _eval_uz_point(solver, x, y, z):
    """Evaluate the vertical displacement u_z at a single point."""
    from dolfinx.geometry import (
        bb_tree,
        compute_colliding_cells,
        compute_collisions_points,
    )

    point = np.array([[x, y, z]], dtype=np.float64)
    u_sub = solver.wh.sub(0).collapse()

    bb = bb_tree(solver.domain, solver.tdim)
    cand = compute_collisions_points(bb, point)
    coll = compute_colliding_cells(solver.domain, cand, point)
    cells = coll.links(0)
    if len(cells) == 0:
        return float("nan")
    u_val = u_sub.eval(point, [cells[0]])
    return float(np.asarray(u_val).reshape(-1)[2])


# ======================================================================
# Case runner
# ======================================================================


def run_case(
    mat: PoroelasticMaterial,
    nz: int,
    tv_targets: list[float],
    steps_per_target: int,
    P0: float,
    H: float,
    apply_ic: bool = True,
    element_type: str = "tet4",
    n_probe: int = 50,
) -> dict:
    """Run one mesh size: a dedicated simulation per Tv target.

    Each target runs from t=0 with ``steps_per_target`` uniform
    backward-Euler steps, so the temporal error is controlled uniformly
    across early and late snapshots (a single shared-dt run would place
    Tv=0.05 on its 2nd step and drown the spatial convergence in O(dt)
    error).  The profile is sampled at the FINAL step of each run.
    """
    cv = compute_cv(mat)
    p_init = compute_initial_pressure(mat, P0)
    tv_max = max(tv_targets)

    solver_cls = _get_solver_class()

    l2_by_time: dict[str, float] = {}
    profile_records: list[dict] = []
    settlement: dict = {"t": [], "s_fem": []}
    wall_total = 0.0
    last_solver = None

    for tv in tv_targets:
        T = tv * H**2 / cv
        dt = T / steps_per_target

        params = {
            "name": "terzaghi_benchmark",
            "material": mat,
            "geometry": {"lx": 1.0, "ly": 1.0, "lz": H},
            "mesh": {"element_type": element_type, "n_elements": [1, 1, nz]},
            "time": {"T": T, "num_steps": steps_per_target, "dt": dt},
            "loading": {"P0": P0},
        }
        solver = solver_cls(params, apply_undrained_ic=apply_ic)

        is_longest = tv == tv_max
        settlement_t: list[float] = []
        settlement_fem: list[float] = []

        def _callback(
            step,
            t,
            u_array,
            p_array,
            info,
            _solver=solver,
            _longest=is_longest,
            _st=settlement_t,
            _sf=settlement_fem,
        ):
            # Loop variables bound via defaults (ruff B023).
            if _longest:
                uz = _eval_uz_point(_solver, 0.5, 0.5, 0.0)
                _st.append(t)
                _sf.append(abs(uz))

        wall0 = _time.perf_counter()
        solver.run_pipeline(callback=_callback)
        wall_total += _time.perf_counter() - wall0

        # ---- Profile and error at the final step (t = T = target) ---- #
        z_vals, p_raw = _extract_pressure_line(
            solver, x=0.5, y=0.5, n_points=n_probe
        )
        p_ana = terzaghi_analytical(z_vals, T, H, cv, p_init, n_terms=500)
        p_fem = apply_sign_convention(z_vals, p_raw, p_ana, H)
        err = relative_l2_error(z_vals, p_fem, p_ana)
        l2_by_time[f"Tv={tv:g}"] = err
        profile_records.append(
            {
                "step": steps_per_target,
                "t": T,
                "Tv_target": tv,
                "Tv_actual": tv,
                "z": z_vals.tolist(),
                "p_fem": p_fem.tolist(),
                "p_analytical": p_ana.tolist(),
                "p_fem_norm": (p_fem / p_init).tolist(),
                "p_analytical_norm": (p_ana / p_init).tolist(),
                "l2_relative_error": err,
            }
        )

        if is_longest:
            settlement = {"t": settlement_t, "s_fem": settlement_fem}
            last_solver = solver

    l2_values = [v for v in l2_by_time.values() if np.isfinite(v)]
    l2_aggregate = float(np.mean(l2_values)) if l2_values else float("nan")

    return {
        "nz": nz,
        "h": H / nz,
        "n_elements": [1, 1, nz],
        "element_type": element_type,
        "apply_undrained_ic": apply_ic,
        "steps_per_target": steps_per_target,
        "wall_time_s": wall_total,
        "l2_by_time": l2_by_time,
        "l2_aggregate": l2_aggregate,
        "profiles": profile_records,
        "settlement": settlement,
        "_solver": last_solver,  # stripped before JSON serialization
    }


# ======================================================================
# Plotting (TCC USP/Esalq chart standards)
# ======================================================================


def _style_axes(ax):
    """Apply the TCC chart standards to a matplotlib Axes."""
    ax.grid(False)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_visible(True)
        ax.spines[side].set_linewidth(1.5)
        ax.spines[side].set_color("black")
    ax.tick_params(colors="black", width=1.5)


def _get_pyplot():
    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("WARNING: matplotlib not available — skipping PNG plots.")
        return None
    plt.rcParams.update(
        {
            "font.family": "DejaVu Sans",
            "font.size": 10,
            "axes.labelsize": 11,
            "legend.fontsize": 9,
            "xtick.labelsize": 9,
            "ytick.labelsize": 9,
        }
    )
    return plt


_PALETTE = ["#1b6ca8", "#c2503b", "#3a7d44", "#7b4b94"]


def plot_profiles(case: dict, H: float, outpath: Path) -> bool:
    plt = _get_pyplot()
    if plt is None:
        return False

    fig, ax = plt.subplots(figsize=(5.0, 4.2))
    from matplotlib.lines import Line2D

    handles = []
    for i, rec in enumerate(case["profiles"]):
        color = _PALETTE[i % len(_PALETTE)]
        z_norm = np.asarray(rec["z"]) / H
        ax.plot(
            rec["p_analytical_norm"],
            z_norm,
            "-",
            color=color,
            linewidth=1.6,
        )
        ax.plot(
            rec["p_fem_norm"],
            z_norm,
            "o",
            color=color,
            markersize=4,
            markerfacecolor="none",
            markeredgewidth=1.2,
        )
        handles.append(
            Line2D([], [], color=color, label=f"Tv = {rec['Tv_actual']:.2f}")
        )

    handles.append(Line2D([], [], color="black", linestyle="-", label="Analítica"))
    handles.append(
        Line2D(
            [],
            [],
            color="black",
            linestyle="none",
            marker="o",
            markerfacecolor="none",
            label="FEM",
        )
    )

    ax.set_xlabel("Pressão de poro normalizada p/p₀")
    ax.set_ylabel("Profundidade normalizada z/H")
    ax.legend(handles=handles, frameon=False, loc="best")
    _style_axes(ax)
    fig.savefig(outpath, dpi=300, bbox_inches="tight")
    plt.close(fig)
    return True


def plot_settlement(
    case: dict, mat, H: float, P0: float, cv: float, outpath: Path
) -> bool:
    plt = _get_pyplot()
    if plt is None:
        return False

    t_fem = np.asarray(case["settlement"]["t"])
    s_fem = np.asarray(case["settlement"]["s_fem"])
    Tv_fem = cv * t_fem / H**2

    M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    s_inf = P0 * H / M_oed

    Tv_ana = np.linspace(max(Tv_fem.min() * 0.5, 1e-4), Tv_fem.max(), 400)
    t_ana = Tv_ana * H**2 / cv
    s_ana = settlement_analytical(t_ana, mat, H, P0, cv)

    fig, ax = plt.subplots(figsize=(5.0, 3.8))
    ax.semilogx(Tv_ana, s_ana / s_inf, "-", color=_PALETTE[0], linewidth=1.6,
                label="Analítica")
    markevery = max(1, len(Tv_fem) // 30)
    ax.semilogx(
        Tv_fem,
        s_fem / s_inf,
        "o",
        color=_PALETTE[1],
        markersize=4,
        markerfacecolor="none",
        markeredgewidth=1.2,
        markevery=markevery,
        linestyle="none",
        label="FEM",
    )
    ax.set_xlabel("Tempo adimensional Tv")
    ax.set_ylabel("Assentamento normalizado s/s∞")
    ax.legend(frameon=False, loc="best")
    _style_axes(ax)
    fig.savefig(outpath, dpi=300, bbox_inches="tight")
    plt.close(fig)
    return True


def plot_convergence(h_vals, l2_vals, rate, outpath: Path) -> bool:
    plt = _get_pyplot()
    if plt is None:
        return False

    h = np.asarray(h_vals, dtype=float)
    e = np.asarray(l2_vals, dtype=float)

    fig, ax = plt.subplots(figsize=(4.6, 3.8))
    # Fitted power law
    coeffs = np.polyfit(np.log(h), np.log(e), 1)
    h_fit = np.linspace(h.min(), h.max(), 100)
    e_fit = np.exp(coeffs[1]) * h_fit ** coeffs[0]
    ax.loglog(
        h_fit,
        e_fit,
        "-",
        color="#9a9a9a",
        linewidth=1.4,
        label=f"Ajuste (taxa ≈ {rate:.2f})",
    )
    ax.loglog(
        h,
        e,
        "o",
        color=_PALETTE[0],
        markersize=5,
        markerfacecolor="none",
        markeredgewidth=1.4,
        linestyle="none",
        label="FEM",
    )
    ax.set_xlabel("Tamanho do elemento h (m)")
    ax.set_ylabel("Erro L2 relativo")

    # Clean ticks: label exactly the computed mesh sizes
    from matplotlib import ticker as mticker

    ax.set_xticks(h)
    ax.set_xticklabels([f"{v:.3g}" for v in h])
    ax.xaxis.set_minor_locator(mticker.NullLocator())

    ax.legend(frameon=False, loc="best")
    _style_axes(ax)
    fig.savefig(outpath, dpi=300, bbox_inches="tight")
    plt.close(fig)
    return True


# ======================================================================
# Benchmark orchestration
# ======================================================================


def _find_repo_root() -> Path:
    """Locate the repository root (contains docker-compose.yml / .git)."""
    start = Path(__file__).resolve().parent
    for candidate in (start, *start.parents):
        if (candidate / "docker-compose.yml").exists() or (candidate / ".git").exists():
            return candidate
    return Path.cwd()


def run_benchmark(mode: str, output_dir: Path | None = None) -> dict:
    """Run the full Terzaghi benchmark and write standardized outputs."""
    mat = BEREA_SANDSTONE
    H = 1.0
    P0 = 1.0e6
    element_type = "tet4"

    cv = compute_cv(mat)
    p_init = compute_initial_pressure(mat, P0)

    tv_targets = [0.05, 0.1, 0.3, 0.7]

    if mode == "full":
        nz_list = [4, 8, 16, 32]
        steps_per_target = 100
    else:  # quick
        nz_list = [4, 8]
        steps_per_target = 50

    if output_dir is None:
        output_dir = _find_repo_root() / "resultados" / "terzaghi"
    output_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 70)
    print("TERZAGHI BENCHMARK — Berea Sandstone")
    print("=" * 70)
    print(f"  mode        : {mode}")
    print(f"  cv          : {cv:.4e} m^2/s")
    print(f"  p_init      : {p_init:.4e} Pa (p_init/P0 = {p_init / P0:.4f})")
    print(f"  Tv targets  : {tv_targets} (uma simulacao dedicada por alvo)")
    print(f"  steps/alvo  : {steps_per_target}")
    print(f"  meshes nz   : {nz_list}")
    print(f"  output      : {output_dir}")

    # ---- Convergence study -------------------------------------------- #
    cases: list[dict] = []
    for nz in nz_list:
        print(f"\n--- Running nz={nz} ---")
        case = run_case(
            mat, nz, tv_targets, steps_per_target, P0, H,
            apply_ic=True, element_type=element_type,
        )
        print(
            f"    nz={nz:3d}  L2_aggregate = {case['l2_aggregate']:.6e} "
            f"({case['l2_aggregate'] * 100:.4f}%)  wall={case['wall_time_s']:.2f}s"
        )
        cases.append(case)

    # ---- Convergence rate --------------------------------------------- #
    h_vals = [c["h"] for c in cases]
    l2_vals = [c["l2_aggregate"] for c in cases]
    finite = [
        (h, e) for h, e in zip(h_vals, l2_vals) if np.isfinite(e) and e > 0
    ]
    if len(finite) >= 2:
        log_h = np.log([f[0] for f in finite])
        log_e = np.log([f[1] for f in finite])
        rate = float(np.polyfit(log_h, log_e, 1)[0])
    else:
        rate = float("nan")
    print(f"\n  Fitted convergence rate: {rate:.3f}")

    finest = cases[-1]
    pass_2pct = bool(np.isfinite(finest["l2_aggregate"]) and finest["l2_aggregate"] < 0.02)

    # ---- XDMF export of the finest case -------------------------------- #
    xdmf_dir = output_dir / "xdmf"
    xdmf_dir.mkdir(parents=True, exist_ok=True)
    xdmf_written = False
    try:
        finest["_solver"].export_results(str(xdmf_dir / "terzaghi"))
        xdmf_written = True
    except Exception as exc:  # noqa: BLE001
        print(f"WARNING: XDMF export failed: {exc}")

    # ---- Plots ---------------------------------------------------------- #
    plots_written = {
        "perfil_pressao.png": plot_profiles(
            finest, H, output_dir / "perfil_pressao.png"
        ),
        "assentamento.png": plot_settlement(
            finest, mat, H, P0, cv, output_dir / "assentamento.png"
        ),
        "convergencia.png": (
            plot_convergence(h_vals, l2_vals, rate, output_dir / "convergencia.png")
            if len(finite) >= 2
            else False
        ),
    }

    # ---- Curve JSONs ---------------------------------------------------- #
    with open(output_dir / "curves_profiles.json", "w") as fh:
        json.dump(
            {
                "case": "terzaghi",
                "mesh_nz": finest["nz"],
                "p_init": p_init,
                "profiles": finest["profiles"],
            },
            fh,
        )

    t_fem = np.asarray(finest["settlement"]["t"])
    M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    s_inf = P0 * H / M_oed
    s_ana = settlement_analytical(t_fem, mat, H, P0, cv)
    with open(output_dir / "curves_settlement.json", "w") as fh:
        json.dump(
            {
                "case": "terzaghi",
                "mesh_nz": finest["nz"],
                "s_inf": s_inf,
                "t": finest["settlement"]["t"],
                "Tv": (cv * t_fem / H**2).tolist(),
                "s_fem": finest["settlement"]["s_fem"],
                "s_analytical": s_ana.tolist(),
            },
            fh,
        )

    with open(output_dir / "curves_convergence.json", "w") as fh:
        json.dump(
            {
                "case": "terzaghi",
                "h": h_vals,
                "nz": nz_list,
                "l2_aggregate": l2_vals,
                "fitted_rate": rate,
            },
            fh,
        )

    # ---- summary.json ---------------------------------------------------- #
    def _strip(case: dict) -> dict:
        out = {k: v for k, v in case.items() if not k.startswith("_")}
        out.pop("profiles", None)
        out.pop("settlement", None)
        return out

    summary = {
        "case": "terzaghi",
        "mode": mode,
        "material": "Berea Sandstone",
        "parameters": {
            "E": mat.E,
            "nu": mat.nu,
            "k": mat.k,
            "alpha": mat.alpha,
            "phi": mat.phi,
            "mu_f": mat.mu_f,
            "K_f": mat.K_f,
            "K_s": mat.K_s,
            "H": H,
            "P0": P0,
            "cv": cv,
            "p_init": p_init,
            "Tv_targets": tv_targets,
            "steps_per_target": steps_per_target,
            "element_type": element_type,
        },
        "meshes": [_strip(c) for c in cases],
        "convergence": {
            "h": h_vals,
            "nz": nz_list,
            "l2_aggregate": l2_vals,
            "fitted_rate": rate,
        },
        "discretization_notes": {
            "per_target_runs": (
                "cada alvo Tv roda uma simulacao dedicada desde t=0 com "
                "steps_per_target passos uniformes de Euler implicito; "
                "um unico run com dt compartilhado colocaria Tv=0.05 no "
                "2o passo e o erro temporal dominaria o espacial"
            ),
            "undrained_ic": (
                "a condicao inicial nao-drenada e identicamente neutra "
                "nesta formulacao monolitica (o estado anterior entra no "
                "RHS apenas via (1/M)p_n + alpha*div(u_n), que e zero "
                "tanto no estado zero quanto no nao-drenado consistente) "
                "- verificado numericamente: resultados bit-identicos"
            ),
            "historical_reference_l2": 0.0122,
        },
        "wall_time_total_s": sum(c["wall_time_s"] for c in cases),
        "pass_2pct": pass_2pct,
        "outputs": {
            "xdmf": xdmf_written,
            "plots": plots_written,
        },
    }

    with open(output_dir / "summary.json", "w") as fh:
        json.dump(summary, fh, indent=2, default=str)

    print("\n" + "=" * 70)
    print("TERZAGHI BENCHMARK SUMMARY")
    print("=" * 70)
    for c in cases:
        print(
            f"  nz={c['nz']:3d}  L2 = {c['l2_aggregate']:.6e} "
            f"({c['l2_aggregate'] * 100:.4f}%)"
        )
    print(f"  Convergence rate : {rate:.3f}")
    print(f"  PASS (<2%)       : {'YES' if pass_2pct else 'NO'}")
    print(f"  Outputs in       : {output_dir}")

    return summary


# ======================================================================
# Pure-numpy self-test (no DOLFINx required)
# ======================================================================


def self_test() -> int:
    """Verify the analytical solution against known Terzaghi properties."""
    print("=" * 70)
    print("TERZAGHI ANALYTICAL SELF-TEST (pure numpy)")
    print("=" * 70)

    mat = BEREA_SANDSTONE
    H, P0 = 1.0, 1.0e6
    cv = compute_cv(mat)
    p_init = compute_initial_pressure(mat, P0)

    failures = 0

    def _check(name, condition, detail=""):
        nonlocal failures
        status = "PASS" if condition else "FAIL"
        if not condition:
            failures += 1
        print(f"  [{status}] {name}  {detail}")

    # 1. Derived Berea parameters are physical
    _check(
        "cv > 0 (Berea Sandstone)",
        cv > 0,
        f"cv = {cv:.6e} m^2/s",
    )
    _check(
        "0 < p_init < P0 (Skempton-like undrained response)",
        0.0 < p_init < P0,
        f"p_init = {p_init:.6e} Pa (p_init/P0 = {p_init / P0:.4f})",
    )

    # 2. Drained boundary: p(z=0, t) = 0 for all t
    z = np.linspace(0.0, H, 101)
    p_t = terzaghi_analytical(z, 0.1 * H**2 / cv, H, cv, p_init, n_terms=500)
    _check(
        "p(z=0, t) = 0 (drained boundary)",
        abs(p_t[0]) < 1e-12 * p_init,
        f"p(0) = {p_t[0]:.3e} Pa",
    )

    # 3. Initial condition recovered: p(interior, t->0) -> p_init
    p_0 = terzaghi_analytical(
        np.array([0.5 * H]), 1e-9 * H**2 / cv, H, cv, p_init, n_terms=5000
    )[0]
    _check(
        "p(H/2, t->0) -> p_init",
        abs(p_0 - p_init) / p_init < 1e-2,
        f"p = {p_0:.6e} vs p_init = {p_init:.6e} "
        f"(rel dev {abs(p_0 - p_init) / p_init:.2e})",
    )

    # 4. Impermeable top: dp/dz(z=H) ~ 0
    t_mid = 0.3 * H**2 / cv
    z_top = np.array([H - 1e-6, H])
    p_top = terzaghi_analytical(z_top, t_mid, H, cv, p_init, n_terms=500)
    dpdz_top = (p_top[1] - p_top[0]) / 1e-6
    dpdz_scale = p_init / H
    _check(
        "dp/dz(z=H) ~ 0 (impermeable top)",
        abs(dpdz_top) < 1e-4 * dpdz_scale,
        f"dp/dz = {dpdz_top:.3e} Pa/m (scale {dpdz_scale:.3e})",
    )

    # 5. Monotonic decay in time at fixed z
    times = np.array([0.05, 0.1, 0.3, 0.7]) * H**2 / cv
    p_series = [
        terzaghi_analytical(np.array([H]), t, H, cv, p_init, n_terms=500)[0]
        for t in times
    ]
    _check(
        "p(H, t) monotonically decays",
        all(p_series[i] > p_series[i + 1] for i in range(len(p_series) - 1)),
        f"p(H, Tv=0.05..0.7) = {[f'{p:.4e}' for p in p_series]}",
    )

    # 6. Classic milestone: U(Tv=0.197) ~ 0.50
    U_197 = float(degree_of_consolidation(0.197, n_terms=500))
    _check(
        "U(Tv=0.197) ~ 0.50 (classic Terzaghi milestone)",
        abs(U_197 - 0.5) < 5e-3,
        f"U = {U_197:.5f}",
    )

    # 7. Consistency: 1 - mean(p)/p_init == U(Tv) (trapezoid integration)
    Tv_c = 0.3
    t_c = Tv_c * H**2 / cv
    z_f = np.linspace(0.0, H, 2001)
    p_f = terzaghi_analytical(z_f, t_c, H, cv, p_init, n_terms=1000)
    U_int = 1.0 - np.trapezoid(p_f, z_f) / (p_init * H)
    U_ser = float(degree_of_consolidation(Tv_c, n_terms=1000))
    _check(
        "1 - mean(p)/p_init == U(Tv) (series vs trapezoid)",
        abs(U_int - U_ser) < 5e-4,
        f"integral {U_int:.6f} vs series {U_ser:.6f}",
    )

    # 8. Settlement limits: s(0) = s_0 (undrained), s(inf) = s_inf (drained)
    M_oed = mat.lame_lambda + 2.0 * mat.lame_mu
    M_u = M_oed + mat.alpha**2 * mat.biot_modulus
    s0_expected = P0 * H / M_u
    s_inf_expected = P0 * H / M_oed
    s_start = float(settlement_analytical(0.0, mat, H, P0, cv, n_terms=2000))
    s_end = float(
        settlement_analytical(100.0 * H**2 / cv, mat, H, P0, cv)
    )
    _check(
        "s(0) = P0*H/M_u (undrained settlement)",
        abs(s_start - s0_expected) / s0_expected < 1e-3,
        f"s(0) = {s_start:.6e} vs {s0_expected:.6e}",
    )
    _check(
        "s(inf) = P0*H/M_oed (drained settlement)",
        abs(s_end - s_inf_expected) / s_inf_expected < 1e-6,
        f"s(inf) = {s_end:.6e} vs {s_inf_expected:.6e}",
    )

    print("-" * 70)
    print(f"  Result: {'ALL PASSED' if failures == 0 else f'{failures} FAILURE(S)'}")
    return 0 if failures == 0 else 1


# ======================================================================
# CLI
# ======================================================================


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Terzaghi 1-D consolidation benchmark (BiotSolver vs analytical)."
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--quick",
        action="store_true",
        help="Coarse meshes (nz=4,8) and few time steps.",
    )
    group.add_argument(
        "--full",
        action="store_true",
        help="Convergence study with nz=4,8,16,32.",
    )
    group.add_argument(
        "--self-test",
        action="store_true",
        help="Run the pure-numpy analytical self-test (no DOLFINx needed).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Output directory (default: <repo_root>/resultados/terzaghi).",
    )
    args = parser.parse_args(argv)

    if args.self_test:
        return self_test()

    mode = "full" if args.full else "quick"
    summary = run_benchmark(mode, output_dir=args.output_dir)
    return 0 if summary["pass_2pct"] else 1


if __name__ == "__main__":
    sys.exit(main())
