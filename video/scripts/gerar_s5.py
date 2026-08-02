# -*- coding: utf-8 -*-
"""S5 -- "500 simulacoes, zero falhas": LHS, amostra e espectro SVD.

    s5a_lhs      3,0 s (90 quadros)
    s5b_amostra  3,0 s (90 quadros)
    s5c_svd      3,0 s (90 quadros)
                 -----
                 9,0 s  (bloco S5 do roteiro: 41,0 s -> 50,0 s)

Fontes reais:
    data/training/fem/features.npy      (500 x 5, parametros do LHS)
    data/training/fem/metadata.json     (limites, splits, n_completed, failed)
    data/training/fem/training_data.h5  (campos MEF: pressao, uz, von Mises)

O espectro de valores singulares reproduz exatamente a convencao de
``tcc/render_ml_figs.py::fig_svd_espectro`` (campos normalizados por amostra
pelo maximo absoluto, SVD dos 500 x 1650 achatados, razao sigma_i/sigma_1).

Uso (dentro do container poro3d-train):
    python /repo/video/scripts/gerar_s5.py [--saida /work/frames]
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import h5py
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import estilo_video as ev  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402

REPO = os.environ.get("PORO3D_REPO", "/repo")
H5 = os.path.join(REPO, "data/training/fem/training_data.h5")


def carregar(caminho: str):
    with open(os.path.join(REPO, caminho), encoding="utf-8") as fh:
        return json.load(fh)


# ===================================================================== #
# S5a -- hipercubo latino
# ===================================================================== #
def s5a(saida: str, n_quadros: int = 90) -> None:
    X = np.load(os.path.join(REPO, "data/training/fem/features.npy"))
    meta = carregar("data/training/fem/metadata.json")
    lim = meta["param_bounds"]
    n_total = int(meta["n_completed"])
    n_falhas = int(len(meta["failed_indices"]))

    k = X[:, 0]                       # permeabilidade [m2]
    E = X[:, 1] / 1e9                 # modulo de Young [GPa]

    faixas = ("$k$  $10^{-15}$…$10^{-12}$ m²     $E$  1…50 GPa     "
              "$\\nu$  0,1…0,4     $\\alpha$  0,5…1,0     $\\phi$  0,05…0,4")

    bins_k = np.geomspace(lim["permeability"][0], lim["permeability"][1], 26)
    bins_e = np.geomspace(lim["young_modulus"][0] / 1e9,
                          lim["young_modulus"][1] / 1e9, 26)

    pasta = os.path.join(saida, "s5a_lhs")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "Hipercubo latino — 5 parâmetros",
                 "500 simulações de elementos finitos · 0 falhas",
                 "fonte: data/training/fem/features.npy + metadata.json",
                 tag="500 simulações, zero falhas")
        ev.regua(fig)
        fig.text(ev.f(64), ev.f(910), faixas, color=ev.FAINT,
                 fontsize=ev.pt(18), fontfamily=ev.MONO, ha="left", va="center")

        ax = fig.add_axes(ev.eixo(204, 260, 596, 448))
        axt = fig.add_axes(ev.eixo(204, 722, 596, 82))
        axr = fig.add_axes(ev.eixo(814, 260, 82, 448))

        ev.style_axes(ax)
        for a in (axt, axr):
            ev.style_axes(a, spines=())
        ax.set_xscale("log")
        ax.set_yscale("log")
        ax.set_xlim(8e-16, 1.25e-12)
        ax.set_ylim(0.85, 60)
        ax.set_xlabel("permeabilidade $k$   (m²)", fontsize=ev.pt(ev.PX["rotulo"]),
                      color=ev.FG, labelpad=12)
        ax.set_ylabel("módulo de Young $E$   (GPa)",
                      fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG, labelpad=12)
        ev.log_comma_axis(ax, "both")
        ev.fixed_ticks(ax, [1, 3, 10, 30, 50], "y")

        n = int(round(500 * ev.out_cubic(ev.seg(i, 4, 68))))
        if n > 0:
            ax.plot(k[:n], E[:n], ls="none", marker="o", ms=7.5, mfc=ev.TEAL,
                    mec=ev.BG, mew=0.8, alpha=0.9, zorder=4)
            # os ultimos pontos entram em ambar e esfriam para teal
            m0 = max(0, n - 18)
            if n - m0 > 0:
                ax.plot(k[m0:n], E[m0:n], ls="none", marker="o", ms=10.5,
                        mfc=ev.AMBER, mec=ev.BG, mew=1.0, alpha=0.95, zorder=5)

        # marginais (uniformidade do LHS) -- sem eixos: leitura qualitativa
        axt.set_xscale("log")
        axt.set_xlim(*ax.get_xlim())
        axt.set_ylim(0, 32)
        axt.set_xticks([])
        axt.set_yticks([])
        axr.set_yscale("log")
        axr.set_ylim(*ax.get_ylim())
        axr.set_xlim(0, 32)
        axr.set_xticks([])
        axr.set_yticks([])
        if n > 1:
            axt.hist(k[:n], bins=bins_k, color=ev.TEAL, alpha=0.55,
                     edgecolor=ev.BG, linewidth=0.8)
            axr.hist(E[:n], bins=bins_e, color=ev.TEAL, alpha=0.55,
                     edgecolor=ev.BG, linewidth=0.8, orientation="horizontal")
        axt.text(0.005, 1.02, "marginal de $k$", transform=axt.transAxes,
                 ha="left", va="bottom", fontfamily=ev.MONO,
                 fontsize=ev.pt(17), color=ev.MUTED)
        axr.text(1.02, 0.005, "marginal de $E$", transform=axr.transAxes,
                 ha="left", va="bottom", rotation=90, fontfamily=ev.MONO,
                 fontsize=ev.pt(17), color=ev.MUTED)

        tn = ev.out_cubic(ev.seg(i, 66, 82))
        if tn > 0:
            fig.text(ev.f(64), ev.f(858),
                     "marginais uniformes: a assinatura do hipercubo latino",
                     color=ev.FG, fontsize=ev.pt(ev.PX["sub"]),
                     fontfamily=ev.SANS, ha="left", va="center", alpha=tn)

        ev.heroi(fig, "%d / %d" % (n, n_total),
                 "simulações concluídas  ·  %d falhas  ·  FEniCSx" % n_falhas,
                 alpha=1.0 if i > 2 else ev.seg(i, 0, 3))
        ev.salvar(fig, pasta, i)
    print("s5a: %d quadros em %s" % (n_quadros, pasta))


# ===================================================================== #
# S5b -- uma amostra evoluindo no tempo
# ===================================================================== #
def s5b(saida: str, n_quadros: int = 90, amostra: int = 42) -> None:
    with h5py.File(H5, "r") as h:
        z = h["z_coords"][:]
        tn = h["t_normalized"][:]
        t_end = float(h["sample_t_end"][amostra])
        par = h["parameters"][amostra][:]
        P = h["pressure_fields"][amostra][:].astype(float) / 1e6      # MPa
        U = h["displacement_fields"][amostra][:].astype(float) * 1e3  # mm
        V = h["von_mises_fields"][amostra][:].astype(float) / 1e6     # MPa
    n_passos = P.shape[0]

    paineis = [
        dict(dado=P, cor=ev.TEAL, rot="pressão de poro   (MPa)",
             lim=(-0.02 * P.max(), P.max() * 1.06), ticks=None),
        dict(dado=U, cor=ev.AMBER, rot="deslocamento $u_z$   (mm)",
             lim=(U.min() * 1.10, -U.min() * 0.06), ticks=None),
        dict(dado=V, cor=ev.PINK, rot="von Mises   (MPa)",
             lim=(V.min() - 0.05 * (V.max() - V.min()),
                  V.max() + 0.08 * (V.max() - V.min())), ticks=None),
    ]

    cab = ("k = %s m²   E = %s GPa   ν = %s   α = %s   φ = %s"
           % (ev.fmt(float("%.3g" % par[0])), ev.fmt(par[1] / 1e9, 2),
              ev.fmt(par[2], 3), ev.fmt(par[3], 3), ev.fmt(par[4], 3)))

    largura, gap, x0 = 246, 46, 158
    pasta = os.path.join(saida, "s5b_amostra")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "Uma amostra, 50 passos de tempo",
                 "coluna 1 × 1 × 1 m · malha 4 × 4 × 32 · Euler implícito",
                 "fonte: data/training/fem/training_data.h5 (amostra %d)" % amostra,
                 tag="500 simulações, zero falhas")
        ev.regua(fig)
        fig.text(ev.f(64), ev.f(912), cab, color=ev.FAINT, fontsize=ev.pt(19),
                 fontfamily=ev.MONO, ha="left", va="center")

        # ritmo nao linear: os primeiros passos (onde a fisica acontece)
        # recebem mais quadros; a varredura cobre os 50 passos reais
        prog = ev.seg(i, 4, 82) ** 1.6
        passo = int(round(prog * (n_passos - 1)))

        for j, pn in enumerate(paineis):
            ax = fig.add_axes(ev.eixo(x0 + j * (largura + gap), 262, largura, 570))
            ev.style_axes(ax)
            ax.set_ylim(1.0, 0.0)
            ax.set_xlim(*pn["lim"])
            ax.set_xlabel(pn["rot"], fontsize=ev.pt(20), color=ev.FG, labelpad=12)
            ax.tick_params(labelsize=ev.pt(17))
            for lbl in ax.get_xticklabels():
                lbl.set_fontfamily(ev.MONO)
            ax.xaxis.set_major_locator(plt.MaxNLocator(4))
            ev.comma_axis(ax)
            if j == 0:
                ax.set_ylabel("$z/H$   (0 = face drenada)",
                              fontsize=ev.pt(20), color=ev.FG, labelpad=12)
                ax.set_yticks([0.0, 0.25, 0.5, 0.75, 1.0])
            else:
                ax.set_yticklabels([])

            # rastro dos passos anteriores
            for g in range(1, 13):
                pg = passo - 2 * g
                if pg < 0:
                    break
                ax.plot(pn["dado"][pg], z, color=pn["cor"], lw=1.8,
                        alpha=0.30 * (1.0 - g / 13.0), zorder=2)
            ax.plot(pn["dado"][passo], z, color=pn["cor"], lw=4.0, zorder=5)
            ax.plot([pn["dado"][passo][-1]], [z[-1]], marker="o", ms=10,
                    mfc=pn["cor"], mec=ev.BG, mew=2, zorder=6)

        t_fis = float(tn[passo]) * t_end
        tv = 2.0 * float(tn[passo])
        ev.heroi(fig, "t = " + ev.fmt(t_fis, 2) + " s",
                 "passo %d de %d   ·   Tv = %s   ·   amostra %d (split de teste)"
                 % (passo + 1, n_passos, ev.fmt(tv, 2), amostra),
                 alpha=1.0)
        ev.salvar(fig, pasta, i)
    print("s5b: %d quadros em %s" % (n_quadros, pasta))


# ===================================================================== #
# S5c -- espectro de valores singulares
# ===================================================================== #
def s5c(saida: str, n_quadros: int = 90) -> None:
    campos = [("pressure_fields", "pressão", ev.TEAL),
              ("displacement_fields", "deslocamento", ev.AMBER),
              ("von_mises_fields", "von Mises", ev.PINK)]
    kmax = 30
    espectros = []
    with h5py.File(H5, "r") as h:
        for ds, rot, cor in campos:
            arr = h[ds][:].astype(np.float64)
            flat = arr.reshape(arr.shape[0], -1)
            escala = np.abs(flat).max(axis=1, keepdims=True)
            s = np.linalg.svd(flat / escala, compute_uv=False)
            espectros.append((rot, cor, (s / s[0])[:kmax]))
    razao2 = float(espectros[0][2][1])           # sigma_2/sigma_1 da pressao
    razao2_u = float(espectros[1][2][1])         # sigma_2/sigma_1 do deslocamento

    idx = np.arange(1, kmax + 1)
    pasta = os.path.join(saida, "s5c_svd")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "Espectro de valores singulares",
                 "500 amostras × grade 50 × 33, normalizadas por amostra",
                 "fonte: data/training/fem/training_data.h5 (SVD dos campos)",
                 tag="500 simulações, zero falhas")
        ev.regua(fig)
        ev.legenda_linha(fig, [(c, r) for r, c, _ in espectros],
                         alpha=ev.out_cubic(ev.seg(i, 2, 14)))

        ax = fig.add_axes(ev.eixo(*ev.EIXO_PADRAO))
        ev.style_axes(ax)
        ax.set_yscale("log")
        ax.set_xlim(0.2, kmax + 0.8)
        ax.set_ylim(4e-10, 4.0)
        ax.set_xlabel("índice do valor singular  $i$",
                      fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG, labelpad=14)
        ax.set_ylabel("$\\sigma_i/\\sigma_1$", fontsize=ev.pt(ev.PX["rotulo"]),
                      color=ev.FG, labelpad=14)
        ax.set_xticks([1, 5, 10, 15, 20, 25, 30])
        ev.comma_axis(ax, "x")
        ev.log_comma_axis(ax, "y")

        for si, (rot, cor, rel) in enumerate(espectros):
            for j in range(kmax):
                t = ev.out_cubic(min(1.0, max(0.0, ev.seg(
                    i, 6 + 1.9 * j + 2.0 * si, 6 + 1.9 * j + 2.0 * si + 14))))
                if t <= 0:
                    continue
                # o ponto "cai" de sigma/sigma_1 = 2 ate o valor real (log)
                y = 10 ** (np.log10(2.0) + t * (np.log10(rel[j]) - np.log10(2.0)))
                if si == 0:
                    ax.plot([idx[j], idx[j]], [4e-10, y], color=cor, lw=3.0,
                            alpha=0.30 * t, zorder=2, solid_capstyle="butt")
                ax.plot([idx[j]], [y], marker="o", ms=10, mfc=cor, mec=ev.BG,
                        mew=1.6, alpha=min(1.0, t * 1.4), zorder=5 - si)
                if j > 0 and t >= 1.0:
                    tprev = ev.out_cubic(min(1.0, max(0.0, ev.seg(
                        i, 6 + 1.9 * (j - 1) + 2.0 * si,
                        6 + 1.9 * (j - 1) + 2.0 * si + 14))))
                    if tprev >= 1.0:
                        ax.plot(idx[j - 1:j + 1], rel[j - 1:j + 1], color=cor,
                                lw=2.0, alpha=0.55, zorder=3)

        ta = ev.out_cubic(ev.seg(i, 64, 80))
        if ta > 0:
            ax.annotate("$\\sigma_2/\\sigma_1$ = " + ev.fmt(float("%.2g" % razao2)),
                        xy=(2, razao2), xycoords="data", xytext=(0.20, 0.36),
                        textcoords="axes fraction", fontfamily=ev.MONO,
                        fontsize=ev.pt(ev.PX["anotacao"]), color=ev.TEAL,
                        ha="left", va="center", alpha=ta, zorder=9,
                        arrowprops=dict(arrowstyle="-", color=ev.TEAL, lw=1.6,
                                        alpha=0.6 * ta, shrinkB=10))
            ax.text(0.20, 0.26, "a física colapsa a grade adimensional",
                    transform=ax.transAxes, ha="left", va="center",
                    fontfamily=ev.SANS, fontsize=ev.pt(ev.PX["sub"]),
                    color=ev.FG, alpha=ta, zorder=9)

        th = ev.out_cubic(ev.seg(i, 70, 84))
        ev.heroi(fig, "posto efetivo 1–2",
                 "σ₂/σ₁ = %s na pressão  ·  %s no deslocamento"
                 % (ev.fmt(float("%.2g" % razao2)),
                    ev.fmt(float("%.2g" % razao2_u))),
                 alpha=min(1.0, th * 1.6))
        ev.salvar(fig, pasta, i)
    print("s5c: %d quadros em %s" % (n_quadros, pasta))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--saida", default="/work/frames")
    ap.add_argument("--cena", default="todas")
    args = ap.parse_args()
    ev.setup()
    if args.cena in ("todas", "s5a"):
        s5a(args.saida)
    if args.cena in ("todas", "s5b"):
        s5b(args.saida)
    if args.cena in ("todas", "s5c"):
        s5c(args.saida)


if __name__ == "__main__":
    main()
