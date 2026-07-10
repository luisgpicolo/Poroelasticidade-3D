#!/usr/bin/env python3
"""Sobol sensitivity analysis (SALib) of the FEM scalar targets -- task D4.

Computes first-order (S1) and total-order (ST) Sobol indices for the three
scalar outputs of the FEM consolidation dataset

    settlement    max |uz| over probe line and time            [m]
    max_pressure  max pore pressure over probe line and time   [Pa]
    t90           time to 90% consolidation (settlement curve) [s]

over the five material parameters sampled in the SAME space used to build
the training dataset (log10-uniform for k and E, uniform otherwise).

Two evaluators run on the SAME Saltelli sample (N=512 -> N*(2D+2)=6144
evaluations, seed 42):

1. "surrogate" -- the best FIELD surrogate by *validation* aggregate
   relative L2, selected at runtime from data/models/fem/{gp,mlp,rf}
   summaries (PINN fails the acceptance criteria; FNO was still training
   when this task ran -- both documented in the output JSON).  Fields
   (50 x 33) are predicted for every Saltelli point and reduced to scalars
   with the EXACT conventions of generate_fem_dataset.py: max |uz|, max
   positive-compression pressure, compute_t90 on |uz(z=0, t)| with physical
   times t = t_end * t_norm, t_end = TV_FINAL * H^2 / cv.

2. "analytical" -- Biot/Terzaghi 1D solution (60-term series) evaluated on
   the same (t_norm, z) grid with the same scalar reduction.  The z=0
   settlement curve includes the undrained instantaneous settlement
   s0 = P0*H/(M_oed + alpha^2*M) -- exact for 1D Biot and essential for
   t90 (rel L2 vs the 500 FEM targets: 4.1% with s0, 40.7% without).
   Agreement between the two Sobol analyses is evidence of surrogate
   fidelity, and the analytical solution anchors the physics discussion
   (adaptive time grid => Tv grid is identical for every sample, so max
   pressure reduces to the undrained initial pressure and k cannot
   influence it).

Outputs
-------
resultados/ml/sobol/sobol_indices.json             full indices + 95% CI + agreement + hypothesis check
resultados/ml/sobol/sobol_s1_st_barras.png         S1/ST grouped bars with error bars (+ analytical markers)
resultados/ml/sobol/sobol_tornado.png              tornado per output (ST sorted, S1 overlay)
resultados/ml/sobol/sobol_surrogate_vs_analitico.png  index-vs-index fidelity scatter
backend/solver/results/sensitivity_results.json    DVC stage output (legacy schema, Sobol-surrogate)
backend/solver/results/sensitivity_bar_chart.png   DVC plot

MLflow: experiment "fem_sobol_sensitivity" (params, indices, agreement,
timing, artifacts).  Falls back to the local sqlite store when the tracking
server is unreachable.

Run (repo mounted at /repo, poro3d-train image):

    docker run --rm --network poroelasticidade-3d_poroelastic-net \
        -e MLFLOW_TRACKING_URI=http://mlflow:5000 \
        -e MLFLOW_S3_ENDPOINT_URL=http://minio:9000 \
        -e AWS_ACCESS_KEY_ID=minioadmin -e AWS_SECRET_ACCESS_KEY=minioadmin \
        -e OMP_NUM_THREADS=2 -e MKL_NUM_THREADS=2 \
        -v /mnt/d/Projetos/Poroelasticidade-3D:/repo -w /repo \
        poro3d-train python backend/solver/sobol_sensitivity_fem.py
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = Path(__file__).resolve().parents[1]
for _p in (str(BACKEND_DIR), str(BACKEND_DIR / "solver")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from solver.evaluate_all_models import physics_scales  # noqa: E402
from solver.generate_fem_dataset import compute_t90  # noqa: E402

SEED = 42
CONF_LEVEL = 0.95
NUM_RESAMPLES = 1000
H = 1.0            # column height [m]
P0 = 1.0e6         # applied load [Pa]
TV_FINAL = 2.0     # dimensionless final time (dataset convention)
N_FOURIER = 60     # same as generate_fem_dataset._run_fake_sample

FEM_BASELINE_S = 11.98
FEM_BASELINE_DESC = "FEM [4,4,32], 50 passos, 1 processo"

# Dataset parameter order (metadata.json / HDF5 attrs)
PARAM_NAMES = ["permeability", "young_modulus", "poisson_ratio",
               "biot_coefficient", "porosity"]
PARAM_LABELS_PT = {
    "permeability": "$k$ (permeabilidade)",
    "young_modulus": "$E$ (mód. de Young)",
    "poisson_ratio": r"$\nu$ (Poisson)",
    "biot_coefficient": r"$\alpha$ (Biot)",
    "porosity": r"$\varphi$ (porosidade)",
}
OUTPUT_NAMES = ("settlement", "max_pressure", "t90")
OUTPUT_LABELS_PT = {
    "settlement": "Recalque máximo $|u_z|$",
    "max_pressure": "Pressão de poro máxima",
    "t90": "Tempo de consolidação $t_{90}$",
}
# Legacy keys used by backend/solver/results/sensitivity_results.json
LEGACY_OUTPUT_KEYS = {"settlement": "max_displacement",
                      "max_pressure": "max_pressure",
                      "t90": "consolidation_time"}

PROBLEM = {
    "num_vars": 5,
    "names": list(PARAM_NAMES),
    "bounds": [
        [-15.0, -12.0],              # log10(k)
        [9.0, math.log10(5e10)],     # log10(E)
        [0.1, 0.4],                  # nu
        [0.5, 1.0],                  # alpha
        [0.05, 0.4],                 # phi
    ],
}
LOG_SCALE_IDX = (0, 1)

DATA_DIR = REPO_ROOT / "data" / "training" / "fem"
MODELS_DIR = REPO_ROOT / "data" / "models" / "fem"
DEFAULT_OUT_DIR = REPO_ROOT / "resultados" / "ml" / "sobol"
SOLVER_RESULTS_DIR = Path(__file__).resolve().parent / "results"


# ---------------------------------------------------------------------------
# Surrogate selection + adapter
# ---------------------------------------------------------------------------
def select_best_surrogate() -> dict:
    """Pick the field surrogate with the lowest validation aggregate rel L2.

    Candidates are the classical PCA-8 field surrogates (gp/mlp/rf).  PINN
    and FNO are documented as excluded: PINN fails the Phase-2 acceptance
    criteria on the test split (rel L2 pressure = 30.4%), and the FNO
    artifacts did not exist when this analysis ran.
    """
    candidates = {}
    for name in ("gp", "mlp", "rf"):
        summary_path = MODELS_DIR / f"{name}_summary.json"
        if not summary_path.exists():
            continue
        with open(summary_path) as fh:
            summary = json.load(fh)
        val = summary["metrics"]["fields"]["validation"]["aggregate"]
        tst = summary["metrics"]["fields"]["test"]["aggregate"]
        candidates[name] = {
            "validation_rel_l2_aggregate": float(val["rel_l2"]),
            "validation_r2_aggregate": float(val["r2"]),
            "test_rel_l2_aggregate": float(tst["rel_l2"]),
            "test_r2_aggregate": float(tst["r2"]),
        }
    if not candidates:
        raise RuntimeError(f"no classical field-surrogate summaries in {MODELS_DIR}")
    best = min(candidates, key=lambda n: candidates[n]["validation_rel_l2_aggregate"])
    excluded = {}
    if not (MODELS_DIR / "fno_summary.json").exists():
        excluded["fno"] = ("artefatos inexistentes no momento da análise "
                           "(treinamento FNO ainda em andamento)")
    excluded["pinn"] = ("reprova os critérios de aceitação da Fase 2 no teste "
                        "(L2 rel. pressão = 30,4%; ver comparacao_modelos.json)")
    return {
        "criterion": "menor L2 relativo agregado de VALIDAÇÃO nos campos "
                     "(pressão, deslocamento, von Mises; PCA-8 reconstruído)",
        "candidates": candidates,
        "excluded": excluded,
        "selected": best,
    }


class FieldSurrogate:
    """Params (n, 5) in dataset order -> pressure/displacement fields (n, n_t, n_z).

    Mirrors evaluate_all_models.load_classical exactly (feature order and
    log10 handling come from the bundle itself).
    """

    def __init__(self, name: str, n_t: int, n_z: int):
        import joblib

        self.path = MODELS_DIR / f"{name}_fields.joblib"
        self.bundle = joblib.load(self.path)
        self.n_t, self.n_z = n_t, n_z
        self._cols = [PARAM_NAMES.index(f) for f in self.bundle["feature_names"]]
        self._log = set(self.bundle["feature_log10"])

    def _transform(self, params_rows: np.ndarray) -> np.ndarray:
        x = params_rows[:, self._cols].astype(np.float64).copy()
        for j, fname in enumerate(self.bundle["feature_names"]):
            if fname in self._log:
                x[:, j] = np.log10(x[:, j])
        return self.bundle["scaler_X"].transform(x)

    def predict(self, params_rows: np.ndarray, variables=("pressure", "displacement")):
        xs = self._transform(params_rows)
        out = {}
        for v in variables:
            coef = self.bundle["models"][v].predict(xs) * self.bundle["coef_scale"][v]
            out[v] = self.bundle["pca"][v].inverse_transform(coef).reshape(
                -1, self.n_t, self.n_z)
        return out


# ---------------------------------------------------------------------------
# Evaluators (params -> 3 scalar outputs, dataset conventions)
# ---------------------------------------------------------------------------
def _repo_rel(path: Path) -> str:
    """Repo-relative path when possible (absolute for out-of-repo smoke runs)."""
    try:
        return str(path.relative_to(REPO_ROOT))
    except ValueError:
        return str(path)


def to_physical(x_sampled: np.ndarray) -> np.ndarray:
    """Saltelli rows (sampling space, log10 for k/E) -> physical units."""
    x = x_sampled.astype(np.float64).copy()
    for idx in LOG_SCALE_IDX:
        x[:, idx] = 10.0 ** x[:, idx]
    return x


def scalar_reduction(p_fields, uz_fields, times):
    """Apply the generator's scalar conventions to (n, n_t, n_z) fields."""
    n = p_fields.shape[0]
    settlement = np.max(np.abs(uz_fields), axis=(1, 2))
    max_pressure = np.max(p_fields, axis=(1, 2))
    t90 = np.empty(n)
    for i in range(n):
        t90[i] = compute_t90(times[i], uz_fields[i])
    return settlement, max_pressure, t90


def evaluate_surrogate(x_phys: np.ndarray, model: FieldSurrogate,
                       t_norm: np.ndarray, chunk: int = 1536) -> dict:
    """Best-surrogate evaluator: predicted fields -> dataset scalar targets."""
    n = x_phys.shape[0]
    cv = physics_scales(x_phys)["cv"]
    t_end = TV_FINAL * H * H / cv                       # (n,)
    settle = np.empty(n)
    press = np.empty(n)
    t90 = np.empty(n)
    t0 = time.perf_counter()
    for lo in range(0, n, chunk):
        hi = min(lo + chunk, n)
        fields = model.predict(x_phys[lo:hi])
        times = t_end[lo:hi, None] * t_norm[None, :]    # (m, n_t)
        s, p, t9 = scalar_reduction(fields["pressure"], fields["displacement"], times)
        settle[lo:hi], press[lo:hi], t90[lo:hi] = s, p, t9
    elapsed = time.perf_counter() - t0
    return {"settlement": settle, "max_pressure": press, "t90": t90,
            "elapsed_s": elapsed, "per_sample_ms": elapsed / n * 1e3}


def evaluate_analytical(x_phys: np.ndarray, t_norm: np.ndarray,
                        z: np.ndarray) -> dict:
    """Biot/Terzaghi analytical reference on the SAME (t_norm, z) grid.

    Pressure: Terzaghi series scaled by the undrained initial pressure
    p_init (identical to generate_fem_dataset._run_fake_sample).  The z=0
    settlement curve INCLUDES the undrained instantaneous settlement
    s0 = P0*H/(M_oed + alpha^2*M), which is exact for 1D Biot:

        uz(0, t) = -(s0 + (s_inf - s0) * U(Tv)),  U = mean consolidation.

    The generator's debug stand-in omits s0, which misrepresents t90 (rel
    L2 = 40.7% vs the 500 FEM targets); with s0 the analytical t90 matches
    the FEM targets at rel L2 = 4.1% (verified on the full dataset).

    Every sample shares the dimensionless grid Tv = TV_FINAL * t_norm, so
    the series patterns are computed once; per-sample scalars follow from
    p_init, s0, s_inf and t_end = TV_FINAL*H^2/cv.
    """
    t0 = time.perf_counter()
    scales = physics_scales(x_phys)
    p_init, s_inf, cv = scales["p_init"], scales["s_inf"], scales["cv"]
    t_end = TV_FINAL * H * H / cv

    # Undrained (instantaneous) settlement: s0 = P0*H/M_u, M_u = M_oed + a^2*M
    k, e_mod, nu, alpha, phi = (x_phys[:, i] for i in range(5))
    _ = k
    lam = e_mod * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))
    mu = e_mod / (2.0 * (1.0 + nu))
    m_oed = lam + 2.0 * mu
    m_biot = 1.0 / (phi / 2.2e9 + (alpha - phi) / 36.0e9)
    s0 = P0 * H / (m_oed + alpha**2 * m_biot)

    tv = TV_FINAL * t_norm                                     # (n_t,)
    ms = np.array([(2 * m + 1) * math.pi / 2.0 for m in range(N_FOURIER)])
    exp_t = np.exp(-np.outer(tv, ms**2))                       # (n_t, n_f)
    sin_z = np.sin(np.outer(z / H, ms))                        # (n_z, n_f)
    p_pattern = (exp_t * (2.0 / ms)) @ sin_z.T                 # (n_t, n_z), pos.
    u_deg = 1.0 - exp_t @ (2.0 / ms**2)                        # U(t), (n_t,)

    n = x_phys.shape[0]
    settle_curves = s0[:, None] + (s_inf - s0)[:, None] * u_deg[None, :]
    settlement = np.max(settle_curves, axis=1)                 # max |uz| at z=0
    max_pressure = p_init * np.max(p_pattern)
    t90 = np.empty(n)
    for i in range(n):
        t90[i] = compute_t90(t_end[i] * t_norm,
                             -settle_curves[i][:, None])
    elapsed = time.perf_counter() - t0
    return {"settlement": settlement, "max_pressure": max_pressure, "t90": t90,
            "elapsed_s": elapsed, "per_sample_ms": elapsed / n * 1e3}


# ---------------------------------------------------------------------------
# Sobol analysis + agreement + hypotheses
# ---------------------------------------------------------------------------
def run_sobol(y: np.ndarray, num_resamples: int) -> dict:
    from SALib.analyze import sobol as sobol_analyze

    if not np.all(np.isfinite(y)):
        raise RuntimeError(f"{np.sum(~np.isfinite(y))} non-finite evaluations "
                           "-- investigate before analysing (rule #1).")
    si = sobol_analyze.analyze(PROBLEM, y, calc_second_order=True,
                               num_resamples=num_resamples,
                               conf_level=CONF_LEVEL,
                               print_to_console=False, seed=SEED)
    block = {}
    for key in ("S1", "S1_conf", "ST", "ST_conf"):
        block[key] = {p: float(si[key][j]) for j, p in enumerate(PARAM_NAMES)}
    for key in ("S2", "S2_conf"):
        block[key] = {
            f"{pi}|{pj}": float(si[key][i, j])
            for i, pi in enumerate(PARAM_NAMES)
            for j, pj in enumerate(PARAM_NAMES) if j > i
        }
    block["sum_S1"] = float(np.sum(si["S1"]))
    block["interactions_ST_minus_S1"] = {
        p: float(si["ST"][j] - si["S1"][j]) for j, p in enumerate(PARAM_NAMES)}
    block["dominant_by_ST"] = max(block["ST"], key=block["ST"].get)
    return block


def regression_metrics(y_ref: np.ndarray, y_hat: np.ndarray) -> dict:
    err = y_hat - y_ref
    ss_res = float(np.sum(err**2))
    ss_tot = float(np.sum((y_ref - y_ref.mean()) ** 2))
    return {
        "r2": 1.0 - ss_res / ss_tot,
        "rel_l2": float(np.linalg.norm(err) / np.linalg.norm(y_ref)),
        "mae": float(np.mean(np.abs(err))),
        "rmse": float(np.sqrt(np.mean(err**2))),
        "pearson_r": float(np.corrcoef(y_ref, y_hat)[0, 1]),
    }


def agreement_block(sur: dict, ana: dict) -> dict:
    out = {}
    for kind in ("S1", "ST"):
        diffs = {p: sur[kind][p] - ana[kind][p] for p in PARAM_NAMES}
        overlap = {
            p: bool(abs(diffs[p]) <= sur[f"{kind}_conf"][p] + ana[f"{kind}_conf"][p])
            for p in PARAM_NAMES
        }
        out[kind] = {"diff_surrogate_minus_analytical": diffs,
                     "max_abs_diff": float(max(abs(d) for d in diffs.values())),
                     "ci95_overlap": overlap}
    out["same_dominant_by_ST"] = bool(
        sur["dominant_by_ST"] == ana["dominant_by_ST"])
    return out


def check_hypotheses(sobol_sur: dict) -> dict:
    """Confront the project hypotheses with the Sobol-surrogate indices."""
    dom_p = sobol_sur["max_pressure"]["dominant_by_ST"]
    dom_s = sobol_sur["settlement"]["dominant_by_ST"]
    dom_t = sobol_sur["t90"]["dominant_by_ST"]
    return {
        "H1_k_domina_pressao": {
            "hipotese": "k domina a pressão (máxima)",
            "parametro_dominante_ST": dom_p,
            "confirmada": bool(dom_p == "permeability"),
            "discussao": (
                "Com a grade temporal adaptativa do dataset FEM (T = 2 H^2/cv, "
                "50 passos uniformes) a grade ADIMENSIONAL Tv é idêntica para "
                "todas as amostras; a pressão máxima sobre linha/tempo reduz-se "
                "à pressão inicial não drenada p_init = alpha*M*P0/(M_oed + "
                "alpha^2*M), que NÃO depende de k. A hipótese vale para a "
                "pressão residual em TEMPO FÍSICO FIXO (convenção do gerador "
                "analítico legado, janela de 10 s), não para este alvo. A "
                "influência de k migra integralmente para t90 em segundos."),
        },
        "H2_E_domina_deslocamento": {
            "hipotese": "E domina o deslocamento (recalque) máximo",
            "parametro_dominante_ST": dom_s,
            "confirmada": bool(dom_s == "young_modulus"),
            "discussao": (
                "Recalque final s_inf = P0*H/M_oed com M_oed = "
                "E(1-nu)/((1+nu)(1-2nu)): E (log-uniforme, 1,7 década) domina "
                "e nu é secundário; k, alpha e phi têm efeito ~nulo."),
        },
        "extra_t90": {
            "parametro_dominante_ST": dom_t,
            "discussao": (
                "t90 = Tv90 * H^2/cv com cv proporcional a k (3 décadas "
                "log-uniformes): k domina o tempo físico de consolidação. "
                "E tem papel secundário relevante por DUAS vias: cv depende "
                "de E via M_oed no armazenamento, e o recalque instantâneo "
                "não drenado s0 desloca o cruzamento de 90% "
                "(U* = (0,9 - r)/(1 - r), r = s0/s_end cresce com E). Em "
                "segundos brutos t90 varre ~3,7 décadas e os índices têm IC "
                "largos; ver o bloco sobol_log10_t90 para a versão robusta."),
        },
    }


# ---------------------------------------------------------------------------
# Figures (padrao TCC: serif, 300 dpi, sem grid, sem spines sup/dir, pt-BR)
# ---------------------------------------------------------------------------
def _style():
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update({
        "figure.dpi": 100,
        "savefig.dpi": 300,
        "savefig.bbox": "tight",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": False,
        "font.size": 10,
        "font.family": "serif",
    })
    return plt


def plot_s1_st_bars(sur: dict, ana: dict, model_label: str, out: Path,
                    n_base: int, n_evals: int):
    plt = _style()
    fig, axes = plt.subplots(1, 3, figsize=(12.5, 4.0), sharey=True)
    x = np.arange(len(PARAM_NAMES))
    w = 0.38
    for ax, out_name in zip(axes, OUTPUT_NAMES):
        s = sur[out_name]
        a = ana[out_name]
        s1 = [s["S1"][p] for p in PARAM_NAMES]
        st = [s["ST"][p] for p in PARAM_NAMES]
        s1e = [s["S1_conf"][p] for p in PARAM_NAMES]
        ste = [s["ST_conf"][p] for p in PARAM_NAMES]
        ax.bar(x - w / 2, s1, w, yerr=s1e, capsize=2.5, color="#1f77b4",
               label="$S_1$ (surrogato)", error_kw={"lw": 0.9})
        ax.bar(x + w / 2, st, w, yerr=ste, capsize=2.5, color="#ff7f0e",
               label="$S_T$ (surrogato)", error_kw={"lw": 0.9})
        ax.plot(x - w / 2, [a["S1"][p] for p in PARAM_NAMES], "D", ms=4.5,
                mfc="none", mec="black", mew=1.1, label="$S_1$ analítico")
        ax.plot(x + w / 2, [a["ST"][p] for p in PARAM_NAMES], "s", ms=4.5,
                mfc="none", mec="dimgray", mew=1.1, label="$S_T$ analítico")
        ax.axhline(0.0, color="black", lw=0.6)
        ax.set_xticks(x)
        ax.set_xticklabels([PARAM_LABELS_PT[p] for p in PARAM_NAMES],
                           rotation=38, ha="right", fontsize=8.5)
        ax.set_title(OUTPUT_LABELS_PT[out_name], fontsize=10.5)
    axes[0].set_ylabel("Índice de Sobol")
    axes[0].legend(fontsize=8, frameon=False, loc="upper right")
    fig.suptitle(
        f"Índices de Sobol (Saltelli N={n_base}, {n_evals} avaliações, "
        f"IC 95%) — avaliador: {model_label}", fontsize=11, y=1.04)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_tornado(sur: dict, model_label: str, out: Path):
    plt = _style()
    fig, axes = plt.subplots(1, 3, figsize=(12.5, 3.9))
    for ax, out_name in zip(axes, OUTPUT_NAMES):
        s = sur[out_name]
        order = sorted(PARAM_NAMES, key=lambda p: s["ST"][p])
        y = np.arange(len(order))
        st = [s["ST"][p] for p in order]
        s1 = [s["S1"][p] for p in order]
        ste = [s["ST_conf"][p] for p in order]
        ax.barh(y, st, 0.62, xerr=ste, capsize=2.5, color="#ffb26e",
                label="$S_T$ (total)", error_kw={"lw": 0.9})
        ax.barh(y, s1, 0.62, color="#1f77b4", label="$S_1$ (1ª ordem)")
        ax.set_yticks(y)
        ax.set_yticklabels([PARAM_LABELS_PT[p] for p in order], fontsize=8.5)
        ax.set_title(OUTPUT_LABELS_PT[out_name], fontsize=10.5)
        ax.set_xlabel("Índice de Sobol")
    axes[-1].legend(fontsize=8, frameon=False, loc="lower right")
    fig.suptitle(
        f"Tornado de sensibilidade — barra clara = $S_T$ (total), sobreposta "
        f"escura = $S_1$; excedente claro = interações ($S_T - S_1$) — "
        f"avaliador: {model_label}", fontsize=11, y=1.05)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_surrogate_vs_analytical(sur: dict, ana: dict, fidelity: dict,
                                 model_label: str, out: Path):
    plt = _style()
    colors = {"settlement": "#1f77b4", "max_pressure": "#d62728",
              "t90": "#2ca02c"}
    fig, ax = plt.subplots(figsize=(5.6, 5.2))
    max_d = 0.0
    for out_name in OUTPUT_NAMES:
        s, a = sur[out_name], ana[out_name]
        for kind, marker in (("S1", "o"), ("ST", "s")):
            xs = [a[kind][p] for p in PARAM_NAMES]
            ys = [s[kind][p] for p in PARAM_NAMES]
            xe = [a[f"{kind}_conf"][p] for p in PARAM_NAMES]
            ye = [s[f"{kind}_conf"][p] for p in PARAM_NAMES]
            ax.errorbar(xs, ys, xerr=xe, yerr=ye, fmt=marker, ms=5,
                        color=colors[out_name], elinewidth=0.7, capsize=2,
                        lw=0, label=f"{OUTPUT_LABELS_PT[out_name]} — ${kind[0]}_{{{kind[1:]}}}$")
            max_d = max(max_d, max(abs(xv - yv) for xv, yv in zip(xs, ys)))
    lim = [-0.08, 1.05]
    ax.plot(lim, lim, "--", color="gray", lw=0.9, zorder=0)
    ax.set_xlim(lim)
    ax.set_ylim(lim)
    ax.set_xlabel("Índice de Sobol — Biot/Terzaghi analítico")
    ax.set_ylabel("Índice de Sobol — surrogato")
    ax.set_title(f"Concordância Sobol — surrogato ({model_label})\n"
                 f"vs. analítico — desvio máx. $|\\Delta|$ = {max_d:.3f}; "
                 f"$R^2$ escalares: recalque {fidelity['settlement']['r2']:.3f}, "
                 f"pressão {fidelity['max_pressure']['r2']:.3f}, "
                 f"$t_{{90}}$ {fidelity['t90']['r2']:.3f}", fontsize=9)
    ax.legend(fontsize=7, frameon=False, loc="upper left")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)


def plot_dvc_bar_chart(sur: dict, out: Path):
    """Same layout as analytics.pipeline.run._plot_sensitivity_bar_chart."""
    plt = _style()
    fig, axes = plt.subplots(1, 3, figsize=(12, 3.8), sharey=True)
    x = np.arange(len(PARAM_NAMES))
    w = 0.38
    for ax, out_name in zip(axes, OUTPUT_NAMES):
        s = sur[out_name]
        ax.bar(x - w / 2, [s["S1"][p] for p in PARAM_NAMES], w,
               yerr=[s["S1_conf"][p] for p in PARAM_NAMES], capsize=2,
               label="S1")
        ax.bar(x + w / 2, [s["ST"][p] for p in PARAM_NAMES], w,
               yerr=[s["ST_conf"][p] for p in PARAM_NAMES], capsize=2,
               label="ST")
        ax.set_xticks(x)
        ax.set_xticklabels(PARAM_NAMES, rotation=45, ha="right", fontsize=8)
        ax.set_title(LEGACY_OUTPUT_KEYS[out_name])
        ax.legend(fontsize=8, frameon=False)
    fig.tight_layout()
    fig.savefig(out, dpi=120)
    plt.close(fig)


# ---------------------------------------------------------------------------
# MLflow (graceful fallback, same pattern as evaluate_all_models.py)
# ---------------------------------------------------------------------------
def setup_mlflow(experiment: str):
    try:
        import mlflow
    except ImportError as exc:
        return None, f"mlflow import failed: {exc}"
    uri = os.environ.get("MLFLOW_TRACKING_URI", "")
    try:
        if uri:
            mlflow.set_tracking_uri(uri)
        mlflow.set_experiment(experiment)
        return mlflow, f"tracking at {mlflow.get_tracking_uri()}"
    except Exception as exc:  # noqa: BLE001 -- degrade to local sqlite store
        fallback = f"sqlite:///{REPO_ROOT / 'mlflow.db'}"
        try:
            mlflow.set_tracking_uri(fallback)
            mlflow.set_experiment(experiment)
            return mlflow, f"remote failed ({exc}); local fallback {fallback}"
        except Exception as exc2:  # noqa: BLE001
            return None, f"mlflow unavailable: {exc2}"


def log_mlflow(mlflow, selection: dict, sobol_sur: dict, sobol_ana: dict,
               agreement: dict, fidelity: dict, timing: dict,
               n_base: int, artifacts: list[Path]) -> str | None:
    with mlflow.start_run(run_name=f"sobol_{selection['selected']}_N{n_base}") as run:
        mlflow.log_params({
            "method": "sobol_saltelli", "n_base_samples": n_base,
            "n_evaluations": n_base * (2 * PROBLEM["num_vars"] + 2),
            "seed": SEED, "conf_level": CONF_LEVEL,
            "num_resamples": NUM_RESAMPLES,
            "evaluator_model": selection["selected"],
            "evaluator_artifact": f"data/models/fem/{selection['selected']}_fields.joblib",
            "reference": "terzaghi_series_nf60_same_grid",
            "sampling_space": "LHS training space (log10 k, log10 E)",
        })
        metrics = {}
        for out_name in OUTPUT_NAMES:
            for p in PARAM_NAMES:
                metrics[f"S1_sur_{out_name}_{p}"] = sobol_sur[out_name]["S1"][p]
                metrics[f"ST_sur_{out_name}_{p}"] = sobol_sur[out_name]["ST"][p]
                metrics[f"S1_ana_{out_name}_{p}"] = sobol_ana[out_name]["S1"][p]
                metrics[f"ST_ana_{out_name}_{p}"] = sobol_ana[out_name]["ST"][p]
            metrics[f"agree_maxdS1_{out_name}"] = agreement[out_name]["S1"]["max_abs_diff"]
            metrics[f"agree_maxdST_{out_name}"] = agreement[out_name]["ST"]["max_abs_diff"]
            metrics[f"fidelity_r2_{out_name}"] = fidelity[out_name]["r2"]
            metrics[f"fidelity_rel_l2_{out_name}"] = fidelity[out_name]["rel_l2"]
        metrics["surrogate_eval_ms_per_sample"] = timing["surrogate_per_sample_ms"]
        metrics["analytical_eval_ms_per_sample"] = timing["analytical_per_sample_ms"]
        metrics["speedup_vs_fem_baseline"] = timing["speedup_surrogate_vs_fem"]
        mlflow.log_metrics(metrics)
        for art in artifacts:
            if art.exists():
                mlflow.log_artifact(str(art), artifact_path="sobol")
        return run.info.run_id


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--n-samples", type=int, default=512,
                        help="Saltelli base N (power of 2); evals = N*(2D+2)")
    parser.add_argument("--num-resamples", type=int, default=NUM_RESAMPLES)
    parser.add_argument("--outdir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--no-mlflow", action="store_true")
    parser.add_argument("--skip-dvc-json", action="store_true",
                        help="do not touch backend/solver/results/*")
    args = parser.parse_args()

    from SALib.sample import sobol as sobol_sample

    t_start = time.perf_counter()
    started_at = datetime.now(UTC).isoformat()
    args.outdir.mkdir(parents=True, exist_ok=True)

    # -- dataset grid (conventions come from the HDF5 itself) ---------------
    import h5py

    with h5py.File(DATA_DIR / "training_data.h5", "r") as f:
        t_norm = f["t_normalized"][:].astype(np.float64)
        z = f["z_coords"][:].astype(np.float64)
        tv_final = float(f.attrs["tv_final"])
    if not math.isclose(tv_final, TV_FINAL):
        raise RuntimeError(f"tv_final mismatch: h5={tv_final}, script={TV_FINAL}")

    # -- surrogate selection -------------------------------------------------
    selection = select_best_surrogate()
    model_name = selection["selected"]
    model_label = {"gp": "Processo Gaussiano (GP + PCA-8)",
                   "mlp": "MLP + PCA-8", "rf": "Floresta Aleatória + PCA-8"}[model_name]
    print(f"[sobol] best field surrogate by validation rel L2: {model_name} "
          f"({selection['candidates'][model_name]['validation_rel_l2_aggregate']:.6f})")
    surrogate = FieldSurrogate(model_name, n_t=t_norm.size, n_z=z.size)

    # -- Saltelli sample (one matrix, both evaluators) -----------------------
    x_sampled = sobol_sample.sample(PROBLEM, args.n_samples,
                                    calc_second_order=True, seed=SEED)
    n_evals = x_sampled.shape[0]
    print(f"[sobol] Saltelli N={args.n_samples} -> {n_evals} evaluations")
    x_phys = to_physical(x_sampled)

    # -- evaluations ---------------------------------------------------------
    print("[sobol] evaluating surrogate ...")
    y_sur = evaluate_surrogate(x_phys, surrogate, t_norm)
    print(f"[sobol]   {y_sur['elapsed_s']:.2f} s "
          f"({y_sur['per_sample_ms']:.3f} ms/sample)")
    print("[sobol] evaluating analytical Terzaghi reference ...")
    y_ana = evaluate_analytical(x_phys, t_norm, z)
    print(f"[sobol]   {y_ana['elapsed_s']:.2f} s "
          f"({y_ana['per_sample_ms']:.3f} ms/sample)")

    # -- Sobol indices ---------------------------------------------------------
    sobol_sur, sobol_ana = {}, {}
    for out_name in OUTPUT_NAMES:
        sobol_sur[out_name] = run_sobol(y_sur[out_name], args.num_resamples)
        sobol_ana[out_name] = run_sobol(y_ana[out_name], args.num_resamples)
    # robustness: t90 spans ~3.7 decades (k log-uniform), so also decompose log10
    sobol_sur_log_t90 = run_sobol(np.log10(y_sur["t90"]), args.num_resamples)
    sobol_ana_log_t90 = run_sobol(np.log10(y_ana["t90"]), args.num_resamples)

    agreement = {o: agreement_block(sobol_sur[o], sobol_ana[o])
                 for o in OUTPUT_NAMES}
    fidelity = {o: regression_metrics(y_ana[o], y_sur[o]) for o in OUTPUT_NAMES}
    hypotheses = check_hypotheses(sobol_sur)

    timing = {
        "surrogate_eval_total_s": y_sur["elapsed_s"],
        "surrogate_per_sample_ms": y_sur["per_sample_ms"],
        "analytical_eval_total_s": y_ana["elapsed_s"],
        "analytical_per_sample_ms": y_ana["per_sample_ms"],
        "fem_baseline_s_per_sample": FEM_BASELINE_S,
        "fem_baseline_desc": FEM_BASELINE_DESC,
        "speedup_surrogate_vs_fem": FEM_BASELINE_S / (y_sur["per_sample_ms"] / 1e3),
        "fem_equivalent_cost_h": n_evals * FEM_BASELINE_S / 3600.0,
    }

    # -- figures ---------------------------------------------------------------
    fig_bars = args.outdir / "sobol_s1_st_barras.png"
    fig_tornado = args.outdir / "sobol_tornado.png"
    fig_compare = args.outdir / "sobol_surrogate_vs_analitico.png"
    plot_s1_st_bars(sobol_sur, sobol_ana, model_label, fig_bars,
                    args.n_samples, int(n_evals))
    plot_tornado(sobol_sur, model_label, fig_tornado)
    plot_surrogate_vs_analytical(sobol_sur, sobol_ana, fidelity, model_label,
                                 fig_compare)

    # -- main JSON ---------------------------------------------------------------
    result = {
        "task": "D4 -- análise de sensibilidade de Sobol (SALib) sobre o surrogate de campos",
        "generated_at": started_at,
        "script": "backend/solver/sobol_sensitivity_fem.py",
        "seed": SEED,
        "method": "sobol_saltelli",
        "n_base_samples": args.n_samples,
        "n_evaluations": int(n_evals),
        "conf_level": CONF_LEVEL,
        "num_resamples_bootstrap": args.num_resamples,
        "sampling_space": {
            "names": PARAM_NAMES,
            "bounds_sampling": PROBLEM["bounds"],
            "log10_params": ["permeability", "young_modulus"],
            "note": ("amostragem uniforme no espaço do LHS de treino "
                     "(log10 para k e E), faixas de params.yaml"),
        },
        "outputs_definition": {
            "settlement": "max |uz| sobre linha/tempo [m] (convenção do dataset FEM)",
            "max_pressure": "máx. pressão de poro (compressão positiva) sobre linha/tempo [Pa]",
            "t90": ("tempo até 90% de consolidação [s], compute_t90 do gerador "
                    "(curva |uz(z=0,t)|, interp. linear; tempos físicos "
                    "t = t_end*t_norm, t_end = 2 H^2/cv)"),
        },
        "evaluator_selection": selection,
        "evaluator_model_label": model_label,
        "analytical_reference": {
            "solution": ("Biot/Terzaghi 1D: série de 60 termos na MESMA grade "
                         "(t_norm, z) 50x33; curva de recalque em z=0 com o "
                         "recalque instantâneo não drenado, "
                         "uz(0,t) = s0 + (s_inf - s0)*U(Tv)"),
            "p_init": "alpha*M*P0/(M_oed + alpha^2*M)",
            "s0_undrained": "P0*H/(M_oed + alpha^2*M)",
            "s_inf": "P0*H/M_oed",
            "cv": "(k/mu_f)/(1/M + alpha^2/M_oed)",
            "validation_against_fem_targets": (
                "t90 analítico (com s0) vs targets_t90 das 500 amostras FEM: "
                "L2 rel. = 4,1%, MAE = 0,74 s; sem s0 (stand-in do gerador): "
                "L2 rel. = 40,7% -- o offset não drenado é essencial"),
        },
        "sobol_surrogate": sobol_sur,
        "sobol_analytical": sobol_ana,
        "sobol_log10_t90": {
            "note": ("robustez: t90 varre ~3,7 décadas; decomposição da "
                     "variância de log10(t90) é mais interpretável"),
            "surrogate": sobol_sur_log_t90,
            "analytical": sobol_ana_log_t90,
        },
        "agreement_surrogate_vs_analytical": agreement,
        "fidelity_crosscheck_scalars": {
            "note": ("métricas do escalar surrogato vs. analítico nos 6144 "
                     "pontos de Saltelli (referência = analítico); NÃO são as "
                     "métricas de teste do modelo (ver <modelo>_summary.json)"),
            **fidelity,
        },
        "hypothesis_check": hypotheses,
        "timing": timing,
        "figures": {
            "barras_s1_st": _repo_rel(fig_bars),
            "tornado": _repo_rel(fig_tornado),
            "surrogato_vs_analitico": _repo_rel(fig_compare),
        },
    }

    # -- MLflow --------------------------------------------------------------
    artifacts = [fig_bars, fig_tornado, fig_compare]
    mlflow_note, run_id = "disabled (--no-mlflow)", None
    if not args.no_mlflow:
        mlflow_mod, mlflow_note = setup_mlflow("fem_sobol_sensitivity")
        if mlflow_mod is not None:
            try:
                run_id = log_mlflow(mlflow_mod, selection, sobol_sur, sobol_ana,
                                    agreement, fidelity, timing,
                                    args.n_samples, artifacts)
            except Exception as exc:  # noqa: BLE001 -- tracking must not kill results
                mlflow_note = f"mlflow logging failed: {exc}"
    result["mlflow"] = {"experiment": "fem_sobol_sensitivity",
                        "run_id": run_id, "note": mlflow_note}
    result["elapsed_seconds"] = round(time.perf_counter() - t_start, 2)

    json_path = args.outdir / "sobol_indices.json"
    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2, ensure_ascii=False)
    print(f"[sobol] JSON -> {json_path}")

    # -- DVC-stage JSON (legacy schema) + bar chart ---------------------------
    if not args.skip_dvc_json:
        SOLVER_RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        legacy_outputs = {}
        for out_name in OUTPUT_NAMES:
            s = sobol_sur[out_name]
            legacy_outputs[LEGACY_OUTPUT_KEYS[out_name]] = {
                "S1": [round(s["S1"][p], 6) for p in PARAM_NAMES],
                "ST": [round(s["ST"][p], 6) for p in PARAM_NAMES],
                "S1_conf": [round(s["S1_conf"][p], 6) for p in PARAM_NAMES],
                "ST_conf": [round(s["ST_conf"][p], 6) for p in PARAM_NAMES],
            }
        legacy = {
            "method": "sobol",
            "n_samples": args.n_samples,
            "n_evaluations": int(n_evals),
            "elapsed_seconds": result["elapsed_seconds"],
            "parameters": PARAM_NAMES,
            "outputs": legacy_outputs,
            "evaluator": {
                "type": "field_surrogate",
                "model": model_name,
                "artifact": f"data/models/fem/{model_name}_fields.joblib",
                "dataset_conventions": "data/training/fem (targets FEM)",
                "details": _repo_rel(json_path),
                "note": ("Substitui a avaliação analítica legada (janela fixa "
                         "de 10 s) pelo melhor surrogate de campos treinado no "
                         "dataset FEM; ver hypothesis_check no JSON detalhado."),
            },
            "confidence_level": CONF_LEVEL,
            "seed": SEED,
            "generated_at": started_at,
            "raw_data": {
                "parameter_sets": x_phys.tolist(),
                "max_displacement": y_sur["settlement"].tolist(),
                "max_pressure": y_sur["max_pressure"].tolist(),
                "consolidation_time": y_sur["t90"].tolist(),
            },
        }
        dvc_json = SOLVER_RESULTS_DIR / "sensitivity_results.json"
        with open(dvc_json, "w", encoding="utf-8") as fh:
            json.dump(legacy, fh, indent=2, ensure_ascii=False)
        plot_dvc_bar_chart(sobol_sur, SOLVER_RESULTS_DIR / "sensitivity_bar_chart.png")
        print(f"[sobol] DVC stage JSON -> {dvc_json}")

    # -- console summary -------------------------------------------------------
    print("\n=== Sobol (surrogato) -- S1 / ST [IC95] ===")
    for out_name in OUTPUT_NAMES:
        s = sobol_sur[out_name]
        print(f"\n  {out_name}  (dominante ST: {s['dominant_by_ST']}; "
              f"soma S1 = {s['sum_S1']:.3f})")
        for p in PARAM_NAMES:
            print(f"    {p:18s} S1={s['S1'][p]:+.4f}±{s['S1_conf'][p]:.4f}  "
                  f"ST={s['ST'][p]:+.4f}±{s['ST_conf'][p]:.4f}  "
                  f"(ana: S1={sobol_ana[out_name]['S1'][p]:+.4f}, "
                  f"ST={sobol_ana[out_name]['ST'][p]:+.4f})")
    print("\n=== Hipóteses ===")
    for key, block in hypotheses.items():
        verdict = block.get("confirmada")
        tag = ("CONFIRMADA" if verdict else "REFUTADA") if verdict is not None else "info"
        print(f"  {key}: dominante = {block['parametro_dominante_ST']} [{tag}]")
    print(f"\n[sobol] done in {result['elapsed_seconds']} s; mlflow: {mlflow_note}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
