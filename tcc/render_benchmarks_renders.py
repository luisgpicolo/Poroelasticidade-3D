# -*- coding: utf-8 -*-
"""Renderiza as 9 figuras de benchmark dos TCCs (Terzaghi, Mandel, Cryer)
em tcc-assets/renders/, a partir dos JSONs salvos pelos proprios benchmarks
(sem exigir DOLFINx). Estilo compartilhado: tcc/plot_style_ptbr.py
(pt-BR, virgula decimal, sem grade, spines esq/inf 1,5 pt, 300 dpi).

Uso (container poro3d-train, cwd=/repo):
    python tcc/render_benchmarks_renders.py
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.lines import Line2D

from plot_style_ptbr import (
    PALETTE,
    comma_axis,
    fixed_ticks,
    fmt,
    save,
    setup,
    style_axes,
)

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "tcc-assets", "renders")
os.makedirs(OUT, exist_ok=True)

setup()

GRAY = "#666666"
CRIT = 0.02  # criterio de aceitacao dos benchmarks (L2 relativo < 2%)


def jload(*parts):
    with open(os.path.join(REPO, *parts), encoding="utf-8") as fh:
        return json.load(fh)


def nan_array(seq):
    return np.array([np.nan if v is None else v for v in seq], dtype=float)


def legend_series_handles(labels_colors, marker="o"):
    """Handles: uma linha colorida por tempo + convencao Analitico/MEF."""
    handles = [
        Line2D([], [], color=c, lw=1.8, label=lab) for lab, c in labels_colors
    ]
    handles.append(Line2D([], [], color="black", lw=1.6, label="Analítico"))
    handles.append(
        Line2D([], [], color="black", lw=0, marker=marker, mfc="white",
               ms=5.5, label="MEF")
    )
    return handles


# =========================================================================
# 1. TERZAGHI
# =========================================================================

def terzaghi_perfis():
    d = jload("resultados", "terzaghi", "curves_profiles.json")
    fig, ax = plt.subplots(figsize=(5.5, 4.2))
    labels_colors = []
    for prof, color in zip(d["profiles"], PALETTE):
        z = np.asarray(prof["z"], dtype=float)
        ax.plot(prof["p_analytical_norm"], z, color=color, lw=1.8, zorder=2)
        ax.plot(prof["p_fem_norm"], z, ls="none", marker="o", ms=4.5,
                mfc="white", mec=color, mew=1.1, markevery=2, zorder=3)
        labels_colors.append((rf"$T_v$ = {fmt(prof['Tv_target'], 2)}", color))
    ax.set_xlabel(r"Pressão de poros normalizada $p/p_0$")
    ax.set_ylabel(r"Profundidade normalizada $z/H$")
    ax.set_xlim(-0.02, 1.05)
    ax.set_ylim(-0.02, 1.02)
    style_axes(ax)
    comma_axis(ax)
    ax.legend(handles=legend_series_handles(labels_colors),
              loc="lower right", handlelength=1.6, labelspacing=0.35)
    save(fig, os.path.join(OUT, "terzaghi_perfis_pressao_fem_analitico.png"))


def terzaghi_assentamento():
    d = jload("resultados", "terzaghi", "curves_settlement.json")
    tv = np.asarray(d["Tv"], dtype=float)
    s_fem = np.asarray(d["s_fem"], dtype=float) * 1e6      # m -> um
    s_ana = np.asarray(d["s_analytical"], dtype=float) * 1e6
    s_inf = d["s_inf"] * 1e6
    fig, ax = plt.subplots(figsize=(5.5, 3.6))
    ax.axhline(s_inf, color=GRAY, lw=1.0, ls=(0, (6, 4)), zorder=1)
    ax.text(tv[0] * 1.15, s_inf - 0.45,
            r"$s_\infty$ = " + fmt(s_inf, 1) + " µm",
            fontsize=9, color=GRAY, va="bottom")
    ax.plot(tv, s_ana, color=PALETTE[0], lw=1.8, zorder=2, label="Analítico")
    ax.plot(tv, s_fem, ls="none", marker="o", ms=4.5, mfc="white",
            mec=PALETTE[1], mew=1.1, markevery=4, zorder=3, label="MEF")
    ax.set_xscale("log")
    ax.set_xlabel(r"Fator tempo $T_v$")
    ax.set_ylabel("Assentamento superficial (µm)")
    ax.invert_yaxis()
    style_axes(ax)
    fixed_ticks(ax, [0.01, 0.03, 0.1, 0.3, 0.7], axis="x")
    comma_axis(ax, axis="y")
    ax.legend(loc="upper right", handlelength=1.6)
    save(fig, os.path.join(OUT, "terzaghi_assentamento_fem_analitico.png"))


def terzaghi_convergencia():
    d = jload("resultados", "terzaghi", "curves_convergence.json")
    h = np.asarray(d["h"], dtype=float)
    err = np.asarray(d["l2_aggregate"], dtype=float)
    fig, ax = plt.subplots(figsize=(5.0, 3.6))
    ax.axhline(CRIT, color=GRAY, lw=1.0, ls=(0, (6, 4)), zorder=1)
    ax.text(h.min() * 1.02, CRIT * 1.08, "critério de aceitação (2%)",
            fontsize=9, color=GRAY, va="bottom")
    ax.plot(h, err, color=PALETTE[0], lw=1.6, marker="s", ms=6,
            mfc="white", mec=PALETTE[0], mew=1.4, zorder=3)
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel(r"Tamanho característico do elemento $h$ (m)")
    ax.set_ylabel(r"Erro $L_2$ relativo agregado")
    style_axes(ax)
    fixed_ticks(ax, list(h), axis="x")
    fixed_ticks(ax, [0.004, 0.006, 0.01, 0.02], axis="y")
    ax.set_ylim(0.0035, 0.028)
    save(fig, os.path.join(OUT, "terzaghi_convergencia_malha_loglog.png"))


# =========================================================================
# 2. MANDEL
# =========================================================================

def _pico(bench, fname, xticks):
    d = jload("resultados", bench, "curva_pressao_central.json")
    tv_f = np.asarray(d["tv_fem"], dtype=float)
    p_f = np.asarray(d["p_fem_over_p0"], dtype=float)
    tv_a = np.asarray(d["tv_ana"], dtype=float)
    p_a = np.asarray(d["p_ana_over_p0"], dtype=float)
    fig, ax = plt.subplots(figsize=(5.5, 3.7))
    ax.axhline(1.0, color=GRAY, lw=0.9, ls=(0, (2, 3)), zorder=1)
    ax.plot(tv_a, p_a, color=PALETTE[0], lw=1.8, zorder=2, label="Analítico")
    ax.plot(tv_f, p_f, ls="none", marker="o", ms=4.0, mfc="white",
            mec=PALETTE[1], mew=1.0, markevery=max(1, len(tv_f) // 45),
            zorder=3, label="MEF")
    ax.set_xscale("log")
    ax.set_xlabel(r"Tempo adimensional $T_v$")
    ax.set_ylabel(r"Pressão central normalizada $p_c/p_0$")
    style_axes(ax)
    fixed_ticks(ax, xticks, axis="x")
    comma_axis(ax, axis="y")
    ax.legend(loc="lower left", handlelength=1.6)
    save(fig, os.path.join(OUT, fname))


def mandel_pico():
    _pico("mandel", "mandel_pico_mandel_cryer_fem_analitico.png",
          [0.001, 0.01, 0.1, 1])


def mandel_perfis():
    d = jload("resultados", "mandel", "curvas_perfis.json")
    x = np.asarray(d["x_over_a"], dtype=float)
    fig, ax = plt.subplots(figsize=(5.5, 4.0))
    labels_colors = []
    for tgt, color in zip(d["targets"], PALETTE):
        ax.plot(x, nan_array(tgt["p_ana_over_p0"]), color=color, lw=1.8,
                zorder=2)
        ax.plot(x, nan_array(tgt["p_fem_over_p0"]), ls="none", marker="o",
                ms=4.0, mfc="white", mec=color, mew=1.0, markevery=4,
                zorder=3)
        labels_colors.append((rf"$T_v$ = {fmt(tgt['tv'])}", color))
    ax.axhline(1.0, color=GRAY, lw=0.9, ls=(0, (2, 3)), zorder=1)
    ax.set_xlabel(r"Posição normalizada $x/a$")
    ax.set_ylabel(r"Pressão de poros normalizada $p/p_0$")
    ax.set_xlim(0, 1.0)
    ax.set_ylim(-0.04, 1.48)
    ax.set_yticks([0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2])
    style_axes(ax)
    comma_axis(ax)
    ax.legend(handles=legend_series_handles(labels_colors), ncol=2,
              loc="upper center", handlelength=1.6, labelspacing=0.35,
              columnspacing=1.4)
    save(fig, os.path.join(OUT, "mandel_perfis_pressao_fem_analitico.png"))


def mandel_convergencia():
    s = jload("resultados", "mandel", "summary.json")
    a = s["geometry"]["a"]
    h = np.array([a / m["n_elements"][0] for m in s["meshes"]])
    err = np.array([m["l2_aggregate"] for m in s["meshes"]])
    fig, ax = plt.subplots(figsize=(5.0, 3.6))
    ax.axhline(CRIT, color=GRAY, lw=1.0, ls=(0, (6, 4)), zorder=1)
    ax.text(h.min() * 1.02, CRIT * 1.08, "critério de aceitação (2%)",
            fontsize=9, color=GRAY, va="bottom")
    ax.plot(h, err, color=PALETTE[0], lw=1.6, marker="s", ms=6,
            mfc="white", mec=PALETTE[0], mew=1.4, zorder=3)
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel(r"Tamanho característico do elemento $h$ (m)")
    ax.set_ylabel(r"Erro $L_2$ relativo agregado")
    style_axes(ax)
    fixed_ticks(ax, list(h), axis="x", decimals=4)
    fixed_ticks(ax, [0.004, 0.006, 0.01, 0.02], axis="y")
    ax.set_ylim(0.0035, 0.028)
    save(fig, os.path.join(OUT, "mandel_convergencia_malha_loglog.png"))


# =========================================================================
# 3. CRYER
# =========================================================================

def cryer_pico():
    _pico("cryer", "cryer_pico_mandel_cryer_fem_analitico.png",
          [0.001, 0.01, 0.1, 1])


def cryer_perfis():
    d = jload("resultados", "cryer", "curvas_perfis_radiais.json")
    r = np.asarray(d["r_over_R"], dtype=float)
    fig, ax = plt.subplots(figsize=(5.5, 4.0))
    labels_colors = []
    for tgt, color in zip(d["targets"], PALETTE):
        ax.plot(r, nan_array(tgt["p_ana_over_p0"]), color=color, lw=1.8,
                zorder=2)
        ax.plot(r, nan_array(tgt["p_fem_over_p0"]), ls="none", marker="o",
                ms=4.0, mfc="white", mec=color, mew=1.0, markevery=3,
                zorder=3)
        labels_colors.append((rf"$T_v$ = {fmt(tgt['tv'])}", color))
    ax.axhline(1.0, color=GRAY, lw=0.9, ls=(0, (2, 3)), zorder=1)
    ax.set_xlabel(r"Raio normalizado $r/R$")
    ax.set_ylabel(r"Pressão de poros normalizada $p/p_0$")
    ax.set_xlim(0, 1.0)
    ax.set_ylim(-0.04, 1.58)
    ax.set_yticks([0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2])
    style_axes(ax)
    comma_axis(ax)
    ax.legend(handles=legend_series_handles(labels_colors), ncol=2,
              loc="upper center", handlelength=1.6, labelspacing=0.35,
              columnspacing=1.4)
    save(fig, os.path.join(OUT, "cryer_perfis_radiais_fem_analitico.png"))


def cryer_convergencia():
    s = jload("resultados", "cryer", "summary.json")
    h = np.array([m["h"] for m in s["meshes"]])
    e_c = np.array([m["l2_center"] for m in s["meshes"]])
    e_r = np.array([m["l2_radial_aggregate"] for m in s["meshes"]])
    fig, ax = plt.subplots(figsize=(5.0, 3.6))
    ax.axhline(CRIT, color=GRAY, lw=1.0, ls=(0, (6, 4)), zorder=1)
    ax.text(h.max(), CRIT * 0.94, "critério de aceitação (2%)",
            fontsize=9, color=GRAY, ha="right", va="top")
    ax.plot(h, e_c, color=PALETTE[0], lw=1.6, marker="s", ms=6, mfc="white",
            mec=PALETTE[0], mew=1.4, zorder=3, label=r"curva central $p_c(t)$")
    ax.plot(h, e_r, color=PALETTE[1], lw=1.6, marker="^", ms=6.5,
            mfc="white", mec=PALETTE[1], mew=1.4, zorder=3,
            label="perfis radiais (agregado)")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel(r"Tamanho característico do elemento $h$ (m)")
    ax.set_ylabel(r"Erro $L_2$ relativo")
    style_axes(ax)
    fixed_ticks(ax, list(h), axis="x", decimals=4)
    fixed_ticks(ax, [0.01, 0.02, 0.04], axis="y")
    ax.set_ylim(0.008, 0.055)
    ax.legend(loc="upper left", handlelength=1.6)
    save(fig, os.path.join(OUT, "cryer_convergencia_malha_loglog.png"))


if __name__ == "__main__":
    terzaghi_perfis()
    terzaghi_assentamento()
    terzaghi_convergencia()
    mandel_pico()
    mandel_perfis()
    mandel_convergencia()
    cryer_pico()
    cryer_perfis()
    cryer_convergencia()
    print("OK — 9 figuras de benchmark em", OUT)
