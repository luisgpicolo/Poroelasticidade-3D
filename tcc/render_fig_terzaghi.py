# -*- coding: utf-8 -*-
"""Re-plota a figura de perfis de pressao de Terzaghi do TCC de Engenharia de
Software a partir dos dados salvos pelo benchmark (sem exigir DOLFINx),
com a legenda 'MEF' — consistente com a sigla definida no texto (norma
USP/Esalq: sigla entre colchetes na 1a ocorrencia) e com a figura de picos
de Mandel-Cryer, que ja usa 'MEF'.

Estilo identico ao de backend/solver/benchmarks/run_terzaghi.py
(plot_profiles + _style_axes): sem gridlines, sem bordas superiores/direitas,
sem titulo interno.

Entrada : resultados/terzaghi/curves_profiles.json
Saida   : tcc-assets/se-00c-terzaghi-perfis.png
Uso     : python tcc/render_fig_terzaghi.py
"""
import json
import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.lines import Line2D

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(REPO, "resultados", "terzaghi", "curves_profiles.json")
OUT = os.path.join(REPO, "tcc-assets", "se-00c-terzaghi-perfis.png")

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

_PALETTE = ["#1b6ca8", "#c2503b", "#3a7d44", "#7b4b94"]

with open(SRC, encoding="utf-8") as fh:
    case = json.load(fh)

fig, ax = plt.subplots(figsize=(5.0, 4.2))
handles = []
for i, rec in enumerate(case["profiles"]):
    color = _PALETTE[i % len(_PALETTE)]
    z = np.asarray(rec["z"])
    z_norm = z / z.max()  # H = topo da coluna (z ja vai de 0 a H)
    ax.plot(rec["p_analytical_norm"], z_norm, "-", color=color, linewidth=1.6)
    ax.plot(
        rec["p_fem_norm"],
        z_norm,
        "o",
        color=color,
        markersize=4,
        markerfacecolor="none",
        markeredgewidth=1.2,
    )
    handles.append(Line2D([], [], color=color, label=f"Tv = {rec['Tv_actual']:.2f}"))

handles.append(Line2D([], [], color="black", linestyle="-", label="Analítica"))
handles.append(
    Line2D(
        [],
        [],
        color="black",
        linestyle="none",
        marker="o",
        markerfacecolor="none",
        label="MEF",
    )
)

ax.set_xlabel("Pressão de poro normalizada p/p₀")
ax.set_ylabel("Profundidade normalizada z/H")
ax.legend(handles=handles, frameon=False, loc="best")

# padrao de graficos do TCC: sem grid, sem bordas superior/direita
ax.grid(False)
for side in ("top", "right"):
    ax.spines[side].set_visible(False)
for side in ("left", "bottom"):
    ax.spines[side].set_visible(True)
    ax.spines[side].set_linewidth(1.5)
    ax.spines[side].set_color("black")

fig.savefig(OUT, dpi=300, bbox_inches="tight")
plt.close(fig)
print("ok:", OUT)
