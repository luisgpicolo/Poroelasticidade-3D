# -*- coding: utf-8 -*-
"""Graficos da versao revisada do TCC de Engenharia de Software (dez. 2026).

Le as medias em resultados/reexecucao-2026-12/estatisticas.json e as curvas de
pressao central da ultima repeticao. Estilo do Manual (Tab. 8): sem grade, sem
borda, sem titulo, eixos de 1,5 pt em Arial.

Uso: python tcc/render_es_revisada.py
"""
import json
import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.ticker import FuncFormatter, NullFormatter

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = os.path.join(REPO, "resultados", "reexecucao-2026-12")
OUT = os.path.join(REPO, "tcc-assets", "revisada")
plt.rcParams.update({"font.family": "Arial", "font.size": 11, "axes.linewidth": 1.5,
                     "axes.spines.top": False, "axes.spines.right": False,
                     "xtick.major.width": 1.2, "ytick.major.width": 1.2,
                     "mathtext.fontset": "custom", "mathtext.rm": "Arial",
                     "mathtext.it": "Arial:italic"})
COR = {"terzaghi": "#0F766E", "mandel": "#0369A1", "cryer": "#B45309"}
virg = FuncFormatter(lambda v, _: f"{v:g}".replace(".", ","))


def j(*p):
    with open(os.path.join(BASE, *p), encoding="utf-8") as fh:
        return json.load(fh)


def convergencia():
    S = j("estatisticas.json")
    fig, ax = plt.subplots(figsize=(5.4, 2.9))
    ax.axhline(2, color="#555", lw=1.1, ls=(0, (6, 4)))
    ax.text(1.0, 2.1, "critério de 2%", color="#333", fontsize=10, va="bottom")
    for c, m, nome, key in (("terzaghi", "o", "Terzaghi", "l2_aggregate"),
                            ("mandel", "s", "Mandel", "l2_aggregate"),
                            ("cryer", "^", "Cryer", "l2_center")):
        y = [100 * d[key]["media"] for d in S[c]]
        x = np.arange(1, len(y) + 1)
        ax.plot(x, y, color=COR[c], marker=m, ms=7, lw=1.8, mfc="white", mew=1.8, label=nome)
    ax.set_xticks([1, 2, 3, 4])
    ax.set_xlabel("Nível de refinamento da malha (1: mais grossa)")
    ax.set_ylabel("Erro $L_2$ relativo (%)")
    ax.set_ylim(0, 3.8)
    ax.yaxis.set_major_formatter(virg)
    ax.legend(frameon=False, loc="upper right")
    fig.savefig(os.path.join(OUT, "convergencia.png"), dpi=300, bbox_inches="tight")


def picos():
    n = j("estatisticas.json")["n"]
    fig, axs = plt.subplots(1, 2, figsize=(7.4, 2.9), sharey=True)
    for ax, c, let in zip(axs, ("mandel", "cryer"), "AB"):
        d = j(f"rep{n}", c, "curva_pressao_central.json")
        ax.axhline(1, color="#777", lw=1, ls=(0, (2, 3)))
        tva, pa = np.array(d["tv_ana"], float), np.array(d["p_ana_over_p0"], float)
        tvf, pf = np.array(d["tv_fem"], float), np.array(d["p_fem_over_p0"], float)
        ax.plot(tva, pa, color="#0B1F2A", lw=1.8, label="Solução exata")
        s = np.unique(np.geomspace(1, len(tvf), 34).astype(int) - 1)
        ax.plot(tvf[s], pf[s], "o", ms=5, mfc="white", mew=1.5, color=COR[c], label="Elementos finitos")
        ax.set_xscale("log")
        ax.set_xlim(5e-4, 1.1)
        ax.xaxis.set_major_formatter(virg)
        ax.xaxis.set_minor_formatter(NullFormatter())
        ax.yaxis.set_major_formatter(virg)
        ax.set_xlabel("Tempo adimensional")
        ax.text(0.02, 0.98, let, transform=ax.transAxes, fontweight="bold", fontsize=13, va="top")
        ax.legend(frameon=False, loc="lower left", fontsize=10)
    axs[0].set_ylabel("Pressão central normalizada")
    axs[0].set_ylim(0, 1.25)
    fig.tight_layout(w_pad=2)
    fig.savefig(os.path.join(OUT, "picos.png"), dpi=300, bbox_inches="tight")


if __name__ == "__main__":
    convergencia()
    picos()
