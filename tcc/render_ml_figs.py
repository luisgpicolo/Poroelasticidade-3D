# -*- coding: utf-8 -*-
"""Renderiza (no host) as figuras de Machine Learning dos TCCs Poro3D.

Fontes de dados (todas REAIS, nada re-digitado):
  * resultados/ml/comparacao/comparacao_modelos.json
  * resultados/ml/uq/uq_summary.json
  * resultados/ml/sobol/sobol_indices.json
  * resultados/ml/xai/{xai_resumo.json, fisica_referencia.json, shap_valores.npz}
  * tcc-assets/renders/_data/ml_render_data.npz  (predicoes geradas no
    container poro3d-train por tcc/extract_ml_render_data.py, seed 42)
  * tcc-assets/renders/_data/mlflow_histories.json (historicos por epoca/step
    do MLflow em http://localhost:5000)
  * data/training/fem/{features.npy, training_data.h5, metadata.json}

Estilo: tcc/plot_style_ptbr.py (sem grade, sem spines sup./dir., 300 dpi,
VIRGULA decimal em todos os numeros), com Arial <= 11 pt (setup_tcc), sem
titulo interno e com letras A, B, C... no canto superior esquerdo de cada
painel das figuras multipainel (Manual USP/Esalq, 15.1 e Tab. 8).

Saida: tcc-assets/renders/ml_*.png
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))

import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.lines import Line2D  # noqa: E402
from matplotlib.patches import Patch  # noqa: E402

import plot_style_ptbr as ps  # noqa: E402

OUT = REPO / "tcc-assets" / "renders"
DATA = OUT / "_data"
ML = REPO / "resultados" / "ml"

MODELS = ("gp", "mlp", "rf", "pinn", "fno")
MODEL_SHORT = {"gp": "GP", "mlp": "MLP", "rf": "RF",
               "pinn": "PINN", "fno": "FNO"}
MODEL_LONG = {"gp": "Processo Gaussiano", "mlp": "Rede Neural MLP",
              "rf": "Floresta Aleatória", "pinn": "PINN (DeepXDE)",
              "fno": "FNO 2D"}
MODEL_COLOR = dict(zip(MODELS, ps.PALETTE))
FIELD_VARS = ("pressure", "displacement", "von_mises")
FIELD_TITLE = {"pressure": "Pressão de poro",
               "displacement": "Deslocamento $u_z$",
               "von_mises": "Tensão de von Mises"}
FIELD_UNIT = {"pressure": "kPa", "displacement": "mm", "von_mises": "kPa"}
FIELD_SCALE = {"pressure": 1e-3, "displacement": 1e3, "von_mises": 1e-3}
SCALARS = ("settlement", "max_pressure", "t90")
SCALAR_TITLE = {"settlement": "Recalque final",
                "max_pressure": "Pressão máxima",
                "t90": "Tempo de consolidação $t_{90}$"}
SCALAR_UNIT = {"settlement": "mm", "max_pressure": "kPa", "t90": "s"}
SCALAR_SCALE = {"settlement": 1e3, "max_pressure": 1e-3, "t90": 1.0}
PARAMS = ("permeability", "young_modulus", "poisson_ratio",
          "biot_coefficient", "porosity")
PARAM_TITLE = {"permeability": r"$\log_{10}\,k$ [m²]",
               "young_modulus": r"$\log_{10}\,E$ [Pa]",
               "poisson_ratio": r"$\nu$ [adimensional]",
               "biot_coefficient": r"$\alpha$ [adimensional]",
               "porosity": r"$\phi$ [adimensional]"}
ADIM = "[adimensional]"
LETRAS = "ABCDEF"


def setup_tcc() -> None:
    """Estilo do plot_style_ptbr com Arial (Manual, Tab. 8: títulos dos
    eixos em Arial de até 11 pt)."""
    ps.setup()
    plt.rcParams.update({
        "font.family": "Arial",
        "mathtext.fontset": "custom",
        "mathtext.rm": "Arial",
        "mathtext.it": "Arial:italic",
        "mathtext.bf": "Arial:bold",
        "mathtext.fallback": "stixsans",
    })


def painel(ax, k: int) -> None:
    """Letra maiúscula no canto superior esquerdo do painel, sem parênteses
    nem ponto (Manual, 15.1)."""
    ax.text(0.0, 1.03, LETRAS[k], transform=ax.transAxes, fontsize=11,
            fontweight="bold", ha="left", va="bottom", color="black")
PARAM_SHORT = {"permeability": r"$\log_{10}k$",
               "young_modulus": r"$\log_{10}E$",
               "poisson_ratio": r"$\nu$",
               "biot_coefficient": r"$\alpha$",
               "porosity": r"$\phi$"}
XAI_FEATURES = ("log10(k)", "log10(E)", "nu", "alpha", "phi")
XAI_FEATURE_TITLE = {"log10(k)": r"$\log_{10}k$", "log10(E)": r"$\log_{10}E$",
                     "nu": r"$\nu$", "alpha": r"$\alpha$", "phi": r"$\phi$"}


def jload(p: Path) -> dict:
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def spearman_rho(x: np.ndarray, y: np.ndarray) -> float:
    rx = np.argsort(np.argsort(x)).astype(float)
    ry = np.argsort(np.argsort(y)).astype(float)
    return float(np.corrcoef(rx, ry)[0, 1])


def rel_l2_per_sample(pred: np.ndarray, true: np.ndarray) -> np.ndarray:
    """(n, T, Z) -> (n,) L2 relativo por amostra."""
    num = np.sqrt(((pred - true) ** 2).sum(axis=(1, 2)))
    den = np.sqrt((true ** 2).sum(axis=(1, 2)))
    return num / den


# ====================================================================== #
# 1. comparacao 5 modelos: barras R2 e L2
# ====================================================================== #
def fig_comparacao_barras(cmp_json: dict) -> str:
    name = "ml_comparacao_r2_l2_barras.png"
    fig, axes = plt.subplots(1, 2, figsize=(9.6, 3.6))
    width = 0.24
    xs = np.arange(len(MODELS))
    var_colors = dict(zip(FIELD_VARS, ps.PALETTE))
    for j, v in enumerate(FIELD_VARS):
        r2 = [cmp_json["modelos"][m]["fields_test"]["per_variable"][v]["r2"]
              for m in MODELS]
        l2 = [100 * cmp_json["modelos"][m]["fields_test"]["per_variable"][v]
              ["rel_l2"] for m in MODELS]
        axes[0].bar(xs + (j - 1) * width, r2, width,
                    color=var_colors[v], label=FIELD_TITLE[v])
        axes[1].bar(xs + (j - 1) * width, l2, width, color=var_colors[v])
    axes[0].set_ylim(0.98, 1.0006)
    axes[0].set_yticks([0.98, 0.985, 0.99, 0.995, 1.0])
    axes[0].set_ylabel("Coeficiente $R^2$ (teste)")
    axes[0].axhline(1.0, color="0.6", lw=0.8, ls=":")
    axes[0].legend(loc="lower right", fontsize=8)
    axes[1].axhline(10.0, color=ps.PALETTE[1], lw=1.0, ls="--")
    axes[1].text(4.35, 10.25, "critério: 10%", fontsize=8,
                 color=ps.PALETTE[1], ha="right")
    axes[1].set_ylabel("Erro $L^2$ relativo global (teste) [%]")
    axes[1].set_ylim(0, 11.5)
    for k, ax in enumerate(axes):
        ax.set_xticks(xs)
        ax.set_xticklabels([MODEL_SHORT[m] for m in MODELS])
        ps.style_axes(ax)
        ps.comma_axis(ax, "y")
        painel(ax, k)
    fig.tight_layout(w_pad=2.0)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 2. dispersao acuracia x tempo + fronteira de Pareto
# ====================================================================== #
def fig_pareto(cmp_json: dict) -> str:
    name = "ml_pareto_acuracia_tempo.png"
    pts = {}
    for m in MODELS:
        blk = cmp_json["modelos"][m]
        pts[m] = (blk["timing"]["t_per_sample_ms_mean"],
                  100 * blk["fields_test"]["aggregate"]["rel_l2"])
    fem_ms = cmp_json["baseline_fem"]["s_por_amostra"] * 1e3

    fig, ax = plt.subplots(figsize=(6.6, 4.0))
    for m, (t, e) in pts.items():
        ax.scatter(t, e, s=70, color=MODEL_COLOR[m], zorder=3)
        if m == "gp":
            ax.annotate(MODEL_SHORT[m], (t, e), xytext=(t * 1.3, e * 1.12),
                        fontsize=9, color=MODEL_COLOR[m], fontweight="bold")
        else:
            ax.annotate(MODEL_SHORT[m], (t, e), xytext=(t * 1.25, e),
                        fontsize=9, color=MODEL_COLOR[m], fontweight="bold",
                        va="center")
    # fronteira de Pareto (min tempo, min erro)
    order = sorted(pts.values())
    front, best = [], np.inf
    for t, e in order:
        if e < best:
            front.append((t, e))
            best = e
    ax.step([f[0] for f in front] + [fem_ms],
            [f[1] for f in front] + [front[-1][1]],
            where="post", color="0.45", lw=1.0, ls="--", zorder=2)
    ax.axvline(fem_ms, color="0.25", lw=1.2, ls=":")
    ax.text(fem_ms * 0.82, 4.5,
            f"MEF: {ps.fmt(fem_ms/1e3, 2)} s por amostra", rotation=90,
            fontsize=8, color="0.25", va="top", ha="right")
    sp = cmp_json["modelos"]["gp"]["timing"]["speedup_vs_fem"]
    ax.annotate("fronteira de Pareto\n(GP: aceleração de " +
                ps.fmt(sp / 1e3, 1) + r"$\times 10^{3}$ sobre o MEF)",
                xy=(pts["gp"][0] * 1.6, pts["gp"][1]),
                xytext=(pts["gp"][0] * 8, pts["gp"][1] * 1.55),
                fontsize=8, color="0.35", va="center",
                arrowprops=dict(arrowstyle="-", color="0.55", lw=0.7))
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_ylim(0.14, 9.0)
    ax.set_xlabel("Tempo de inferência por amostra [ms]")
    ax.set_ylabel("Erro $L^2$ relativo agregado (teste) [%]")
    ps.style_axes(ax)
    ps.log_comma_axis(ax, "x")
    ps.fixed_ticks(ax, [0.2, 0.5, 1, 2, 5], axis="y")
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 3-4. predito vs real dos classicos (escalares e campos)
# ====================================================================== #
def fig_classicos_escalares(npz) -> str:
    name = "ml_classicos_predito_vs_real_escalares.png"
    true = npz["scalars_true"]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.4))
    for j, t in enumerate(SCALARS):
        ax = axes[j]
        sc = SCALAR_SCALE[t]
        yt = np.abs(true[:, j]) * sc
        lo, hi = yt.min() / 1.4, yt.max() * 1.4
        ax.plot([lo, hi], [lo, hi], color="0.4", lw=0.9, ls="--", zorder=1)
        for m in ("gp", "mlp", "rf"):
            yp = np.abs(npz[f"scalars_pred_{m}"][:, j]) * sc
            ax.scatter(yt, yp, s=12, alpha=0.65, lw=0,
                       color=MODEL_COLOR[m], label=MODEL_SHORT[m], zorder=2)
        ax.set_xscale("log")
        ax.set_yscale("log")
        ax.set_xlim(lo, hi)
        ax.set_ylim(lo, hi)
        ax.set_xlabel(f"{SCALAR_TITLE[t]}, MEF [{SCALAR_UNIT[t]}]")
        ax.set_ylabel(f"Predito pelo substituto [{SCALAR_UNIT[t]}]")
        if j == 0:
            ax.legend(loc="upper left", fontsize=8, handletextpad=0.1)
        ps.style_axes(ax)
        ps.log_comma_axis(ax, "both")
        painel(ax, j)
    fig.tight_layout(w_pad=1.6)
    ps.save(fig, OUT / name)
    return name


def _pred_vs_real_campos(npz, models: list[str], fname: str,
                         cmp_json: dict | None = None,
                         annotate_model: str | None = None) -> str:
    true = npz["true_fields"].astype(np.float64)
    rng = np.random.default_rng(42)
    idx = rng.choice(true[..., 0].size, size=3500, replace=False)
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.4))
    for j, v in enumerate(FIELD_VARS):
        ax = axes[j]
        sc = FIELD_SCALE[v]
        yt_full = true[..., j].ravel() * sc
        lo, hi = yt_full.min(), yt_full.max()
        pad = 0.05 * (hi - lo)
        ax.plot([lo - pad, hi + pad], [lo - pad, hi + pad], color="0.4",
                lw=0.9, ls="--", zorder=1)
        for m in models:
            yp = npz[f"pred_{m}"][..., j].astype(np.float64).ravel() * sc
            ax.scatter(yt_full[idx], yp[idx], s=7, alpha=0.5, lw=0,
                       color=MODEL_COLOR[m], label=MODEL_SHORT[m], zorder=2)
        if annotate_model and cmp_json:
            blk = cmp_json["modelos"][annotate_model]["fields_test"][
                "per_variable"][v]
            ax.text(0.03, 0.97,
                    "$R^2$ = " + ps.fmt(blk["r2"], 4) + "\n$L^2$ rel. = " +
                    ps.fmt(100 * blk["rel_l2"], 2) + " %",
                    transform=ax.transAxes, va="top", fontsize=8)
        ax.set_xlabel(f"{FIELD_TITLE[v]}, MEF [{FIELD_UNIT[v]}]")
        ax.set_ylabel(f"Predito [{FIELD_UNIT[v]}]")
        if j == 0 and len(models) > 1:
            ax.legend(loc="lower right", fontsize=8, handletextpad=0.1)
        ps.style_axes(ax)
        ps.comma_axis(ax)
        painel(ax, j)
    fig.tight_layout(w_pad=1.6)
    ps.save(fig, OUT / fname)
    return fname


# ====================================================================== #
# 6. FNO perfis exemplo
# ====================================================================== #
def _profiles(npz, model_key: str, fname: str, model_label: str) -> str:
    z = npz["z_coords"]
    t_norm = npz["t_normalized"]
    row = int(npz["band_sample_rows"][0])          # amostra interior
    t_idx = [1, 5, 12, 24]
    cmap = plt.get_cmap("viridis")
    colors = [cmap(x) for x in np.linspace(0.05, 0.82, len(t_idx))]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.6), sharey=True)
    for j, v in enumerate(FIELD_VARS):
        ax = axes[j]
        sc = FIELD_SCALE[v]
        for c, ti in zip(colors, t_idx):
            tv = 2.0 * t_norm[ti]
            ax.plot(npz["true_fields"][row, ti, :, j] * sc, z, color=c,
                    lw=1.6, label=f"MEF, $T_v$ = {ps.fmt(tv, 2)}")
            ax.plot(npz[f"pred_{model_key}"][row, ti, :, j] * sc, z,
                    color=c, lw=1.3, ls="--", marker="o", ms=2.6,
                    markevery=4,
                    label=f"{model_label}, $T_v$ = {ps.fmt(tv, 2)}")
        ax.set_xlabel(f"{FIELD_TITLE[v]} [{FIELD_UNIT[v]}]")
        ps.style_axes(ax)
        ps.comma_axis(ax)
        painel(ax, j)
    axes[0].set_ylabel("Coordenada $z$ [m]")
    handles = ([Line2D([], [], color="0.2", lw=1.6, label="MEF"),
                Line2D([], [], color="0.2", lw=1.3, ls="--", marker="o",
                       ms=2.6, label=model_label)] +
               [Line2D([], [], color=c, lw=2.2,
                       label="$T_v$ = " + ps.fmt(2.0 * t_norm[ti], 2))
                for c, ti in zip(colors, t_idx)])
    axes[2].legend(handles=handles, loc="center right", fontsize=8,
                   labelspacing=0.3)
    fig.tight_layout(w_pad=1.2)
    ps.save(fig, OUT / fname)
    return fname


# ====================================================================== #
# 7. curva de treino do FNO (MLflow)
# ====================================================================== #
def fig_fno_treino(mlf: dict) -> str:
    name = "ml_fno_curva_treino.png"
    h = mlf["runs"]["fno_final"]["history"]
    ep_t = [p["step"] for p in h["train_loss"]]
    tr = [p["value"] for p in h["train_loss"]]
    ep_v = [p["step"] for p in h["val_loss"]]
    va = [p["value"] for p in h["val_loss"]]
    best_ep = int(ep_v[int(np.argmin(va))])
    fig, ax = plt.subplots(figsize=(6.6, 3.8))
    ax.plot(ep_t, tr, color=ps.PALETTE[0], label="treino")
    ax.plot(ep_v, va, color=ps.PALETTE[1], label="validação")
    ax.axvline(best_ep, color="0.4", lw=0.9, ls=":")
    ax.text(best_ep - 0.6, max(tr) * 0.8,
            f"melhor época: {best_ep}\n$L^2$ rel. val. = " +
            ps.fmt(min(va), 3), fontsize=8, color="0.3", ha="right")
    ax.set_yscale("log")
    ax.set_xlabel("Época")
    ax.set_ylabel("Perda: $L^2$ relativo médio\n(campos normalizados)")
    ax.legend()
    ps.style_axes(ax)
    ps.comma_axis(ax, "x")
    ps.fixed_ticks(ax, [0.1, 0.2, 0.3, 0.5], axis="y")
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 8. PINN perdas dados x fisica (MLflow)
# ====================================================================== #
def fig_pinn_perdas(mlf: dict) -> str:
    name = "ml_pinn_perdas_dados_fisica.png"
    h = mlf["runs"]["pinn_final"]["history"]
    w_pde = mlf["runs"]["pinn_final"]["params"].get("w_pde", "?")
    fig, ax = plt.subplots(figsize=(6.4, 3.6))
    series = [("loss_data_train", "perda de dados (EQM)", ps.PALETTE[0]),
              ("loss_pde_train", "perda física (resíduo da equação)",
               ps.PALETTE[1]),
              ("val_mse", "EQM de validação", ps.PALETTE[2])]
    for key, label, color in series:
        st = [p["step"] for p in h[key]]
        vv = [p["value"] for p in h[key]]
        ax.plot(st, vv, color=color, label=label)
    ax.set_yscale("log")
    ax.set_xlabel("Iteração (Adam)")
    ax.set_ylabel("Perda (campos normalizados)")
    ax.text(0.98, 0.97, "$w_{pde}$ = " + ps.fmt(float(w_pde), 1),
            transform=ax.transAxes, ha="right", va="top", fontsize=9)
    ax.legend(loc="lower left", fontsize=8)
    ps.style_axes(ax)
    ps.comma_axis(ax, "x")
    ps.log_comma_axis(ax, "y")
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 10-11. UQ: incerteza vs distancia a borda
# ====================================================================== #
def fig_uq_sigma_campos(uqj: dict) -> str:
    name = "ml_uq_incerteza_vs_distancia_campos.png"
    per = uqj["per_sample"]
    d_border = np.asarray(per["test_d_border"])
    hyp = uqj["hypothesis_border"]["per_model"]
    rows = [("gp_fields", "gp_fields", "GP (posterior exata)",
             ps.PALETTE[0]),
            ("fno_mc", "fno_mc", "FNO (MC Dropout)", ps.PALETTE[3])]
    fig, axes = plt.subplots(2, 3, figsize=(10.2, 6.2))
    for i, (key, hkey, label, color) in enumerate(rows):
        for j, v in enumerate(FIELD_VARS):
            ax = axes[i, j]
            sig = np.asarray(per["sigma_mean_per_sample"][key][v]) \
                * FIELD_SCALE[v]
            ax.scatter(d_border, sig, s=14, alpha=0.7, lw=0, color=color)
            ax.set_yscale("log")
            hb = hyp[hkey][v]["test_neg_border"]
            p_lab = ("$p$ < 0,001" if hb["p_value"] < 1e-3
                     else "$p$ = " + ps.fmt(hb["p_value"], 3))
            ax.text(0.97, 0.95, r"$\rho(\sigma,-d)$ = " +
                    ps.fmt(hb["rho"], 2) + "\n" + p_lab,
                    transform=ax.transAxes, ha="right", va="top",
                    fontsize=8)
            painel(ax, 3 * i + j)
            if i == 1:
                ax.set_xlabel(f"Distância $d$ à borda {ADIM}")
            if j == 0:
                ax.set_ylabel(f"{label}\n$\\sigma$ médio "
                              f"[{FIELD_UNIT[v]}]")
            else:
                ax.set_ylabel(f"$\\sigma$ médio [{FIELD_UNIT[v]}]",
                              fontsize=8)
            ps.style_axes(ax)
            ps.comma_axis(ax, "x")
            ps.log_comma_axis(ax, "y")
    fig.tight_layout(h_pad=1.6, w_pad=1.2)
    ps.save(fig, OUT / name)
    return name


def fig_uq_sigma_escalares(npz, meta: dict) -> str:
    name = "ml_uq_incerteza_vs_distancia_escalares.png"
    d_border = npz["d_border"]
    sig = npz["gp_sc_sigma"]
    order = meta["gp_sc_order"]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.3))
    for j, t in enumerate(SCALARS):
        ax = axes[j]
        col = order.index(t)
        s = sig[:, col]
        ax.scatter(d_border, s, s=14, alpha=0.7, lw=0, color=ps.PALETTE[0])
        rho = spearman_rho(-d_border, s)
        ax.text(0.97, 0.95, r"$\rho(\sigma,-d)$ = " + ps.fmt(rho, 2),
                transform=ax.transAxes, ha="right", va="top", fontsize=8)
        ax.set_yscale("log")
        ax.set_xlabel(f"Distância $d$ à borda {ADIM}")
        if j == 0:
            ax.set_ylabel(r"$\sigma$ posterior do GP"
                          "\n($\\log_{10}$ do alvo)")
        ps.style_axes(ax)
        ps.comma_axis(ax, "x")
        ps.log_comma_axis(ax, "y")
        painel(ax, j)
    fig.tight_layout(w_pad=1.4)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 12-13. UQ: perfis com bandas (GP posterior / FNO MC Dropout)
# ====================================================================== #
def _bands(npz, extra, which: str, fname: str) -> str:
    """Perfis em z com bandas +-2 sigma nas amostras de teste 76 e 275
    (as mesmas da figura original de resultados/ml/uq), em dois instantes
    adimensionais (Tv = 0,2 e 1,0)."""
    z = npz["z_coords"]
    t_norm = npz["t_normalized"]
    test_idx = npz["test_indices"]
    t_ids = [4, 24]                            # Tv = 0,2 / 1,0
    t_colors = [ps.PALETTE[0] if which == "gp" else ps.PALETTE[3], "0.45"]
    mlab = "GP" if which == "gp" else "FNO (MC Dropout)"
    globals_sel = [int(g) for g in extra["global_indices"]]
    fig, axes = plt.subplots(2, 3, figsize=(10.2, 6.4), sharey=True)
    for i, g in enumerate(globals_sel):
        row = int(np.where(test_idx == g)[0][0])
        dlab = ps.fmt(float(npz["d_border"][row]), 2)
        for j, v in enumerate(FIELD_VARS):
            ax = axes[i, j]
            sc = FIELD_SCALE[v]
            for c, ti in zip(t_colors, t_ids):
                tv_lab = ps.fmt(2.0 * t_norm[ti], 1)
                true = npz["true_fields"][row, ti, :, j] * sc
                if which == "gp":
                    mu = npz[f"gp_mu_{v}"][row, ti] * sc
                    sg = npz[f"gp_sigma_{v}"][row, ti] * sc
                else:
                    mu = extra["fno_mc_mean"][i, ti, :, j] * sc
                    sg = extra["fno_mc_std"][i, ti, :, j] * sc
                ax.fill_betweenx(z, mu - 2 * sg, mu + 2 * sg, color=c,
                                 alpha=0.3, lw=0)
                ax.plot(mu, z, color=c, lw=1.5,
                        label=f"{mlab}, $T_v$ = {tv_lab}")
                ax.plot(true, z, color=c, lw=0, marker="o", ms=3,
                        markevery=2, markerfacecolor="none",
                        markeredgecolor=c, markeredgewidth=0.9,
                        label=f"MEF, $T_v$ = {tv_lab}")
            painel(ax, 3 * i + j)
            ax.set_xlabel(f"{FIELD_TITLE[v]} [{FIELD_UNIT[v]}]")
            if j == 0:
                ax.set_ylabel(f"teste nº {g} ($d$ = {dlab})\n"
                              "coordenada $z$ [m]")
            if i == 0 and j == 1:
                handles = ax.get_legend_handles_labels()[0][:4]
                labels = ax.get_legend_handles_labels()[1][:4]
                handles.append(Patch(color=t_colors[0], alpha=0.3))
                labels.append(r"banda $\pm 2\sigma$")
                ax.legend(handles, labels, loc="upper left", fontsize=7,
                          labelspacing=0.3)
            ps.style_axes(ax)
            ps.comma_axis(ax)
    fig.tight_layout(h_pad=1.6, w_pad=1.0)
    ps.save(fig, OUT / fname)
    return fname


# ====================================================================== #
# 14. UQ: calibracao
# ====================================================================== #
def fig_uq_calibracao(uqj: dict) -> str:
    name = "ml_uq_calibracao.png"
    cal = uqj["calibration"]
    nominal = cal["nominal_levels"]
    panels = [("gp_fields", "GP, campos", FIELD_VARS, FIELD_TITLE),
              ("gp_scalars", "GP, escalares", SCALARS, SCALAR_TITLE),
              ("fno_fields", "FNO com MC Dropout, campos", FIELD_VARS,
               FIELD_TITLE)]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.5))
    for k, (key, label, targets, titles) in enumerate(panels):
        ax = axes[k]
        ax.plot([0.45, 1.0], [0.45, 1.0], color="0.4", lw=0.9, ls="--")
        for j, t in enumerate(targets):
            cov = cal[key][t]
            emp = [cov[f"{lv:.4f}"] for lv in nominal]
            ax.plot(nominal, emp, marker="o", ms=4, lw=1.4,
                    color=ps.PALETTE[j], label=titles[t])
        ax.set_xlim(0.45, 1.02)
        ax.set_ylim(0.1, 1.02)
        painel(ax, k)
        ax.set_xlabel("Cobertura nominal")
        if k == 0:
            ax.set_ylabel("Cobertura empírica")
        ax.legend(loc="upper left" if key == "fno_fields"
                  else "lower right", fontsize=7)
        ps.style_axes(ax)
        ps.comma_axis(ax)
    fig.tight_layout(w_pad=1.4)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 15. UQ: sigma dentro vs fora do dominio de treino
# ====================================================================== #
def fig_uq_dentro_fora(uqj: dict) -> str:
    name = "ml_uq_sigma_dentro_fora.png"
    per = uqj["per_sample"]
    rows = [("gp_fields", "GP (posterior exata)", ps.PALETTE[0]),
            ("fno_mc", "FNO (MC Dropout)", ps.PALETTE[3])]
    fig, axes = plt.subplots(2, 3, figsize=(9.8, 6.0))
    for i, (key, label, color) in enumerate(rows):
        for j, v in enumerate(FIELD_VARS):
            ax = axes[i, j]
            dentro = np.asarray(per["sigma_mean_per_sample"][key][v]) \
                * FIELD_SCALE[v]
            fora = np.asarray(
                per["sigma_mean_per_sample_extra"][key][v]) * FIELD_SCALE[v]
            bp = ax.boxplot([dentro, fora], widths=0.5, patch_artist=True,
                            medianprops=dict(color="0.15"),
                            flierprops=dict(marker="o", ms=2.5,
                                            markerfacecolor="0.5",
                                            markeredgecolor="none"))
            for patch, alpha in zip(bp["boxes"], (0.45, 0.8)):
                patch.set_facecolor(color)
                patch.set_alpha(alpha)
                patch.set_edgecolor("0.2")
            ratio = float(np.mean(fora) / np.mean(dentro))
            ax.text(0.04, 0.97, "razão fora/dentro = " + ps.fmt(ratio, 2),
                    transform=ax.transAxes, ha="left", va="top",
                    fontsize=8)
            ax.set_yscale("log")
            ax.set_xticks([1, 2])
            ax.set_xticklabels(["dentro\n(teste, n = 75)",
                                "fora\n(extrapolação, n = 94)"], fontsize=8)
            painel(ax, 3 * i + j)
            if j == 0:
                ax.set_ylabel(f"{label}\n$\\sigma$ médio "
                              f"[{FIELD_UNIT[v]}]")
            else:
                ax.set_ylabel(f"$\\sigma$ médio [{FIELD_UNIT[v]}]",
                              fontsize=8)
            ps.style_axes(ax)
            ps.log_comma_axis(ax, "y")
    fig.tight_layout(h_pad=1.8, w_pad=1.2)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 16-17. XAI: importancia SHAP global e comparacao com a fisica
# ====================================================================== #
def fig_shap_global(xai: dict) -> str:
    name = "ml_xai_shap_importancia_global.png"
    results = xai["shap"]["results"]
    models = ("gp", "mlp", "rf")
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.4), sharex=False)
    xs = np.arange(len(XAI_FEATURES))
    width = 0.26
    for j, t in enumerate(SCALARS):
        ax = axes[j]
        for k, m in enumerate(models):
            vals = [results[f"{m}__{t}"]["mean_abs_shap"][f]
                    for f in XAI_FEATURES]
            ax.bar(xs + (k - 1) * width, vals, width,
                   color=MODEL_COLOR[m], label=MODEL_SHORT[m])
        ax.set_xticks(xs)
        ax.set_xticklabels([XAI_FEATURE_TITLE[f] for f in XAI_FEATURES])
        painel(ax, j)
        if j == 0:
            ax.set_ylabel("|SHAP| médio\n($\\log_{10}$ do alvo)")
            ax.legend(fontsize=8)
        ps.style_axes(ax)
        ps.comma_axis(ax, "y")
    fig.tight_layout(w_pad=1.4)
    ps.save(fig, OUT / name)
    return name


def fig_shap_vs_analitico(xai: dict, fis: dict) -> str:
    name = "ml_xai_shap_vs_analitico.png"
    results = xai["shap"]["results"]
    ana = fis["shap_analytic"]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.4))
    xs = np.arange(len(XAI_FEATURES))
    width = 0.36
    for j, t in enumerate(SCALARS):
        ax = axes[j]
        v_gp = [results[f"gp__{t}"]["mean_abs_shap"][f]
                for f in XAI_FEATURES]
        v_an = [ana[t]["mean_abs_shap"][f] for f in XAI_FEATURES]
        ax.bar(xs - width / 2, v_gp, width, color=ps.PALETTE[0],
               label="substituto GP")
        ax.bar(xs + width / 2, v_an, width, color="0.55",
               label="referência analítica")
        ax.set_xticks(xs)
        ax.set_xticklabels([XAI_FEATURE_TITLE[f] for f in XAI_FEATURES])
        painel(ax, j)
        if j == 0:
            ax.set_ylabel("|SHAP| médio\n($\\log_{10}$ do alvo)")
            ax.legend(fontsize=8)
        ps.style_axes(ax)
        ps.comma_axis(ax, "y")
    fig.tight_layout(w_pad=1.4)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 18-19. Sobol: barras S1/ST com IC e tornado
# ====================================================================== #
def fig_sobol_barras(sob: dict) -> str:
    name = "ml_sobol_s1_st_barras.png"
    surr = sob["sobol_surrogate"]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.5))
    xs = np.arange(len(PARAMS))
    width = 0.38
    for j, t in enumerate(SCALARS):
        ax = axes[j]
        s1 = [surr[t]["S1"][p] for p in PARAMS]
        s1c = [surr[t]["S1_conf"][p] for p in PARAMS]
        st = [surr[t]["ST"][p] for p in PARAMS]
        stc = [surr[t]["ST_conf"][p] for p in PARAMS]
        ax.bar(xs - width / 2, s1, width, yerr=s1c, capsize=2,
               color=ps.PALETTE[0], error_kw=dict(lw=0.8, ecolor="0.2"),
               label="$S_1$ (primeira ordem)")
        ax.bar(xs + width / 2, st, width, yerr=stc, capsize=2,
               color=ps.PALETTE[1], error_kw=dict(lw=0.8, ecolor="0.2"),
               label="$S_T$ (total)")
        ax.set_xticks(xs)
        ax.set_xticklabels([PARAM_SHORT[p] for p in PARAMS])
        top = max(1.05, max(s + c for s, c in zip(st, stc)) * 1.06,
                  max(s + c for s, c in zip(s1, s1c)) * 1.06)
        ax.set_ylim(-0.06, top)
        ax.axhline(0.0, color="0.5", lw=0.7)
        painel(ax, j)
        if j == 0:
            ax.set_ylabel(f"Índice de Sobol {ADIM}")
            ax.legend(fontsize=8, loc="upper right")
        ps.style_axes(ax)
        ps.comma_axis(ax, "y")
    fig.tight_layout(w_pad=1.4)
    ps.save(fig, OUT / name)
    return name


def fig_sobol_tornado(sob: dict) -> str:
    name = "ml_sobol_tornado.png"
    surr = sob["sobol_surrogate"]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.5), sharex=True)
    for j, t in enumerate(SCALARS):
        ax = axes[j]
        st = {p: surr[t]["ST"][p] for p in PARAMS}
        s1 = {p: surr[t]["S1"][p] for p in PARAMS}
        order = sorted(PARAMS, key=lambda p: st[p])
        ys = np.arange(len(order))
        ax.barh(ys, [max(st[p], 0) for p in order], height=0.62,
                color=ps.PALETTE[1], alpha=0.55, label="$S_T$ (total)")
        ax.barh(ys, [max(s1[p], 0) for p in order], height=0.62,
                color=ps.PALETTE[0], label="$S_1$ (primeira ordem)")
        for y, p in zip(ys, order):
            ax.text(max(st[p], 0) + 0.02, y, ps.fmt(st[p], 3), va="center",
                    fontsize=7.5, color="0.25")
        ax.set_yticks(ys)
        ax.set_yticklabels([PARAM_SHORT[p] for p in order])
        ax.set_xlim(0, 1.25)
        ax.set_xticks([0, 0.25, 0.5, 0.75, 1.0])
        painel(ax, j)
        ax.set_xlabel(f"Índice de Sobol {ADIM}")
        if j == 0:
            ax.legend(fontsize=8, loc="lower right")
        ps.style_axes(ax)
        ps.comma_axis(ax, "x")
    fig.tight_layout(w_pad=1.6)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 20. LHS: matriz de pares (cobertura do espaco)
# ====================================================================== #
def fig_lhs_pares() -> str:
    name = "ml_lhs_cobertura_pares.png"
    feats = np.load(REPO / "data/training/fem/features.npy")
    meta = jload(REPO / "data/training/fem/metadata.json")
    test_idx = set(meta["splits"]["test"])
    x = feats.copy()
    x[:, 0] = np.log10(x[:, 0])
    x[:, 1] = np.log10(x[:, 1])
    is_test = np.array([i in test_idx for i in range(len(x))])
    c_tr, c_te = ps.PALETTE[0], ps.PALETTE[1]
    n = len(PARAMS)
    fig, axes = plt.subplots(n, n, figsize=(9.2, 9.2))
    for i in range(n):
        for j in range(n):
            ax = axes[i, j]
            if i == j:
                ax.hist([x[~is_test, j], x[is_test, j]], bins=18,
                        stacked=True, color=[c_tr, c_te], alpha=0.85)
            elif i > j:
                ax.scatter(x[~is_test, j], x[~is_test, i], s=4, lw=0,
                           alpha=0.55, color=c_tr)
                ax.scatter(x[is_test, j], x[is_test, i], s=6, lw=0,
                           alpha=0.9, color=c_te)
            else:
                ax.axis("off")
                continue
            if i == n - 1:
                ax.set_xlabel(PARAM_TITLE[PARAMS[j]], fontsize=9)
            else:
                ax.set_xticklabels([])
            if j == 0 and i > 0:
                ax.set_ylabel(PARAM_TITLE[PARAMS[i]], fontsize=9)
            elif i == j == 0:
                ax.set_ylabel("contagem", fontsize=8)
            else:
                ax.set_yticklabels([])
            ax.tick_params(labelsize=7)
            ps.style_axes(ax)
            if i != j:
                ps.comma_axis(ax)
            else:
                ps.comma_axis(ax, "x")
    handles = [Patch(color=c_tr, label="treino + validação (n = 425)"),
               Patch(color=c_te, label="teste (n = 75)")]
    axes[0, n - 1].legend(handles=handles, loc="center", fontsize=9)
    axes[0, n - 1].axis("off")
    fig.tight_layout(h_pad=0.5, w_pad=0.5)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 21. espectro de valores singulares dos campos
# ====================================================================== #
def fig_svd_espectro() -> str:
    import h5py
    name = "ml_svd_espectro_campos.png"
    h5 = REPO / "data/training/fem/training_data.h5"
    if not h5.exists():
        # O HDF5 completo (500 amostras) nao fica no working tree; sem ele a
        # figura existente e mantida como esta (painel unico, sem titulo).
        return name + " (mantida: training_data.h5 ausente)"
    dsets = {"pressure": "pressure_fields",
             "displacement": "displacement_fields",
             "von_mises": "von_mises_fields"}
    fig, ax = plt.subplots(figsize=(6.6, 3.8))
    kmax = 30
    with h5py.File(REPO / "data/training/fem/training_data.h5", "r") as h:
        for j, (v, ds) in enumerate(dsets.items()):
            arr = h[ds][:].astype(np.float64)          # (500, 50, 33)
            flat = arr.reshape(arr.shape[0], -1)
            scale = np.abs(flat).max(axis=1, keepdims=True)
            s = np.linalg.svd(flat / scale, compute_uv=False)
            rel = s / s[0]
            ax.plot(np.arange(1, kmax + 1), rel[:kmax], marker="o", ms=3.5,
                    lw=1.4, color=ps.PALETTE[j], label=FIELD_TITLE[v])
            if v == "pressure":
                val2 = float(f"{rel[1]:.2g}")
                ax.annotate(r"$\sigma_2/\sigma_1$ = " + ps.fmt(val2),
                            xy=(2, rel[1]), xytext=(4.0, rel[1] * 2.2),
                            fontsize=8, color=ps.PALETTE[j],
                            arrowprops=dict(arrowstyle="-", color="0.6",
                                            lw=0.7))
    ax.set_yscale("log")
    ax.set_xlabel("Índice do valor singular $i$")
    ax.set_ylabel(r"$\sigma_i/\sigma_1$ (campos normalizados"
                  "\npor amostra, grade adimensional)")
    ax.legend(fontsize=9)
    ps.style_axes(ax)
    ps.comma_axis(ax, "x")
    ps.log_comma_axis(ax, "y")
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 22. amostra exemplo do dataset
# ====================================================================== #
def fig_amostra_exemplo(npz, meta: dict) -> str:
    name = "ml_amostra_exemplo_perfis.png"
    z = npz["z_coords"]
    t_norm = npz["t_normalized"]
    row = int(npz["band_sample_rows"][0])
    gidx = meta["band_samples"]["interior"]["global_index"]
    t_end = float(npz["sample_t_end"][row])
    t_idx = [1, 5, 12, 24, 49]
    cmap = plt.get_cmap("viridis")
    colors = [cmap(x) for x in np.linspace(0.05, 0.88, len(t_idx))]
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.6), sharey=True)
    for j, v in enumerate(FIELD_VARS):
        ax = axes[j]
        sc = FIELD_SCALE[v]
        for c, ti in zip(colors, t_idx):
            tv = 2.0 * t_norm[ti]
            ax.plot(npz["true_fields"][row, ti, :, j] * sc, z, color=c,
                    lw=1.6, label="$T_v$ = " + ps.fmt(tv, 2))
        ax.set_xlabel(f"{FIELD_TITLE[v]} [{FIELD_UNIT[v]}]")
        ps.style_axes(ax)
        ps.comma_axis(ax)
        painel(ax, j)
    axes[0].set_ylabel("Coordenada $z$ [m]")
    axes[2].legend(loc="center right", fontsize=8, labelspacing=0.3,
                   title="tempo adimensional", title_fontsize=8)
    axes[0].text(0.97, 0.03, f"amostra {gidx} (teste)\n$T$ = " +
                 ps.fmt(t_end, 1) + " s", transform=axes[0].transAxes,
                 fontsize=8, color="0.35", va="bottom", ha="right")
    fig.tight_layout(w_pad=1.2)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
# 23. erro L2 por amostra vs distancia a borda (GP e FNO)
# ====================================================================== #
def fig_erro_vs_distancia(npz) -> str:
    name = "ml_erro_vs_distancia_borda.png"
    d_border = npz["d_border"]
    true = npz["true_fields"].astype(np.float64)
    fig, axes = plt.subplots(1, 3, figsize=(10.2, 3.4))
    for j, v in enumerate(FIELD_VARS):
        ax = axes[j]
        for m, color in (("gp", ps.PALETTE[0]), ("fno", ps.PALETTE[3])):
            err = 100 * rel_l2_per_sample(
                npz[f"pred_{m}"][..., j].astype(np.float64), true[..., j])
            ax.scatter(d_border, err, s=14, alpha=0.7, lw=0, color=color,
                       label=MODEL_SHORT[m])
            rho = spearman_rho(-d_border, err)
            ax.text(0.97, 0.95 if m == "gp" else 0.86,
                    MODEL_SHORT[m] + r": $\rho(\mathrm{erro},-d)$ = " +
                    ps.fmt(rho, 2),
                    transform=ax.transAxes, ha="right", va="top",
                    fontsize=8, color=color)
        ax.set_yscale("log")
        painel(ax, j)
        ax.set_xlabel(f"Distância $d$ à borda {ADIM}")
        if j == 0:
            ax.set_ylabel("Erro $L^2$ relativo por amostra [%]")
            ax.legend(loc="lower left", fontsize=8)
        ps.style_axes(ax)
        ps.comma_axis(ax, "x")
        ps.log_comma_axis(ax, "y")
    fig.tight_layout(w_pad=1.4)
    ps.save(fig, OUT / name)
    return name


# ====================================================================== #
def main() -> None:
    setup_tcc()
    OUT.mkdir(parents=True, exist_ok=True)
    cmp_json = jload(ML / "comparacao/comparacao_modelos.json")
    uqj = jload(ML / "uq/uq_summary.json")
    sob = jload(ML / "sobol/sobol_indices.json")
    xai = jload(ML / "xai/xai_resumo.json")
    fis = jload(ML / "xai/fisica_referencia.json")
    mlf = jload(DATA / "mlflow_histories.json")
    npz = np.load(DATA / "ml_render_data.npz")
    meta = jload(DATA / "ml_render_data.meta.json")
    extra = np.load(DATA / "ml_bands_extra.npz")

    jobs = [
        lambda: fig_comparacao_barras(cmp_json),
        lambda: fig_pareto(cmp_json),
        lambda: fig_classicos_escalares(npz),
        lambda: _pred_vs_real_campos(npz, ["gp", "mlp", "rf"],
                                     "ml_classicos_predito_vs_real_campos"
                                     ".png"),
        lambda: _pred_vs_real_campos(npz, ["fno"],
                                     "ml_fno_predito_vs_real_campos.png",
                                     cmp_json, "fno"),
        lambda: _pred_vs_real_campos(npz, ["pinn"],
                                     "ml_pinn_predito_vs_real_campos.png",
                                     cmp_json, "pinn"),
        lambda: _profiles(npz, "fno", "ml_fno_perfis_exemplo.png", "FNO"),
        lambda: fig_fno_treino(mlf),
        lambda: fig_pinn_perdas(mlf),
        lambda: fig_uq_sigma_campos(uqj),
        lambda: fig_uq_sigma_escalares(npz, meta),
        lambda: _bands(npz, extra, "gp", "ml_uq_perfis_bandas_gp.png"),
        lambda: _bands(npz, extra, "fno", "ml_uq_perfis_bandas_fno.png"),
        lambda: fig_uq_calibracao(uqj),
        lambda: fig_uq_dentro_fora(uqj),
        lambda: fig_shap_global(xai),
        lambda: fig_shap_vs_analitico(xai, fis),
        lambda: fig_sobol_barras(sob),
        lambda: fig_sobol_tornado(sob),
        fig_lhs_pares,
        fig_svd_espectro,
        lambda: fig_amostra_exemplo(npz, meta),
        lambda: fig_erro_vs_distancia(npz),
    ]
    done, failed = [], []
    for job in jobs:
        try:
            done.append(job())
            print("ok  ", done[-1])
        except Exception as exc:  # noqa: BLE001
            import traceback
            failed.append(repr(exc))
            traceback.print_exc()
    print(f"\n{len(done)} figuras geradas em {OUT}")
    if failed:
        print(f"{len(failed)} FALHAS:")
        for f in failed:
            print("  -", f)
        sys.exit(1)


if __name__ == "__main__":
    main()
