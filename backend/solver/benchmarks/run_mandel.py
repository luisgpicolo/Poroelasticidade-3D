"""
Mandel benchmark runner: MandelBiotSolver (FEM) vs analytical solution.

Requires dolfinx — run inside the dolfinx/dolfinx:v0.9.0 container, e.g.:

    docker run --rm -v "$(pwd)":/repo -w /repo dolfinx/dolfinx:v0.9.0 \
        python3 backend/solver/benchmarks/run_mandel.py --quick

Material: Berea Sandstone (solver/presets.py). Between the two available
presets it has the larger undrained/drained Poisson contrast
(nu_u - nu ~ 0.113 vs ~0.042 for Indiana Limestone), which makes the
Mandel-Cryer pressure peak clearly visible (p(0,t)/p0 peaks at ~1.034).

Geometry: quarter domain [0, a] x [0, ly] x [0, b] with a = 1.0 m and
b = 0.5 m (classical 2a x 2b sample with 2:1 aspect ratio). The plate load
F = sigma_0 * a with sigma_0 = 5 MPa mean vertical stress.

Time stepping: three chained stages with uniform dt each (small dt early,
where the initial transient dominates the backward-Euler error), staying on
the fixed-dt BiotSolver contract via the restart mechanism of
MandelBiotSolver. Stage boundaries and dt are chosen so every target
dimensionless time c*t/a^2 in {0.01, 0.05, 0.1, 0.5, 1.0} lands exactly on
a time step.

Outputs (in --output-dir, default resultados/mandel/ relative to the CWD):
  - summary.json               parameters, meshes, L2 errors, PASS/FAIL
  - curvas_perfis.json         p(x) profiles at the target times (finest mesh)
  - curva_pressao_central.json p(0,t)/p0 curve, FEM vs analytical
  - perfil_pressao.png         pressure profiles (FEM markers, analytical lines)
  - pico_mandel_cryer.png      KEY PLOT: non-monotonic p(0,t)/p0 peak
  - convergencia_malha.png     mesh convergence (--full only)
  - xdmf/                      mesh + final displacement/pressure fields

PASS criterion: aggregate relative L2 error (trapezoid rule along the
z ~ 0 line, mean over the target times, same convention as the Terzaghi
validation in data/validation/validate_fem.py) < 2% on the finest mesh.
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

from solver.benchmarks.mandel_analytical import MandelAnalytical  # noqa: E402
from solver.presets import BEREA_SANDSTONE  # noqa: E402

# NOTE: the FEM solver (dolfinx) is imported lazily inside run_mesh_case()
# so this module stays importable on machines without FEniCSx.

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

A_HALFWIDTH = 1.0     # a (m) — drainage direction x
B_HALFHEIGHT = 0.5    # b (m) — loading direction z (2:1 sample)
LY_THICKNESS = 0.1    # artificial plane-strain thickness (m)
SIGMA0 = 5.0e6        # mean vertical stress on the plate (Pa)
N_ROOTS = 400
ELEMENT_TYPE = "tet4"
N_PROFILE_POINTS = 101

TV_TARGETS = [0.01, 0.05, 0.1, 0.5, 1.0]  # c*t/a^2

# Stages: (duration in units of a^2/c, number of uniform steps).
# Chosen so all TV_TARGETS land exactly on step boundaries.
STAGES_QUICK = [(0.01, 20), (0.09, 45), (0.90, 90)]
STAGES_FULL = [(0.01, 40), (0.09, 90), (0.90, 180)]

MESHES_QUICK = [[16, 1, 4]]
MESHES_FULL = [[16, 1, 4], [32, 1, 6], [48, 1, 8]]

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
    model: MandelAnalytical,
    n_elements: list[int],
    stages: list[tuple[float, int]],
    element_type: str = ELEMENT_TYPE,
) -> dict:
    """Run the staged Mandel simulation for one mesh.

    Returns a dict with the p(0,t) history, pressure profiles at the target
    times, L2 errors, wall time and the final solver instance.
    """
    from solver.benchmarks.mandel_fem import MandelBiotSolver  # lazy: dolfinx

    a, b, ly = model.a, model.b, LY_THICKNESS
    tc = model.char_time
    p0 = model.p0

    # Probe line along z ~ 0 (mid-thickness in y)
    x_line = np.linspace(0.0, a, N_PROFILE_POINTS)
    line_points = np.zeros((N_PROFILE_POINTS, 3))
    line_points[:, 0] = x_line
    line_points[:, 1] = 0.5 * ly
    line_points[:, 2] = 0.0

    tv_hist: list[float] = []
    pc_hist: list[float] = []
    profiles_fem: dict[float, np.ndarray] = {}

    restart_state = None
    t_offset = 0.0
    wall_total = 0.0
    solver = None
    ndofs = None
    center_dof = None

    for stage_idx, (dtv, nsteps) in enumerate(stages, start=1):
        T_stage = dtv * tc
        dt = T_stage / nsteps
        params = {
            "material": material,
            "geometry": {"lx": a, "ly": ly, "lz": b},
            "mesh": {"element_type": element_type, "n_elements": n_elements},
            "time": {"T": T_stage, "num_steps": nsteps, "dt": dt},
            # No Neumann traction in Mandel (load enters via the plate BC);
            # P0 kept at 0 so the (unused) default traction would vanish.
            "loading": {"P0": 0.0},
            "mandel": {
                "model": model,
                "t_offset": t_offset,
                "restart_state": restart_state,
            },
        }
        solver = MandelBiotSolver(params)

        print(
            f"\n--- mesh {n_elements} | stage {stage_idx}/{len(stages)}: "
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

        # Locate the P1 pressure DOF at the centre line (x=0, z=0).
        # Recomputed per stage: each stage has its own solver instance.
        coords = solver.collapsed_pressure_space().tabulate_dof_coordinates()
        d = np.linalg.norm(coords - np.array([0.0, 0.0, 0.0]), axis=1)
        center_dof = int(np.argmin(d))
        if d[center_dof] > 1e-8 * a:
            raise RuntimeError(
                f"No pressure DOF at the domain corner (nearest at "
                f"distance {d[center_dof]:.3e} m)"
            )

        # p(0, t) history
        for r in results:
            tv_hist.append((t_offset + r["time"]) / tc)
            pc_hist.append(float(r["p"][center_dof]))

        # Pressure profiles at the target times inside this stage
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

        # Verify the pre_step_hook actually ran: at the last step the plate
        # BC must hold the analytical settlement at the stage-end time.
        uz_expected = float(model.displacement_uz(t_offset + T_stage))
        uz_actual = float(solver.plate_uz.x.array[0])
        if abs(uz_actual - uz_expected) > 1e-12 * abs(uz_expected):
            raise RuntimeError(
                "Plate displacement BC was not updated during time stepping "
                f"(got {uz_actual:.6e}, expected {uz_expected:.6e}) — is the "
                "pre_step_hook contract implemented in BiotSolver.solve()?"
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

    # ---- L2 errors (Terzaghi convention: relative L2 via trapezoid, ---- #
    # ---- excluding the Dirichlet-drained boundary point) --------------- #
    l2_per_time: dict[float, float] = {}
    for tv_t in TV_TARGETS:
        p_fem = profiles_fem[tv_t]
        p_ana = model.pressure(x_line, tv_t * model.char_time)
        mask = (x_line < a - 1e-10) & ~np.isnan(p_fem)
        num = np.sqrt(
            _trapezoid((p_fem[mask] - p_ana[mask]) ** 2, x_line[mask])
        )
        den = np.sqrt(_trapezoid(p_ana[mask] ** 2, x_line[mask]))
        l2_per_time[tv_t] = float(num / den) if den > 1e-30 else float(num)

    l2_aggregate = float(np.mean(list(l2_per_time.values())))

    return {
        "n_elements": list(n_elements),
        "ndofs": ndofs,
        "x_line": x_line,
        "profiles_fem": profiles_fem,
        "tv_hist": np.asarray(tv_hist),
        "pc_hist": np.asarray(pc_hist),
        "l2_per_time": l2_per_time,
        "l2_aggregate": l2_aggregate,
        "wall_time_s": wall_total,
        "solver": solver,
    }


# ---------------------------------------------------------------------- #
# Plots
# ---------------------------------------------------------------------- #

def plot_profiles(case: dict, model: MandelAnalytical, outdir: str) -> None:
    p0 = model.p0
    x_line = case["x_line"]
    x_dense = np.linspace(0.0, model.a, 241)

    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    try:
        cmap = matplotlib.colormaps["viridis"]  # matplotlib >= 3.5
    except (AttributeError, TypeError):  # pragma: no cover - old matplotlib
        cmap = plt.get_cmap("viridis")
    colors = [cmap(v) for v in np.linspace(0.05, 0.85, len(TV_TARGETS))]

    for tv_t, color in zip(TV_TARGETS, colors):
        p_ana = model.pressure(x_dense, tv_t * model.char_time) / p0
        ax.plot(x_dense / model.a, p_ana, "-", color=color, lw=1.4)
        p_fem = case["profiles_fem"][tv_t] / p0
        ok = ~np.isnan(p_fem)
        ax.plot(
            x_line[ok] / model.a,
            p_fem[ok],
            "o",
            color=color,
            ms=4,
            markevery=5,
            linestyle="none",
        )

    handles = [
        Line2D([], [], color=c, lw=1.4, label=f"$c\\,t/a^2$ = {tv:g}")
        for tv, c in zip(TV_TARGETS, colors)
    ]
    handles += [
        Line2D([], [], color="black", lw=1.4, label="Analítica"),
        Line2D(
            [], [], color="black", marker="o", ms=4, linestyle="none",
            label="MEF",
        ),
    ]
    ax.legend(
        handles=handles, frameon=False, ncol=4, loc="upper center",
        bbox_to_anchor=(0.5, -0.17), columnspacing=1.2, handletextpad=0.5,
    )
    ax.set_xlabel("Posição normalizada $x/a$")
    ax.set_ylabel("Pressão de poro normalizada $p/p_0$")
    ax.set_xlim(0.0, 1.0)
    ax.set_ylim(bottom=0.0)
    _style_axes(ax)
    _save_fig(fig, os.path.join(outdir, "perfil_pressao.png"))


def plot_mandel_cryer(case: dict, model: MandelAnalytical, outdir: str) -> None:
    """Key TCC plot: non-monotonic p(0,t)/p0 (Mandel-Cryer effect)."""
    p0 = model.p0
    tv_hist = case["tv_hist"]
    pc_hist = case["pc_hist"] / p0

    tv_dense = np.logspace(np.log10(tv_hist[0]), np.log10(tv_hist[-1]), 400)
    pc_ana = model.pressure_center(tv_dense * model.char_time) / p0

    # Log-spaced subsample of the FEM history for readable markers
    targets = np.logspace(
        np.log10(tv_hist[0]), np.log10(tv_hist[-1]), 36
    )
    idx = np.unique(np.searchsorted(tv_hist, targets).clip(0, len(tv_hist) - 1))

    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    ax.axhline(1.0, color="gray", lw=0.8, ls="--")
    ax.semilogx(tv_dense, pc_ana, "-", color="#1a5276", lw=1.6,
                label="Analítica")
    ax.semilogx(
        tv_hist[idx], pc_hist[idx], "o", color="#c0392b", ms=4.5,
        linestyle="none", label="MEF",
    )
    ax.set_xlabel("Tempo adimensional $c\\,t/a^2$")
    ax.set_ylabel("Pressão de poro normalizada $p(0,t)/p_0$")
    ax.set_ylim(0.0, 1.15 * float(max(pc_ana.max(), pc_hist.max())))
    ax.legend(frameon=False, loc="lower left")
    _style_axes(ax)
    _save_fig(fig, os.path.join(outdir, "pico_mandel_cryer.png"))


def plot_convergence(cases: list[dict], outdir: str) -> None:
    nx = [c["n_elements"][0] for c in cases]
    err = [c["l2_aggregate"] for c in cases]

    fig, ax = plt.subplots(figsize=(5.2, 4.0))
    ax.loglog(nx, err, "o-", color="#1a5276", lw=1.4, ms=5, label="MEF")
    ax.axhline(
        L2_CRITERION, color="gray", lw=0.8, ls="--", label="Critério 2%"
    )
    ax.set_xlabel("Número de elementos na direção $x$ ($n_x$)")
    ax.set_ylabel("Erro $L_2$ relativo agregado")
    ax.legend(frameon=False)
    _style_axes(ax)
    _save_fig(fig, os.path.join(outdir, "convergencia_malha.png"))


# ---------------------------------------------------------------------- #
# Main
# ---------------------------------------------------------------------- #

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Mandel benchmark: FEM (BiotSolver) vs analytical."
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--quick", action="store_true",
        help="coarse mesh, reduced number of steps (default)",
    )
    mode.add_argument(
        "--full", action="store_true",
        help="convergence study with 3 meshes and finer time stepping",
    )
    parser.add_argument(
        "--output-dir", default=os.path.join("resultados", "mandel"),
        help="output directory (default: resultados/mandel, repo root when "
        "run from it)",
    )
    parser.add_argument("--element-type", default=ELEMENT_TYPE)
    args = parser.parse_args(argv)

    full = bool(args.full)
    stages = STAGES_FULL if full else STAGES_QUICK
    meshes = MESHES_FULL if full else MESHES_QUICK

    outdir = args.output_dir
    os.makedirs(outdir, exist_ok=True)
    os.makedirs(os.path.join(outdir, "xdmf"), exist_ok=True)

    material = BEREA_SANDSTONE
    F = SIGMA0 * A_HALFWIDTH
    model = MandelAnalytical.from_material(
        material, a=A_HALFWIDTH, b=B_HALFHEIGHT, F=F, n_roots=N_ROOTS
    )

    print("=" * 70)
    print("MANDEL BENCHMARK — FEM (BiotSolver) vs analytical")
    print("=" * 70)
    print(model.summary())
    print(f"\nMode: {'FULL' if full else 'QUICK'}   meshes: {meshes}")
    print(f"Stages (Tv duration, steps): {stages}")
    print(f"Tv targets: {TV_TARGETS}")

    wall0 = _time.perf_counter()
    cases = []
    for n_elements in meshes:
        case = run_mesh_case(material, model, n_elements, stages,
                             element_type=args.element_type)
        cases.append(case)
        print(f"\n  Mesh {n_elements}: {case['ndofs']} DOFs, "
              f"wall {case['wall_time_s']:.1f} s")
        for tv_t, err in case["l2_per_time"].items():
            print(f"    Tv = {tv_t:<5g}  L2_rel = {err:.4e} ({err * 100:.3f}%)")
        print(f"    aggregate L2_rel = {case['l2_aggregate']:.4e} "
              f"({case['l2_aggregate'] * 100:.3f}%)")

    finest = cases[-1]
    passed = finest["l2_aggregate"] < L2_CRITERION
    wall_total = _time.perf_counter() - wall0

    # ---- XDMF export (finest mesh, final state) ------------------------ #
    xdmf_base = os.path.join(
        outdir, "xdmf", f"mandel_nx{finest['n_elements'][0]}"
    )
    finest["solver"].export_results(xdmf_base)

    # ---- Curves JSON ---------------------------------------------------- #
    p0 = model.p0
    profiles_out = {
        "description": "Pressure profiles along the z~0 line (finest mesh)",
        "mesh_n_elements": finest["n_elements"],
        "x_over_a": (finest["x_line"] / model.a).tolist(),
        "targets": [
            {
                "tv": tv_t,
                "p_fem_over_p0": (finest["profiles_fem"][tv_t] / p0).tolist(),
                "p_ana_over_p0": (
                    model.pressure(finest["x_line"], tv_t * model.char_time)
                    / p0
                ).tolist(),
            }
            for tv_t in TV_TARGETS
        ],
    }
    with open(os.path.join(outdir, "curvas_perfis.json"), "w") as f:
        json.dump(profiles_out, f, indent=2)

    tv_dense = np.logspace(
        np.log10(finest["tv_hist"][0]), np.log10(finest["tv_hist"][-1]), 400
    )
    center_out = {
        "description": "Centre pore pressure p(0,t)/p0 (Mandel-Cryer effect)",
        "mesh_n_elements": finest["n_elements"],
        "tv_fem": finest["tv_hist"].tolist(),
        "p_fem_over_p0": (finest["pc_hist"] / p0).tolist(),
        "tv_ana": tv_dense.tolist(),
        "p_ana_over_p0": (
            model.pressure_center(tv_dense * model.char_time) / p0
        ).tolist(),
    }
    with open(os.path.join(outdir, "curva_pressao_central.json"), "w") as f:
        json.dump(center_out, f, indent=2)

    # ---- Figures --------------------------------------------------------- #
    if HAVE_MPL:
        _setup_mpl()
        plot_profiles(finest, model, outdir)
        plot_mandel_cryer(finest, model, outdir)
        if len(cases) >= 2:
            plot_convergence(cases, outdir)
    else:
        print("WARNING: matplotlib not available — PNG figures skipped "
              "(pip install matplotlib).")

    # ---- Summary JSON ---------------------------------------------------- #
    mat = material
    summary = {
        "benchmark": "Mandel (2D consolidation in a 3D quarter domain)",
        "mode": "full" if full else "quick",
        "pass_criterion": f"aggregate relative L2 < {L2_CRITERION:.0%} "
        "on the finest mesh",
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
            "c_m2_per_s": model.c,
            "char_time_s": model.char_time,
            "p0_Pa": model.p0,
        },
        "geometry": {
            "a": model.a, "b": model.b, "ly": LY_THICKNESS,
            "domain": "quarter [0,a]x[0,ly]x[0,b], symmetry at x=0 and z=0",
        },
        "loading": {"sigma0_Pa": SIGMA0, "F_Pa_m": F},
        "element_type": args.element_type,
        "time_staging_tv": [
            {"duration_tv": s[0], "num_steps": s[1]} for s in stages
        ],
        "tv_targets": TV_TARGETS,
        "n_series_roots": N_ROOTS,
        "meshes": [
            {
                "n_elements": c["n_elements"],
                "ndofs": c["ndofs"],
                "l2_per_time": {str(k): v for k, v in c["l2_per_time"].items()},
                "l2_aggregate": c["l2_aggregate"],
                "pass_2pct": bool(c["l2_aggregate"] < L2_CRITERION),
                "wall_time_s": c["wall_time_s"],
            }
            for c in cases
        ],
        "finest_l2_aggregate": finest["l2_aggregate"],
        "total_wall_time_s": wall_total,
        "conventions": {
            "l2_error": "relative L2 via trapezoid rule along the z~0 line "
            "(101 points, drained boundary x=a excluded), aggregated as the "
            "mean over the target times — same convention as the Terzaghi "
            "validation (data/validation/validate_fem.py)",
            "normalization": "p/p0 with p0 = F*B*(1+nu_u)/(3*a)",
            "plate_bc": "u_z at z=b prescribed from the analytical series "
            "(rigid frictionless plate), updated per step via pre_step_hook",
            "initial_condition": "undrained closed-form response imposed in "
            "wh_n (set_initial_conditions)",
        },
    }
    with open(os.path.join(outdir, "summary.json"), "w") as f:
        json.dump(summary, f, indent=2)

    print("\n" + "=" * 70)
    print("MANDEL BENCHMARK RESULT")
    print("=" * 70)
    print(f"  Finest mesh aggregate L2: {finest['l2_aggregate'] * 100:.3f}%")
    print(f"  Criterion: < {L2_CRITERION * 100:.0f}%")
    print(f"  PASS: {'YES' if passed else 'NO'}")
    print(f"  Total wall time: {wall_total:.1f} s")
    print(f"  Outputs in: {os.path.abspath(outdir)}")

    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
