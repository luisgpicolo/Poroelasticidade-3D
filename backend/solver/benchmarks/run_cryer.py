"""
Cryer benchmark runner: CryerBiotSolver (FEM) vs analytical solution.

Requires dolfinx (and gmsh) — run inside the dolfinx/dolfinx:v0.9.0
container, e.g.:

    docker run --rm -v "$(pwd)":/repo -w /repo dolfinx/dolfinx:v0.9.0 \
        python3 backend/solver/benchmarks/run_cryer.py --quick

Problem: sphere of Berea Sandstone (solver/presets.py), radius R = 0.5 m,
suddenly loaded by a uniform surface compression P0 = 1 MPa with a fully
drained surface.  Modelled as one octant (x, y, z >= 0) with symmetry
BCs; unstructured gmsh tetrahedra, Taylor-Hood P2-P1.

The KEY physics is the Mandel-Cryer effect: the pore pressure at the
sphere CENTER rises above its undrained initial value p0 = B*P0 (peak
~1.12 p0 at c*t/R^2 ~ 0.039 for Berea) before decaying — a purely 3-D
coupled poroelastic phenomenon that no uncoupled diffusion theory
reproduces.

Time stepping: four chained stages with uniform dt each (geometrically
growing dt: small early, where the undrained-to-drained transient
dominates the backward-Euler error), staying on the fixed-dt BiotSolver
contract via the restart mechanism of CryerBiotSolver.  Stage boundaries
and dt are chosen so every target dimensionless time c*t/R^2 in
{0.02, 0.05, 0.1, 0.2, 0.5} lands exactly on a time step, and so that the
time-discretization component of the center-curve L2 error alone (modal
backward-Euler analysis) is ~0.7% (--quick) / ~0.35% (--full), leaving
margin within the 2% criterion for the spatial error.

Outputs (in --output-dir, default resultados/cryer/ relative to the CWD):
  - summary.json                 parameters, meshes, L2 errors, PASS/FAIL
  - curva_pressao_central.json   p_c(t)/p0 curve, FEM vs analytical
  - curvas_perfis_radiais.json   p(r) profiles at the target times
  - pico_mandel_cryer.png        KEY PLOT: non-monotonic p_c(t)/p0 peak
  - perfil_radial.png            radial profiles (FEM markers, analytical
                                 lines)
  - convergencia_malha.png       mesh convergence (--full only)
  - xdmf/                        mesh + final displacement/pressure fields

PASS criterion (finest mesh): relative L2 error of the center-pressure
curve over time (trapezoid rule on the LINEAR dimensionless-time axis
over the full FEM history — documented in summary.json) < 2% AND the
aggregate relative L2 error of the radial profiles (trapezoid along the
octant diagonal, drained surface point excluded, mean over the target
times — the same convention as the Terzaghi/Mandel validations) < 2%.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time as _time
from pathlib import Path

import numpy as np

# Make `solver.*` importable when executed as a script from the repo root
_BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from solver.benchmarks.cryer_analytical import CryerAnalytical  # noqa: E402
from solver.benchmarks.cryer_fem import CryerBiotSolver  # noqa: E402
from solver.benchmarks.cryer_mesh import (  # noqa: E402
    build_octant_mesh,
    check_octant_surface_areas,
)
from solver.presets import BEREA_SANDSTONE  # noqa: E402

try:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.lines import Line2D

    HAVE_MPL = True
except ImportError:  # pragma: no cover - plotting is optional
    HAVE_MPL = False

_trapezoid = getattr(np, "trapezoid", None) or np.trapz

# ---------------------------------------------------------------------- #
# Benchmark configuration
# ---------------------------------------------------------------------- #

RADIUS = 0.5          # sphere radius R (m)
P0_LOAD = 1.0e6       # surface compression (Pa)
N_ROOTS = 2000
N_PROFILE_POINTS = 81

TV_TARGETS = [0.02, 0.05, 0.1, 0.2, 0.5]  # c*t/R^2 for the radial profiles

# Stages: (duration in units of R^2/c, number of uniform steps) — dt grows
# geometrically between stages (x2, x2, x2.5). Chosen so all TV_TARGETS
# land exactly on step boundaries and the backward-Euler error stays well
# below the 2% criterion (see module docstring).
STAGES_QUICK = [(0.01, 20), (0.04, 40), (0.15, 75), (0.80, 160)]
STAGES_FULL = [(0.01, 40), (0.04, 80), (0.15, 150), (0.80, 320)]

# Characteristic mesh sizes h (m)
H_QUICK = [RADIUS / 5.0]
H_FULL = [RADIUS / 4.0, RADIUS / 6.0, RADIUS / 8.0]

L2_CRITERION = 0.02


# ---------------------------------------------------------------------- #
# Plot style (TCC USP/Esalq conventions)
# ---------------------------------------------------------------------- #

def _setup_mpl() -> None:
    plt.rcParams.update(
        {
            "font.family": "DejaVu Sans",
            "font.size": 10,
            "axes.titlesize": 10,
            "axes.labelsize": 11,
            "legend.fontsize": 9,
            "xtick.labelsize": 10,
            "ytick.labelsize": 10,
            "axes.grid": False,
        }
    )


def _style_axes(ax) -> None:
    """No gridlines, no top/right spines, solid black 1.5 pt axes."""
    ax.grid(False)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_visible(True)
        ax.spines[side].set_linewidth(1.5)
        ax.spines[side].set_color("black")
    ax.tick_params(width=1.5, color="black")


def _save_fig(fig, path: str) -> None:
    fig.savefig(path, dpi=300, bbox_inches="tight")
    plt.close(fig)
    print(f"  Figure saved: {path}")


# ---------------------------------------------------------------------- #
# FEM case runner
# ---------------------------------------------------------------------- #

def run_mesh_case(
    material,
    model: CryerAnalytical,
    h: float,
    stages: list[tuple[float, int]],
) -> dict:
    """Run the staged Cryer simulation for one mesh size h.

    Returns a dict with the p_c(t) history, radial profiles at the target
    times, L2 errors, wall time and the final solver instance.
    """
    R = model.R
    tc = model.char_time
    p0 = model.p0

    # Probe line along the octant DIAGONAL (1,1,1)/sqrt(3): interior of
    # the octant (the axes are edges of the domain, where point-in-cell
    # collision is fragile). Points very near the faceted curved surface
    # may fall outside the discrete mesh -> NaN, masked out of the L2.
    r_line = np.linspace(0.0, R, N_PROFILE_POINTS)
    diag = np.array([1.0, 1.0, 1.0]) / np.sqrt(3.0)
    line_points = np.outer(r_line, diag)

    print(f"\n=== Building octant mesh: R = {R} m, h = {h:.4f} m ===")
    mesh_data = build_octant_mesh(R=R, h=h)
    areas = check_octant_surface_areas(mesh_data[0], mesh_data[2], R)
    print(
        "  Facet-tag areas OK: curved "
        f"{areas[1]:.6f} m^2 (exact {0.5 * np.pi * R**2:.6f}), planes "
        f"{areas[2]:.6f}/{areas[3]:.6f}/{areas[4]:.6f} m^2 "
        f"(exact {0.25 * np.pi * R**2:.6f})"
    )

    tv_hist: list[float] = []
    pc_hist: list[float] = []
    profiles_fem: dict[float, np.ndarray] = {}

    restart_state = None
    t_offset = 0.0
    wall_total = 0.0
    solver = None
    ndofs = None
    n_cells = mesh_data[0].topology.index_map(3).size_global

    for stage_idx, (dtv, nsteps) in enumerate(stages, start=1):
        T_stage = dtv * tc
        dt = T_stage / nsteps
        params = {
            "material": material,
            "geometry": {"lx": R, "ly": R, "lz": R, "R": R},
            "mesh": {"element_type": "tet4 (gmsh octant)", "n_elements": None},
            "time": {"T": T_stage, "num_steps": nsteps, "dt": dt},
            "loading": {"P0": P0_LOAD},
            "cryer": {
                "model": model,
                "h": h,
                "mesh_data": mesh_data,
                "t_offset": t_offset,
                "restart_state": restart_state,
            },
        }
        solver = CryerBiotSolver(params)

        print(
            f"\n--- h = {h:.4f} m | stage {stage_idx}/{len(stages)}: "
            f"Tv in [{t_offset / tc:.3f}, {(t_offset + T_stage) / tc:.3f}], "
            f"{nsteps} steps, dt = {dt:.4e} s ---"
        )
        t0 = _time.perf_counter()
        results = solver.run_pipeline()
        wall_total += _time.perf_counter() - t0

        if ndofs is None:
            ndofs = int(
                solver.W.dofmap.index_map.size_global
                * solver.W.dofmap.index_map_bs
            )

        # p_c(t) history: center evaluated by bb_tree point evaluation
        for r in results:
            tv_hist.append((t_offset + r["time"]) / tc)
            pc_hist.append(solver.eval_pressure_center(r["p"]))

        # Contract check (first stage only): the undrained initial
        # condition must be active, so after the first small step the
        # center pressure is still ~ p0 = B*P0.
        if stage_idx == 1:
            ratio = pc_hist[0] / p0
            if abs(ratio - 1.0) > 0.05:
                raise RuntimeError(
                    f"Center pressure after the first step is {ratio:.3f} "
                    "* p0 (expected ~1) — is the set_initial_conditions "
                    "contract implemented/called in run_pipeline()?"
                )

        # Radial profiles at the target times inside this stage
        for tv_t in TV_TARGETS:
            t_target = tv_t * tc
            if t_target <= t_offset + 1e-12 * tc:
                continue
            if t_target > t_offset + T_stage + 1e-9 * tc:
                continue
            k = int(round((t_target - t_offset) / dt))
            if k < 1 or k > nsteps:
                continue
            if abs(t_offset + k * dt - t_target) > 1e-6 * tc:
                raise RuntimeError(
                    f"Target Tv={tv_t} does not land on a time step "
                    f"(stage {stage_idx}); adjust the staging."
                )
            profiles_fem[tv_t] = solver.eval_pressure_at_points(
                line_points, results[k - 1]["p"]
            )

        # Chain the next stage from the final state of this one
        restart_state = solver.wh.x.array.copy()
        t_offset += T_stage

    # Consistency check: stored per-step arrays vs a fresh collapse of wh
    p_fresh = solver.wh.sub(1).collapse().x.array
    max_dev = float(np.max(np.abs(p_fresh - results[-1]["p"])))
    if max_dev > 1e-9 * p0:
        raise RuntimeError(
            f"Stored pressure arrays inconsistent with collapsed space "
            f"(max dev {max_dev:.3e} Pa) — collapse ordering changed?"
        )

    missing = [tv for tv in TV_TARGETS if tv not in profiles_fem]
    if missing:
        raise RuntimeError(f"Profiles missing for Tv targets: {missing}")

    tv_hist_arr = np.asarray(tv_hist)
    pc_hist_arr = np.asarray(pc_hist)

    # ---- L2 error of the center curve over time ------------------------ #
    # Trapezoid rule on the LINEAR Tv axis over the full FEM history
    # (documented in summary.json).
    pc_ana_hist = model.pressure_center(tv_hist_arr * tc)
    num = np.sqrt(_trapezoid((pc_hist_arr - pc_ana_hist) ** 2, tv_hist_arr))
    den = np.sqrt(_trapezoid(pc_ana_hist**2, tv_hist_arr))
    l2_center = float(num / den) if den > 1e-30 else float(num)

    # ---- L2 errors of the radial profiles (Terzaghi/Mandel convention: - #
    # ---- relative L2 via trapezoid, drained boundary point excluded) --- #
    l2_radial_per_time: dict[float, float] = {}
    for tv_t in TV_TARGETS:
        p_fem = profiles_fem[tv_t]
        p_ana = model.pressure_radial(r_line, tv_t * tc)
        mask = (r_line < R - 1e-10) & ~np.isnan(p_fem)
        num = np.sqrt(
            _trapezoid((p_fem[mask] - p_ana[mask]) ** 2, r_line[mask])
        )
        den = np.sqrt(_trapezoid(p_ana[mask] ** 2, r_line[mask]))
        l2_radial_per_time[tv_t] = float(num / den) if den > 1e-30 else float(num)

    l2_radial_aggregate = float(np.mean(list(l2_radial_per_time.values())))

    # FEM peak (Mandel-Cryer effect as captured by the FEM)
    i_pk = int(np.argmax(pc_hist_arr))

    return {
        "h": float(h),
        "n_cells": int(n_cells),
        "ndofs": ndofs,
        "r_line": r_line,
        "profiles_fem": profiles_fem,
        "tv_hist": tv_hist_arr,
        "pc_hist": pc_hist_arr,
        "l2_center": l2_center,
        "l2_radial_per_time": l2_radial_per_time,
        "l2_radial_aggregate": l2_radial_aggregate,
        "peak_fem": float(pc_hist_arr[i_pk] / p0),
        "tv_peak_fem": float(tv_hist_arr[i_pk]),
        "wall_time_s": wall_total,
        "solver": solver,
    }


# ---------------------------------------------------------------------- #
# Plots
# ---------------------------------------------------------------------- #

def plot_mandel_cryer(case: dict, model: CryerAnalytical, outdir: str) -> None:
    """Key TCC plot: non-monotonic p_c(t)/p0 (Mandel-Cryer effect, 3-D)."""
    p0 = model.p0
    tv_hist = case["tv_hist"]
    pc_hist = case["pc_hist"] / p0

    tv_dense = np.logspace(np.log10(tv_hist[0]), np.log10(tv_hist[-1]), 400)
    pc_ana = model.pressure_center(tv_dense * model.char_time) / p0

    # Log-spaced subsample of the FEM history for readable markers
    targets = np.logspace(np.log10(tv_hist[0]), np.log10(tv_hist[-1]), 36)
    idx = np.unique(np.searchsorted(tv_hist, targets).clip(0, len(tv_hist) - 1))

    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    ax.axhline(1.0, color="gray", lw=0.8, ls="--")
    ax.semilogx(tv_dense, pc_ana, "-", color="#1a5276", lw=1.6,
                label="Analítica")
    ax.semilogx(
        tv_hist[idx], pc_hist[idx], "o", color="#c0392b", ms=4.5,
        linestyle="none", label="MEF",
    )
    ax.set_xlabel("Tempo adimensional $c\\,t/R^2$")
    ax.set_ylabel("Pressão de poro normalizada $p_c/p_0$")
    ax.set_ylim(0.0, 1.15 * float(max(pc_ana.max(), pc_hist.max())))
    ax.legend(frameon=False, loc="lower left")
    _style_axes(ax)
    _save_fig(fig, os.path.join(outdir, "pico_mandel_cryer.png"))


def plot_radial_profiles(case: dict, model: CryerAnalytical, outdir: str) -> None:
    p0 = model.p0
    r_line = case["r_line"]
    r_dense = np.linspace(0.0, model.R, 241)

    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    try:
        cmap = matplotlib.colormaps["viridis"]  # matplotlib >= 3.5
    except (AttributeError, TypeError):  # pragma: no cover - old matplotlib
        cmap = plt.get_cmap("viridis")
    colors = [cmap(v) for v in np.linspace(0.05, 0.85, len(TV_TARGETS))]

    for tv_t, color in zip(TV_TARGETS, colors):
        p_ana = model.pressure_radial(r_dense, tv_t * model.char_time) / p0
        ax.plot(r_dense / model.R, p_ana, "-", color=color, lw=1.4)
        p_fem = case["profiles_fem"][tv_t] / p0
        ok = ~np.isnan(p_fem)
        ax.plot(
            r_line[ok] / model.R,
            p_fem[ok],
            "o",
            color=color,
            ms=4,
            markevery=4,
            linestyle="none",
        )

    handles = [
        Line2D([], [], color=c, lw=1.4, label=f"$c\\,t/R^2$ = {tv:g}")
        for tv, c in zip(TV_TARGETS, colors)
    ]
    handles += [
        Line2D([], [], color="black", lw=1.4, label="Analítica"),
        Line2D(
            [], [], color="black", marker="o", ms=4, linestyle="none",
            label="MEF",
        ),
    ]
    ax.legend(handles=handles, frameon=False, ncol=2)
    ax.set_xlabel("Posição radial normalizada $r/R$")
    ax.set_ylabel("Pressão de poro normalizada $p/p_0$")
    ax.set_xlim(0.0, 1.0)
    ax.set_ylim(bottom=0.0)
    _style_axes(ax)
    _save_fig(fig, os.path.join(outdir, "perfil_radial.png"))


def plot_convergence(cases: list[dict], outdir: str) -> None:
    h_vals = [c["h"] for c in cases]
    err_c = [c["l2_center"] for c in cases]
    err_r = [c["l2_radial_aggregate"] for c in cases]

    fig, ax = plt.subplots(figsize=(5.2, 4.0))
    ax.loglog(h_vals, err_c, "o-", color="#1a5276", lw=1.4, ms=5,
              label="Curva central $p_c(t)$")
    ax.loglog(h_vals, err_r, "s-", color="#c0392b", lw=1.4, ms=5,
              label="Perfis radiais")
    ax.axhline(
        L2_CRITERION, color="gray", lw=0.8, ls="--", label="Critério 2%"
    )
    ax.set_xlabel("Tamanho característico da malha $h$ (m)")
    ax.set_ylabel("Erro $L_2$ relativo")
    ax.legend(frameon=False)
    _style_axes(ax)
    _save_fig(fig, os.path.join(outdir, "convergencia_malha.png"))


# ---------------------------------------------------------------------- #
# XDMF export (with a P1 fallback for older XDMF writers)
# ---------------------------------------------------------------------- #

def export_xdmf_safe(solver, base: str) -> None:
    try:
        solver.export_results(base)
    except Exception as exc:  # pragma: no cover - io backend dependent
        print(
            f"WARNING: export_results failed ({exc}); writing "
            "P1-interpolated fields instead."
        )
        from dolfinx import fem, io

        u_sub = solver.wh.sub(0).collapse()
        p_sub = solver.wh.sub(1).collapse()
        V1 = fem.functionspace(solver.domain, ("Lagrange", 1, (3,)))
        u1 = fem.Function(V1, name="displacement")
        u1.interpolate(u_sub)
        p_sub.name = "pressure"
        with io.XDMFFile(solver.comm, f"{base}_displacement_p1.xdmf", "w") as xf:
            xf.write_mesh(solver.domain)
            xf.write_function(u1)
        with io.XDMFFile(solver.comm, f"{base}_pressure.xdmf", "w") as xf:
            xf.write_mesh(solver.domain)
            xf.write_function(p_sub)


# ---------------------------------------------------------------------- #
# Main
# ---------------------------------------------------------------------- #

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Cryer benchmark: FEM (BiotSolver) vs analytical."
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--quick", action="store_true",
        help="single coarse mesh, reduced number of steps (default)",
    )
    mode.add_argument(
        "--full", action="store_true",
        help="convergence study with 3 mesh resolutions and finer time "
        "stepping",
    )
    parser.add_argument(
        "--output-dir", default=os.path.join("resultados", "cryer"),
        help="output directory (default: resultados/cryer, repo root when "
        "run from it)",
    )
    args = parser.parse_args(argv)

    full = bool(args.full)
    stages = STAGES_FULL if full else STAGES_QUICK
    h_list = H_FULL if full else H_QUICK

    outdir = args.output_dir
    os.makedirs(outdir, exist_ok=True)
    os.makedirs(os.path.join(outdir, "xdmf"), exist_ok=True)

    material = BEREA_SANDSTONE
    model = CryerAnalytical.from_material(
        material, R=RADIUS, P0=P0_LOAD, n_roots=N_ROOTS
    )

    print("=" * 70)
    print("CRYER BENCHMARK — FEM (BiotSolver) vs analytical (3-D sphere)")
    print("=" * 70)
    print(model.summary())
    print(f"\nMode: {'FULL' if full else 'QUICK'}   mesh sizes h: {h_list}")
    print(f"Stages (Tv duration, steps): {stages}")
    print(f"Tv targets (radial profiles): {TV_TARGETS}")

    # Analytical peak (Mandel-Cryer effect)
    tv_dense = np.logspace(-4, 0, 4000)
    pc_dense = model.pressure_center(tv_dense * model.char_time) / model.p0
    i_pk = int(np.argmax(pc_dense))
    peak_ana = float(pc_dense[i_pk])
    tv_peak_ana = float(tv_dense[i_pk])
    print(
        f"Analytical Mandel-Cryer peak: p_c/p0 = {peak_ana:.4f} "
        f"at c*t/R^2 = {tv_peak_ana:.4f}"
    )

    wall0 = _time.perf_counter()
    cases = []
    for h in h_list:
        case = run_mesh_case(material, model, h, stages)
        cases.append(case)
        print(
            f"\n  Mesh h = {h:.4f} m: {case['n_cells']} cells, "
            f"{case['ndofs']} DOFs, wall {case['wall_time_s']:.1f} s"
        )
        print(
            f"    center-curve L2_rel = {case['l2_center']:.4e} "
            f"({case['l2_center'] * 100:.3f}%)"
        )
        for tv_t, err in case["l2_radial_per_time"].items():
            print(f"    Tv = {tv_t:<5g}  radial L2_rel = {err:.4e} "
                  f"({err * 100:.3f}%)")
        print(
            f"    aggregate radial L2_rel = "
            f"{case['l2_radial_aggregate']:.4e} "
            f"({case['l2_radial_aggregate'] * 100:.3f}%)"
        )
        print(
            f"    FEM peak p_c/p0 = {case['peak_fem']:.4f} at "
            f"Tv = {case['tv_peak_fem']:.4f} (analytical {peak_ana:.4f} "
            f"at {tv_peak_ana:.4f})"
        )

    finest = cases[-1]
    passed = (
        finest["l2_center"] < L2_CRITERION
        and finest["l2_radial_aggregate"] < L2_CRITERION
    )
    wall_total = _time.perf_counter() - wall0

    # ---- XDMF export (finest mesh, final state) ------------------------ #
    xdmf_base = os.path.join(
        outdir, "xdmf", f"cryer_h{finest['h']:.4f}".replace(".", "p")
    )
    export_xdmf_safe(finest["solver"], xdmf_base)

    # ---- Curves JSON ----------------------------------------------------- #
    p0 = model.p0
    tv_dense_plot = np.logspace(
        np.log10(finest["tv_hist"][0]), np.log10(finest["tv_hist"][-1]), 400
    )
    center_out = {
        "description": "Center pore pressure p_c(t)/p0 (Mandel-Cryer effect, "
        "3-D sphere)",
        "h": finest["h"],
        "tv_fem": finest["tv_hist"].tolist(),
        "p_fem_over_p0": (finest["pc_hist"] / p0).tolist(),
        "tv_ana": tv_dense_plot.tolist(),
        "p_ana_over_p0": (
            model.pressure_center(tv_dense_plot * model.char_time) / p0
        ).tolist(),
    }
    with open(os.path.join(outdir, "curva_pressao_central.json"), "w") as f:
        json.dump(center_out, f, indent=2)

    profiles_out = {
        "description": "Radial pressure profiles along the octant diagonal "
        "(finest mesh); NaN = probe point outside the faceted sphere",
        "h": finest["h"],
        "r_over_R": (finest["r_line"] / model.R).tolist(),
        "targets": [
            {
                "tv": tv_t,
                "p_fem_over_p0": [
                    None if np.isnan(v) else float(v)
                    for v in finest["profiles_fem"][tv_t] / p0
                ],
                "p_ana_over_p0": (
                    model.pressure_radial(
                        finest["r_line"], tv_t * model.char_time
                    )
                    / p0
                ).tolist(),
            }
            for tv_t in TV_TARGETS
        ],
    }
    with open(os.path.join(outdir, "curvas_perfis_radiais.json"), "w") as f:
        json.dump(profiles_out, f, indent=2)

    # ---- Figures --------------------------------------------------------- #
    if HAVE_MPL:
        _setup_mpl()
        plot_mandel_cryer(finest, model, outdir)
        plot_radial_profiles(finest, model, outdir)
        if len(cases) >= 2:
            plot_convergence(cases, outdir)
    else:
        print("WARNING: matplotlib not available — PNG figures skipped "
              "(pip install matplotlib).")

    # ---- Summary JSON ---------------------------------------------------- #
    mat = material
    summary = {
        "benchmark": "Cryer (3-D consolidation of a sphere, octant model)",
        "mode": "full" if full else "quick",
        "pass_criterion": (
            f"relative L2 of the center-pressure curve < {L2_CRITERION:.0%} "
            f"AND aggregate relative L2 of the radial profiles < "
            f"{L2_CRITERION:.0%}, both on the finest mesh"
        ),
        "pass": bool(passed),
        "material": {
            "name": "Berea Sandstone (solver/presets.py)",
            "E": mat.E, "nu": mat.nu, "k": mat.k, "alpha": mat.alpha,
            "phi": mat.phi, "mu_f": mat.mu_f, "K_f": mat.K_f, "K_s": mat.K_s,
        },
        "derived": {
            "G": model.G,
            "lambda": model.lame_lambda,
            "M": model.M,
            "B_skempton": model.B,
            "nu": model.nu,
            "nu_u": model.nu_u,
            "eta_char_equation": model.eta,
            "c_m2_per_s": model.c,
            "char_time_s": model.char_time,
            "p0_Pa": model.p0,
            "ur_undrained_at_R_m": model.ur_undrained(model.R),
        },
        "mandel_cryer_peak": {
            "analytical_pc_over_p0": peak_ana,
            "analytical_tv": tv_peak_ana,
            "fem_pc_over_p0_finest": finest["peak_fem"],
            "fem_tv_finest": finest["tv_peak_fem"],
        },
        "geometry": {
            "R": model.R,
            "domain": "octant x,y,z >= 0, gmsh unstructured tetrahedra, "
            "symmetry planes at x=0, y=0, z=0",
        },
        "loading": {"P0_Pa": P0_LOAD, "surface": "curved (gmsh tag 1), "
                    "traction -P0*n + p = 0 (drained)"},
        "time_staging_tv": [
            {"duration_tv": s[0], "num_steps": s[1]} for s in stages
        ],
        "tv_targets": TV_TARGETS,
        "n_series_roots": N_ROOTS,
        "meshes": [
            {
                "h": c["h"],
                "n_cells": c["n_cells"],
                "ndofs": c["ndofs"],
                "l2_center": c["l2_center"],
                "l2_radial_per_time": {
                    str(k): v for k, v in c["l2_radial_per_time"].items()
                },
                "l2_radial_aggregate": c["l2_radial_aggregate"],
                "peak_fem_pc_over_p0": c["peak_fem"],
                "pass_2pct": bool(
                    c["l2_center"] < L2_CRITERION
                    and c["l2_radial_aggregate"] < L2_CRITERION
                ),
                "wall_time_s": c["wall_time_s"],
            }
            for c in cases
        ],
        "finest_l2_center": finest["l2_center"],
        "finest_l2_radial_aggregate": finest["l2_radial_aggregate"],
        "total_wall_time_s": wall_total,
        "conventions": {
            "l2_center_curve": "relative L2 via trapezoid rule on the "
            "LINEAR dimensionless-time axis Tv = c*t/R^2 over the full FEM "
            "history (staged dt: fine early, geometric growth)",
            "l2_radial_profiles": "relative L2 via trapezoid rule along the "
            "octant diagonal (81 points, drained surface r=R excluded, NaN "
            "probe points masked), aggregated as the mean over the target "
            "times — same convention as the Terzaghi/Mandel validations",
            "normalization": "p/p0 with p0 = B*P0 (Skempton)",
            "center_evaluation": "bb_tree point evaluation at (0,0,0), the "
            "octant corner vertex (extract_probe_line pattern)",
            "initial_condition": "undrained closed-form response p = B*P0, "
            "u = -P0/(3*K_u)*x imposed in wh_n (set_initial_conditions)",
            "characteristic_equation": "tan(z) = z/(1 - z^2/eta) with the "
            "physically derived eta = 4*G*alpha^2*M/((lambda+2G)*K_u); see "
            "cryer_analytical.py for the documented difference to the "
            "unnormalized helper in tests/validation/"
            "test_cryer_convergence.py",
        },
    }
    with open(os.path.join(outdir, "summary.json"), "w") as f:
        json.dump(summary, f, indent=2)

    print("\n" + "=" * 70)
    print("CRYER BENCHMARK RESULT")
    print("=" * 70)
    print(
        f"  Finest mesh center-curve L2: {finest['l2_center'] * 100:.3f}%"
    )
    print(
        f"  Finest mesh radial aggregate L2: "
        f"{finest['l2_radial_aggregate'] * 100:.3f}%"
    )
    print(f"  Criterion: both < {L2_CRITERION * 100:.0f}%")
    print(f"  PASS: {'YES' if passed else 'NO'}")
    print(f"  Total wall time: {wall_total:.1f} s")
    print(f"  Outputs in: {os.path.abspath(outdir)}")

    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
