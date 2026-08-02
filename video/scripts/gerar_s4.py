# -*- coding: utf-8 -*-
"""S4 -- "A fisica, validada": Terzaghi, Mandel, Cryer e convergencia.

Gera as sequencias de quadros PNG (1080x1080, 30 fps) de:
    s4a_terzaghi     3,5 s (105 quadros)
    s4b_mandel       3,5 s (105 quadros)
    s4c_cryer        3,0 s ( 90 quadros)
    s4d_convergencia 3,0 s ( 90 quadros)
                     -----
                     13,0 s  (bloco S4 do roteiro: 28,0 s -> 41,0 s)

TODOS os numeros vem de execucao real:
    resultados/terzaghi/{curves_profiles,summary}.json
    resultados/mandel/{curva_pressao_central,summary}.json
    resultados/cryer/{curva_pressao_central,summary}.json

REPOUSO DO NUMERO-HEROI (regra de honestidade em MOVIMENTO). Os herois de L2
NAO sao mais contagens crescentes. Uma contagem que so atinge o valor medido nos
ultimos quadros antes de um corte seco exibe, na maior parte do tempo, um erro
MENOR que o real -- lisonjeiro e falso; em autoplay de LinkedIn e isso que o
espectador le, e qualquer miniatura tirada do meio do clipe congela um numero
errado. Agora o valor final e revelado inteiro, com transicao de opacidade de
10 quadros (0,33 s, dentro do teto de 400 ms do roteiro), e fica PARADO por pelo
menos 30 quadros (1,0 s) antes do corte. ``REPOUSO`` e ``REVELA`` abaixo sao o
contrato: nenhuma cena de S4 pode encerrar com menos que isso.

Idempotente: reescreve os quadros a cada execucao.
Uso (dentro do container poro3d-train):
    python /repo/video/scripts/gerar_s4.py [--saida /work/frames]
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import estilo_video as ev  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402  (apos estilo_video fixar o backend Agg)

REPO = os.environ.get("PORO3D_REPO", "/repo")

#: quadros em que o numero-heroi fica PARADO no valor real antes do corte
REPOUSO = 30
#: quadros da revelacao do heroi (opacidade) — 0,33 s
REVELA = 10
#: texto de faixa da cena S4 exigido pelo roteiro (ver estilo_video.cromo)
TAG = "A física, validada"


def ini_heroi(n_quadros: int) -> int:
    """Primeiro quadro da revelacao do heroi, garantindo ``REPOUSO`` no fim."""
    return n_quadros - REPOUSO - REVELA


def carregar(caminho: str):
    with open(os.path.join(REPO, caminho), encoding="utf-8") as fh:
        return json.load(fh)


# ===================================================================== #
# S4a -- Terzaghi: perfis de pressao
# ===================================================================== #
def s4a(saida: str, n_quadros: int = 105) -> None:
    perfis = carregar("resultados/terzaghi/curves_profiles.json")
    resumo = carregar("resultados/terzaghi/summary.json")

    nz = int(perfis["mesh_nz"])
    fina = [m for m in resumo["meshes"] if m["nz"] == nz][0]
    l2_pct = fina["l2_aggregate"] * 100.0          # 0,48 %

    series = []
    for k, p in enumerate(perfis["profiles"]):
        series.append(
            dict(
                z=np.asarray(p["z"], float),
                ana=np.asarray(p["p_analytical_norm"], float),
                fem=np.asarray(p["p_fem_norm"], float),
                tv=float(p["Tv_target"]),
                cor=ev.SERIES[k],
            )
        )

    h0 = ini_heroi(n_quadros)                     # 65 em 105 quadros

    pasta = os.path.join(saida, "s4a_terzaghi")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(
            fig,
            "Terzaghi — consolidação 1D",
            "linha = analítico   ·   ○ = MEF (FEniCSx)   ·   malha nz = %d" % nz,
            "fonte: resultados/terzaghi/curves_profiles.json + summary.json",
            tag=TAG,
        )
        ev.regua(fig)
        ev.legenda_linha(
            fig,
            [(s["cor"], "Tv = " + ev.fmt(s["tv"])) for s in series],
            alpha=ev.out_cubic(ev.seg(i, 2, 12)),
        )

        ax = fig.add_axes(ev.eixo(*ev.EIXO_PADRAO))
        ev.style_axes(ax)
        ax.set_xlim(-0.02, 1.06)
        ax.set_ylim(1.0, 0.0)                       # z = 0 (face drenada) no topo
        ax.set_xlabel("$p/p_{ini}$", fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG,
                      labelpad=14)
        ax.set_ylabel("$z/H$   (0 = face drenada)", fontsize=ev.pt(ev.PX["rotulo"]),
                      color=ev.FG, labelpad=14)
        ax.set_xticks([0.0, 0.25, 0.5, 0.75, 1.0])
        ax.set_yticks([0.0, 0.25, 0.5, 0.75, 1.0])
        ev.comma_axis(ax)

        for k, s in enumerate(series):
            ini = 2 + 5 * k
            t = ev.out_cubic(ev.seg(i, ini, ini + 32))
            if t > 0:
                xs, ys = ev.trecho(s["ana"], s["z"], t)
                ax.plot(xs, ys, color=s["cor"], lw=3.4, solid_capstyle="round",
                        zorder=3 + k)

            # marcadores do MEF surgindo em seguida
            ini_m = 34 + 3 * k
            passo = 4
            idx = np.arange(0, len(s["z"]), passo)
            for j, m in enumerate(idx):
                tm = ev.out_back(min(1.0, max(0.0, ev.seg(i, ini_m + 0.5 * j,
                                                          ini_m + 0.5 * j + 8))))
                if tm <= 0:
                    continue
                ax.plot([s["fem"][m]], [s["z"][m]], marker="o",
                        ms=max(0.1, 11.0 * min(1.35, tm)), mfc=ev.BG,
                        mec=s["cor"], mew=2.4, zorder=6 + k,
                        alpha=min(1.0, tm))

        # numero-heroi: valor REAL revelado inteiro e mantido em repouso
        th = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        ev.heroi(fig, "L2 = " + ev.fmt(l2_pct, 2) + " %",
                 "erro L2 relativo agregado  ·  critério do projeto < 2 %",
                 alpha=th)

        ev.salvar(fig, pasta, i)
    print("s4a: %d quadros em %s" % (n_quadros, pasta))


# ===================================================================== #
# curvas de pico Mandel-Cryer (S4b e S4c compartilham o desenho)
# ===================================================================== #
def _curva_pico(saida: str, nome: str, dados: dict, cfg: dict, n_quadros: int) -> None:
    tv_a = np.asarray(dados["tv_ana"], float)
    p_a = np.asarray(dados["p_ana_over_p0"], float)
    tv_f = np.asarray(dados["tv_fem"], float)
    p_f = np.asarray(dados["p_fem_over_p0"], float)

    ia = int(np.argmax(p_a))
    if_ = int(np.argmax(p_f))
    pico_a, tv_pico_a = float(p_a[ia]), float(tv_a[ia])
    pico_f, tv_pico_f = float(p_f[if_]), float(tv_f[if_])

    excursao = (pico_a - 1.0) * 100.0          # % acima da resposta nao drenada

    passo_f = max(1, len(tv_f) // 26)
    idx_f = np.arange(0, len(tv_f), passo_f)

    # ---- temporizacao ------------------------------------------------- #
    # h0 = inicio da revelacao do heroi; TODO o desenho termina antes dele.
    # As marcas abaixo estao escritas numa REFERENCIA de 65 quadros e sao
    # reescaladas por ``m()``, para que s4c (90 quadros) e s4b (105) usem o
    # mesmo desenho sem reescrever tempos a mao.
    h0 = ini_heroi(n_quadros)                     # 65 (s4b) / 50 (s4c)

    def m(x: float) -> float:
        return x * h0 / 65.0

    pasta = os.path.join(saida, nome)
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, cfg["titulo"], cfg["subtitulo"], cfg["fonte"], tag=TAG)
        ev.regua(fig)

        ax = fig.add_axes(ev.eixo(*ev.EIXO_PADRAO))
        ev.style_axes(ax)
        ax.set_xscale("log")
        ax.set_xlim(2.2e-4, 1.15)
        ax.set_ylim(*cfg["ylim"])
        ax.set_xlabel(cfg["xlabel"], fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG,
                      labelpad=14)
        ax.set_ylabel("$p(0,t)/p_0$", fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG,
                      labelpad=14)
        ev.log_comma_axis(ax, "x")
        ev.comma_axis(ax, "y")
        ax.set_yticks(cfg["yticks"])

        # linha de referencia p/p0 = 1 (resposta nao drenada inicial)
        tr = ev.out_cubic(ev.seg(i, m(-1), m(9)))
        if tr > 0:
            x0, x1 = ax.get_xlim()
            xr = np.geomspace(x0, x1, 200)
            xs, ys = ev.trecho(xr, np.ones_like(xr), tr)
            ax.plot(xs, ys, color=ev.AMBER, lw=2.0, ls=(0, (6, 5)), alpha=0.85, zorder=2)
            if tr > 0.8:
                ev.texto_mono(ax, 2.9e-4, cfg["y_ref_rot"],
                              "$p/p_0 = 1$   resposta não drenada",
                              size_px=ev.PX["nota"], color=ev.AMBER, ha="left",
                              va="center", alpha=ev.a01((tr - 0.8) / 0.2), zorder=2)

        # Curva analitica escrita da esquerda para a direita, JA NO QUADRO 0.
        # O expoente 0,55 acelera o trecho inicial: os 45 % iniciais do vetor
        # log-espacado ficam colados na reta p/p0 = 1 (a pressao ainda nao
        # subiu), e escreve-los em velocidade constante deixava a caixa de
        # eixos parada por ~1,5 s. Com o expoente, esse trecho morto passa em
        # ~0,3 s e sobra tempo para o pico -- que e o que a cena tem a dizer.
        tc = ev.seg(i, m(-1), m(37)) ** 0.55
        if tc > 0:
            xs, ys = ev.trecho(tv_a, p_a, tc)
            ax.plot(xs, ys, color=ev.TEAL, lw=3.8, zorder=5)
            if tc < 1.0:
                ax.plot([xs[-1]], [ys[-1]], marker="o", ms=10, mfc=ev.TEAL,
                        mec=ev.BG, mew=2, zorder=7)

        # marcadores do MEF
        for j, k_f in enumerate(idx_f):
            tm = ev.out_back(min(1.0, max(0.0, ev.seg(
                i, m(20 + 0.42 * j), m(20 + 0.42 * j + 8)))))
            if tm <= 0:
                continue
            ax.plot([tv_f[k_f]], [p_f[k_f]], marker="o",
                    ms=max(0.1, 10.5 * min(1.3, tm)),
                    mfc=ev.BG, mec=ev.AMBER, mew=2.3, alpha=min(1.0, tm), zorder=6)

        # legenda linha/ponto
        tl = ev.out_cubic(ev.seg(i, m(10), m(22)))
        if tl > 0:
            lx, ly = cfg["leg_xy"]
            ev.texto_mono(ax, lx, ly, "—  analítico", size_px=ev.PX["legenda"],
                          color=ev.TEAL, transform=ax.transAxes, ha="left",
                          va="top", alpha=tl)
            ev.texto_mono(ax, lx, ly - 0.055, "○  MEF (FEniCSx)",
                          size_px=ev.PX["legenda"], color=ev.AMBER,
                          transform=ax.transAxes, ha="left", va="top", alpha=tl)

        # destaque pulsante no instante do pico
        tp = ev.out_cubic(ev.seg(i, m(38), m(48)))
        if tp > 0:
            base = ev.pulso(i, 26)
            for r, a in ((30, 0.16), (20, 0.30)):
                ax.plot([tv_pico_a], [pico_a], marker="o",
                        ms=r * (0.75 + 0.45 * base) * tp, mfc="none",
                        mec=ev.PINK, mew=2.2, alpha=a * tp, zorder=8)
            ax.plot([tv_pico_a], [pico_a], marker="o", ms=13 * tp, mfc=ev.PINK,
                    mec=ev.BG, mew=2, zorder=9)

        tt = ev.out_cubic(ev.seg(i, m(44), m(56)))
        if tt > 0:
            cx, cy = cfg["pico_xytext"]
            ax.annotate(
                "pico = %s  em  Tv = %s\nMEF  = %s" % (
                    ev.fmt(pico_a, 3), ev.fmt(tv_pico_a, 4), ev.fmt(pico_f, 3)),
                xy=(tv_pico_a, pico_a), xycoords="data",
                xytext=(cx, cy), textcoords="axes fraction",
                fontfamily=ev.MONO, fontsize=ev.pt(ev.PX["anotacao"]),
                color=ev.PINK, ha="left", va="center", alpha=tt, zorder=10,
                arrowprops=dict(arrowstyle="-", color=ev.PINK, lw=1.6,
                                alpha=0.6 * tt, shrinkB=16),
            )
            ax.text(cx, cy - 0.098,
                    "a pressão SOBE %s %% antes de dissipar" % ev.fmt(excursao, 1),
                    transform=ax.transAxes, fontfamily=ev.SANS,
                    fontsize=ev.pt(ev.PX["sub"]), color=ev.FG, ha="left",
                    va="center", alpha=tt, zorder=10)

        # inset com zoom no pico (efeito sutil do Mandel)
        if cfg.get("inset"):
            ti = ev.out_cubic(ev.seg(i, m(42), m(54)))
            if ti > 0.02:
                zx, zy = cfg["inset_xlim"], cfg["inset_ylim"]
                ax.add_patch(plt.Rectangle(
                    (zx[0], zy[0]), zx[1] - zx[0], zy[1] - zy[0], fill=False,
                    edgecolor=ev.FAINT, lw=1.4, alpha=0.9 * ti, zorder=4))
                bx = ev.eixo(*cfg["inset_rect"])
                axi = fig.add_axes(bx)
                axi.set_facecolor(ev.BG)
                axi.patch.set_alpha(ti)
                for side in ("top", "right", "left", "bottom"):
                    axi.spines[side].set_visible(True)
                    axi.spines[side].set_color(ev.FAINT)
                    axi.spines[side].set_linewidth(1.4)
                    axi.spines[side].set_alpha(ti)
                axi.set_xscale("log")
                axi.set_xlim(*zx)
                axi.set_ylim(*zy)
                axi.tick_params(colors=ev.MUTED, labelsize=ev.pt(16), width=1.2,
                                length=4)
                for lbl in axi.get_xticklabels() + axi.get_yticklabels():
                    lbl.set_fontfamily(ev.MONO)
                    lbl.set_alpha(ti)
                ev.log_comma_axis(axi, "x")
                ev.comma_axis(axi, "y")
                axi.set_yticks(cfg["inset_yticks"])
                axi.axhline(1.0, color=ev.AMBER, lw=1.6, ls=(0, (5, 4)),
                            alpha=0.85 * ti)
                axi.plot(tv_a, p_a, color=ev.TEAL, lw=3.0, alpha=ti)
                mm = (tv_f >= zx[0]) & (tv_f <= zx[1])
                axi.plot(tv_f[mm][::4], p_f[mm][::4], ls="none", marker="o", ms=7,
                         mfc=ev.BG, mec=ev.AMBER, mew=2.0, alpha=ti)
                axi.plot([tv_pico_a], [pico_a], marker="o", ms=11, mfc=ev.PINK,
                         mec=ev.BG, mew=2, alpha=ti)
                axi.text(0.035, 0.95, "zoom no pico", transform=axi.transAxes,
                         ha="left", va="top", fontfamily=ev.MONO,
                         fontsize=ev.pt(18), color=ev.MUTED, alpha=ti)

        # numero-heroi: valor REAL revelado inteiro e mantido em repouso
        th = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        ev.heroi(fig, "L2 = " + ev.fmt(cfg["l2_pct"], 2) + " %",
                 cfg["heroi_sub"], alpha=th)

        ev.salvar(fig, pasta, i)
    print("%s: %d quadros em %s" % (nome, n_quadros, pasta))


def s4b(saida: str, n_quadros: int = 105) -> None:
    dados = carregar("resultados/mandel/curva_pressao_central.json")
    resumo = carregar("resultados/mandel/summary.json")
    _curva_pico(
        saida, "s4b_mandel", dados,
        dict(
            titulo="Mandel — efeito Mandel-Cryer",
            subtitulo="pressão no centro sobe ACIMA do valor não drenado antes de dissipar",
            fonte="fonte: resultados/mandel/curva_pressao_central.json + summary.json",
            xlabel="$T_v = c\\,t/a^2$   (tempo adimensional)",
            ylim=(0.10, 1.115),
            yticks=[0.2, 0.4, 0.6, 0.8, 1.0],
            y_ref_rot=0.960,
            leg_xy=(0.045, 0.555),
            pico_xytext=(0.045, 0.735),
            inset=True,
            inset_rect=(258, 300, 396, 236),
            inset_xlim=(4.0e-3, 6.0e-1),
            inset_ylim=(0.992, 1.042),
            inset_yticks=[1.0, 1.02, 1.04],
            l2_pct=resumo["finest_l2_aggregate"] * 100.0,      # 0,39 %
            heroi_sub="L2 relativo agregado dos perfis · malha 48×1×8 · critério < 2 %",
        ),
        n_quadros,
    )


def s4c(saida: str, n_quadros: int = 90) -> None:
    dados = carregar("resultados/cryer/curva_pressao_central.json")
    resumo = carregar("resultados/cryer/summary.json")
    _curva_pico(
        saida, "s4c_cryer", dados,
        dict(
            titulo="Cryer — esfera 3D (octante)",
            subtitulo="o mesmo efeito, agora em 3D: o pico chega a 1,12 do valor não drenado",
            fonte="fonte: resultados/cryer/curva_pressao_central.json + summary.json",
            xlabel="$T_v = c\\,t/R^2$   (tempo adimensional)",
            ylim=(-0.03, 1.30),
            yticks=[0.0, 0.25, 0.5, 0.75, 1.0, 1.25],
            y_ref_rot=0.930,
            leg_xy=(0.045, 0.410),
            pico_xytext=(0.045, 0.598),
            inset=False,
            l2_pct=resumo["finest_l2_center"] * 100.0,          # 0,98 %
            heroi_sub="L2 relativo da curva central · malha h = 0,0625 · critério < 2 %",
        ),
        n_quadros,
    )


# ===================================================================== #
# S4d -- convergencia de malha dos 3 benchmarks
# ===================================================================== #
def s4d(saida: str, n_quadros: int = 90) -> None:
    terz = carregar("resultados/terzaghi/summary.json")
    mand = carregar("resultados/mandel/summary.json")
    cryer = carregar("resultados/cryer/summary.json")

    # h = tamanho do elemento na direcao de drenagem
    h_t = np.array([m["h"] for m in terz["meshes"]], float)          # H/nz
    l2_t = np.array([m["l2_aggregate"] for m in terz["meshes"]], float) * 100

    h_m = np.array([1.0 / m["n_elements"][0] for m in mand["meshes"]], float)   # a/nx
    l2_m = np.array([m["l2_aggregate"] for m in mand["meshes"]], float) * 100

    h_c = np.array([m["h"] for m in cryer["meshes"]], float)
    l2_c = np.array([m["l2_center"] for m in cryer["meshes"]], float) * 100

    series = [
        dict(nome="Terzaghi", h=h_t, l2=l2_t, cor=ev.TEAL, ini=6,
             rot_xy=(0.148, 0.88)),
        dict(nome="Mandel", h=h_m, l2=l2_m, cor=ev.AMBER, ini=16,
             rot_xy=(0.0215, 0.318)),
        dict(nome="Cryer", h=h_c, l2=l2_c, cor=ev.PINK, ini=26,
             rot_xy=(0.145, 3.05)),
    ]
    n_finas_ok = sum(1 for s in series if s["l2"][-1] < 2.0)
    h0 = ini_heroi(n_quadros)                     # 50 em 90 quadros

    pasta = os.path.join(saida, "s4d_convergencia")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(
            fig,
            "Convergência de malha — 3 benchmarks",
            "erro L2 relativo × tamanho do elemento na direção de drenagem",
            "fonte: resultados/{terzaghi,mandel,cryer}/summary.json",
            tag=TAG,
        )
        ev.regua(fig)

        ax = fig.add_axes(ev.eixo(*ev.EIXO_PADRAO))
        ev.style_axes(ax)
        ax.set_xscale("log")
        ax.set_yscale("log")
        ax.set_xlim(0.016, 0.34)
        ax.set_ylim(0.28, 6.2)
        ax.set_xlabel("$h$   (m)", fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG,
                      labelpad=14)
        ax.set_ylabel("erro L2 relativo   (%)", fontsize=ev.pt(ev.PX["rotulo"]),
                      color=ev.FG, labelpad=14)
        ev.fixed_ticks(ax, [0.02, 0.03125, 0.0625, 0.125, 0.25], "x")
        ev.fixed_ticks(ax, [0.3, 0.5, 1.0, 2.0, 5.0], "y")

        # linha do criterio de 2 %
        tcrit = ev.out_cubic(ev.seg(i, 2, 14))
        if tcrit > 0:
            x0, x1 = ax.get_xlim()
            xr = np.geomspace(x0, x1, 200)
            xs, ys = ev.trecho(xr, np.full_like(xr, 2.0), tcrit)
            ax.plot(xs, ys, color=ev.AMBER, lw=2.4, ls=(0, (7, 5)), zorder=3)
            if tcrit > 0.6:
                a = (tcrit - 0.6) / 0.4
                ev.texto_mono(ax, 0.985, 2.16, "critério do projeto:  L2 < 2 %",
                              size_px=ev.PX["anotacao"], color=ev.AMBER,
                              transform=ax.get_yaxis_transform(), ha="right",
                              va="bottom", alpha=a, zorder=4)

        for s in series:
            n = len(s["h"])
            dur = 14.0
            tl = ev.out_cubic(ev.seg(i, s["ini"], s["ini"] + dur))
            if tl > 0:
                xs, ys = ev.trecho(s["h"][::-1], s["l2"][::-1], tl)   # do h maior ao menor
                ax.plot(xs, ys, color=s["cor"], lw=2.6, alpha=0.55, zorder=4)
            for j in range(n):
                jj = n - 1 - j                      # aparece do h maior ao menor
                tp = ev.out_back(min(1.0, max(0.0, ev.seg(
                    i, s["ini"] + dur * j / max(1, n - 1),
                    s["ini"] + dur * j / max(1, n - 1) + 10))))
                if tp <= 0:
                    continue
                ok = s["l2"][jj] < 2.0
                ax.plot([s["h"][jj]], [s["l2"][jj]], marker="o",
                        ms=max(0.1, 16.0 * min(1.3, tp)),
                        mfc=s["cor"] if ok else ev.BG, mec=s["cor"], mew=2.6,
                        alpha=min(1.0, tp), zorder=6)
            trot = ev.out_cubic(ev.seg(i, s["ini"] + 8, s["ini"] + 18))
            if trot > 0:
                ev.texto_mono(ax, s["rot_xy"][0], s["rot_xy"][1], s["nome"],
                              size_px=ev.PX["anotacao"], color=s["cor"],
                              ha="left", va="center", alpha=trot, zorder=7)

        # marcador cheio = aprovado; vazado = acima do criterio
        tleg = ev.out_cubic(ev.seg(i, 38, 50))
        if tleg > 0:
            ax.text(0.03, 0.955, "●  abaixo de 2 %       ○  acima de 2 %",
                    transform=ax.transAxes, ha="left", va="top",
                    fontfamily=ev.MONO, fontsize=ev.pt(ev.PX["nota"]),
                    color=ev.MUTED, alpha=tleg, zorder=10)

        # selo final — revelado inteiro e em repouso (>= 1,0 s antes do corte)
        tsel = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        ev.heroi(fig, "%d de %d abaixo de 2 %%" % (n_finas_ok, len(series)),
                 "malha mais fina · Terzaghi %s %% · Mandel %s %% · Cryer %s %%"
                 % (ev.fmt(l2_t[-1], 2), ev.fmt(l2_m[-1], 2), ev.fmt(l2_c[-1], 2)),
                 alpha=tsel)

        ev.salvar(fig, pasta, i)
    print("s4d: %d quadros em %s" % (n_quadros, pasta))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--saida", default="/work/frames")
    ap.add_argument("--cena", default="todas")
    args = ap.parse_args()
    ev.setup()
    if args.cena in ("todas", "s4a"):
        s4a(args.saida)
    if args.cena in ("todas", "s4b"):
        s4b(args.saida)
    if args.cena in ("todas", "s4c"):
        s4c(args.saida)
    if args.cena in ("todas", "s4d"):
        s4d(args.saida)


if __name__ == "__main__":
    main()
