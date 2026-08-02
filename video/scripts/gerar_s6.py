# -*- coding: utf-8 -*-
"""S6 -- "5 modelos, 5 aprovados": barras, Pareto, Sobol e incerteza.

    s6a_barras  3,5 s (105 quadros)
    s6b_pareto  3,5 s (105 quadros)
    s6c_sobol   3,5 s (105 quadros)
    s6d_uq      3,5 s (105 quadros)
                -----
                14,0 s  (bloco S6 do roteiro: 50,0 s -> 64,0 s)

Fontes reais:
    resultados/ml/comparacao/comparacao_modelos.json  (L2 agregado, tempos, aprovacao)
    resultados/ml/sobol/sobol_indices.json            (S1/ST + intervalos de 95 %)
    resultados/ml/uq/uq_summary.json                  (sigma por amostra, Spearman)
    data/training/fem/training_data.h5                (perfis MEF reais)

REPOUSO DO NUMERO-HEROI: como em S4, o heroi de cada cena e revelado com o
valor REAL inteiro (transicao de opacidade de 10 quadros) e fica PARADO por 30
quadros (1,0 s) antes do corte seco. S6c deixou de ser contagem crescente pelo
mesmo motivo de S4: em autoplay o espectador lia um S1 menor que o medido.

LINHA DE BASE DO MEF: este modulo usa ``baseline_fem.media_sample_wall_time_s_h5``
(11,345 s/amostra, a media MEDIDA no dataset atual) -- e nao os 11,98 s do
progress.json de uma geracao anterior, que estao no mesmo JSON e produzem o
speedup de 4 559x. E a escolha CONSERVADORA, e a mesma que
``resultados/ml/uq/uq_summary.json`` ja declara em texto. O speedup exibido
(~4 317x) e recalculado aqui a partir dos dois tempos medidos.

Uso (dentro do container poro3d-train):
    python /repo/video/scripts/gerar_s6.py [--saida /work/frames]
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

#: quadros de repouso do heroi no valor real + quadros da revelacao
REPOUSO, REVELA = 30, 10


def ini_heroi(n_quadros: int) -> int:
    return n_quadros - REPOUSO - REVELA


def baseline_fem_s(cmp_: dict) -> float:
    """Linha de base do MEF em segundos por amostra (media MEDIDA no H5)."""
    return float(cmp_["baseline_fem"]["media_sample_wall_time_s_h5"])


def ms_rotulo(ms: float) -> str:
    """Tempo em ms com o MESMO arredondamento de S1 abaixo de 10 ms (2 casas)."""
    return ev.fmt(ms, 2 if ms < 10 else 1)


ROTULOS = {"gp": "GP", "mlp": "MLP", "pinn": "PINN", "fno": "FNO", "rf": "RF"}
NOMES = {"gp": "Processo Gaussiano", "mlp": "Rede Neural MLP",
         "pinn": "PINN (DeepXDE)", "fno": "FNO 2D", "rf": "Floresta Aleatória"}


def carregar(caminho: str):
    with open(os.path.join(REPO, caminho), encoding="utf-8") as fh:
        return json.load(fh)


def _modelos():
    """(chave, L2 % agregado, tempo ms/amostra, aprovado) ordenados do melhor ao pior."""
    cmp_ = carregar("resultados/ml/comparacao/comparacao_modelos.json")
    itens = []
    for chave, bloco in cmp_["modelos"].items():
        itens.append(dict(
            chave=chave,
            l2=bloco["fields_test"]["aggregate"]["rel_l2"] * 100.0,
            ms=bloco["timing"]["t_per_sample_ms_mean"],
            ms_mediana=bloco["timing"]["t_per_sample_ms_median"],
            aprovado=bool(cmp_["aprovacao"]["por_modelo"][chave]),
            speedup=bloco["timing"]["speedup_vs_fem"],
        ))
    itens.sort(key=lambda d: d["l2"])
    return itens, cmp_


# ===================================================================== #
# S6a -- barras de erro L2
# ===================================================================== #
def s6a(saida: str, n_quadros: int = 105) -> None:
    itens, cmp_ = _modelos()
    criterio = cmp_["criterios_aceitacao"]["rel_l2_max"] * 100.0     # 10 %
    n_ok = int(cmp_["aprovacao"]["n_aprovados"])
    n_tot = int(cmp_["aprovacao"]["n_modelos_avaliados"])
    h0 = ini_heroi(n_quadros)

    pasta = os.path.join(saida, "s6a_barras")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "5 modelos substitutos, 5 aprovados",
                 "erro L2 relativo agregado · 75 amostras do split de teste",
                 "fonte: resultados/ml/comparacao/comparacao_modelos.json",
                 tag="5 modelos, 5 aprovados")
        ev.regua(fig)

        ax = fig.add_axes(ev.eixo(212, 262, 790, 620))
        ev.style_axes(ax)
        ax.set_xlim(0, criterio * 1.14)
        ax.set_ylim(len(itens) - 0.45, -0.55)
        ax.set_xlabel("erro L2 relativo agregado   (%)",
                      fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG, labelpad=14)
        ax.set_yticks(range(len(itens)))
        ax.set_yticklabels([ROTULOS[d["chave"]] for d in itens])
        for lbl in ax.get_yticklabels():
            lbl.set_fontfamily(ev.MONO)
            lbl.set_fontsize(ev.pt(26))
            lbl.set_color(ev.FG)
        ax.set_xticks([0, 2, 4, 6, 8, 10])
        ev.comma_axis(ax, "x")

        # linha do criterio ao fundo
        tc = ev.out_cubic(ev.seg(i, 2, 16))
        if tc > 0:
            y0, y1 = ax.get_ylim()
            ys = np.linspace(y0, y1, 100)
            xs, yy = ev.trecho(np.full_like(ys, criterio), ys, tc)
            ax.plot(xs, yy, color=ev.AMBER, lw=2.4, ls=(0, (7, 5)), zorder=2)
            if tc > 0.7:
                ev.texto_mono(ax, criterio * 0.975, -0.50,
                              "critério do projeto\nL2 ≤ %s %%" % ev.fmt(criterio),
                              size_px=ev.PX["nota"], color=ev.AMBER, ha="right",
                              va="top", alpha=ev.a01((tc - 0.7) / 0.3), zorder=3,
                              linespacing=1.5)

        for j, d in enumerate(itens):
            ini = 8 + 6 * j
            t = ev.out_cubic(ev.seg(i, ini, ini + 20))
            if t <= 0:
                continue
            cor = ev.TEAL if d["chave"] == "gp" else ev.AMBER
            ax.barh(j, d["l2"] * t, height=0.54, color=cor, alpha=0.92,
                    zorder=4, linewidth=0)
            if t > 0.55:
                a = ev.a01((t - 0.55) / 0.35)
                ev.texto_mono(ax, d["l2"] * t + criterio * 0.016, j,
                              ev.fmt(d["l2"], 2) + " %", size_px=28, color=cor,
                              ha="left", va="center", alpha=a, zorder=5)

        # selo final
        ts = ev.out_cubic(ev.seg(i, 48, 62))
        if ts > 0:
            x0b, y0b, larg, alt = 0.272, 0.655, 0.512, 0.190
            ax.add_patch(plt.Rectangle(
                (x0b, y0b), larg, alt, transform=ax.transAxes, fill=True,
                facecolor=ev.BG, edgecolor=ev.TEAL, lw=2.2, alpha=ts, zorder=8))
            ax.text(x0b + larg / 2, y0b + alt * 0.63,
                    "%d de %d aprovados" % (n_ok, n_tot), transform=ax.transAxes,
                    ha="center", va="center", fontfamily=ev.MONO,
                    fontsize=ev.pt(32), color=ev.TEAL, alpha=ts, zorder=9)
            ax.text(x0b + larg / 2, y0b + alt * 0.26,
                    "R² ≥ 0,90  e  L2 ≤ 10 % por variável", transform=ax.transAxes,
                    ha="center", va="center", fontfamily=ev.MONO,
                    fontsize=ev.pt(17), color=ev.MUTED, alpha=ts, zorder=9)

        th = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        melhor = itens[0]
        ev.heroi(fig, "%s = %s %%" % (ROTULOS[melhor["chave"]], ev.fmt(melhor["l2"], 2)),
                 "melhor modelo substituto · %s" % NOMES[melhor["chave"]],
                 alpha=th)
        ev.salvar(fig, pasta, i)
    print("s6a: %d quadros em %s" % (n_quadros, pasta))


# ===================================================================== #
# S6b -- fronteira de Pareto (acuracia x tempo de inferencia)
# ===================================================================== #
def s6b(saida: str, n_quadros: int = 105) -> None:
    itens, cmp_ = _modelos()
    fem_ms = baseline_fem_s(cmp_) * 1000.0                # 11 345 ms (medido no H5)
    gp = [d for d in itens if d["chave"] == "gp"][0]
    speedup = fem_ms / gp["ms"]                           # ~4 317x
    h0 = ini_heroi(n_quadros)

    # nao dominados: nenhum outro e melhor (ou igual) nos DOIS eixos
    nao_dom = []
    for d in itens:
        dominado = any((o["ms"] <= d["ms"] and o["l2"] <= d["l2"] and o is not d)
                       for o in itens)
        if not dominado:
            nao_dom.append(d)
    nao_dom.sort(key=lambda d: d["ms"])

    # posicao do rotulo de cada ponto (multiplicador em x, deslocamento em y)
    desloc = {
        "gp": dict(mx=1.35, dy=-0.30, ha="left", va="top"),
        "mlp": dict(mx=1.35, dy=-0.30, ha="left", va="top"),
        "pinn": dict(mx=1.35, dy=+0.30, ha="left", va="bottom"),
        "fno": dict(mx=0.70, dy=+0.30, ha="right", va="bottom"),
        "rf": dict(mx=1.35, dy=+0.30, ha="left", va="bottom"),
    }
    ordem_entrada = ["rf", "fno", "pinn", "mlp", "gp"]

    pasta = os.path.join(saida, "s6b_pareto")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "Acurácia × tempo de inferência",
                 "lote = 1 · média de 50 medições após 10 aquecimentos",
                 "fonte: comparacao_modelos.json · base do MEF = "
                 "%s s/amostra medidos no dataset" % ev.fmt(fem_ms / 1000.0, 3),
                 tag="5 modelos, 5 aprovados")
        ev.regua(fig)

        ax = fig.add_axes(ev.eixo(196, 262, 808, 620))
        ev.style_axes(ax)
        ax.set_xscale("log")
        ax.set_xlim(1.2, 2.6e4)
        ax.set_ylim(-0.85, 7.45)
        ax.set_xlabel("tempo por amostra   (ms)", fontsize=ev.pt(ev.PX["rotulo"]),
                      color=ev.FG, labelpad=14)
        ax.set_ylabel("erro L2 relativo agregado   (%)",
                      fontsize=ev.pt(ev.PX["rotulo"]), color=ev.FG, labelpad=14)
        ev.fixed_ticks(ax, [10, 100, 1000, 10000], "x",
                       labels=["10", "100", "1 000", "10 000"])
        ax.set_yticks([0, 2, 4, 6])
        ev.comma_axis(ax, "y")

        # referencia do MEF
        tf = ev.out_cubic(ev.seg(i, 2, 14))
        if tf > 0:
            y0, y1 = ax.get_ylim()
            ys = np.linspace(y0, y1, 100)
            xs, yy = ev.trecho(np.full_like(ys, fem_ms), ys, tf)
            ax.plot(xs, yy, color=ev.AMBER, lw=2.6, ls=(0, (7, 5)), zorder=3)
            if tf > 0.6:
                ev.texto_mono(ax, fem_ms * 0.60, 1.30,
                              "MEF:  %s ms por simulação" % ev.milhar(fem_ms),
                              size_px=ev.PX["nota"], color=ev.AMBER, ha="left",
                              va="bottom", rotation=90,
                              alpha=ev.a01((tf - 0.6) / 0.4), zorder=4)

        for j, chave in enumerate(ordem_entrada):
            d = [x for x in itens if x["chave"] == chave][0]
            ini = 12 + 6 * j
            t = ev.out_back(min(1.0, max(0.0, ev.seg(i, ini, ini + 12))))
            if t <= 0:
                continue
            cor = ev.TEAL if chave == "gp" else ev.AMBER
            ax.plot([d["ms"]], [d["l2"]], marker="o",
                    ms=max(0.1, 22.0 * min(1.25, t)), mfc=cor, mec=ev.BG,
                    mew=2.4, alpha=min(1.0, t), zorder=6)
            if t > 0.6:
                dp = desloc[chave]
                ev.texto_mono(ax, d["ms"] * dp["mx"], d["l2"] + dp["dy"],
                              "%s · %s ms" % (ROTULOS[chave], ms_rotulo(d["ms"])),
                              size_px=22, color=cor, ha=dp["ha"], va=dp["va"],
                              alpha=ev.a01((t - 0.6) / 0.4), zorder=7)

        # fronteira de Pareto: escada de minimizacao nos dois eixos
        # (desce em cada ponto nao dominado, corre para o proximo)
        tp = ev.out_cubic(ev.seg(i, 42, 58))
        if tp > 0:
            x0, x1 = ax.get_xlim()
            y0, y1 = ax.get_ylim()
            px, py = [nao_dom[0]["ms"]], [y1]
            for k, d in enumerate(nao_dom):
                px.append(d["ms"])
                py.append(d["l2"])
                prox = nao_dom[k + 1]["ms"] if k + 1 < len(nao_dom) else x1
                px.append(prox)
                py.append(d["l2"])
            xs, ys = ev.trecho(np.array(px), np.array(py), tp)
            ax.plot(xs, ys, color=ev.TEAL, lw=2.6, alpha=0.9, zorder=5)
            ax.fill_between([nao_dom[-1]["ms"], x1], nao_dom[-1]["l2"], y1,
                            color=ev.TEAL, alpha=0.030 * tp, zorder=1,
                            linewidth=0)

        tt = ev.out_cubic(ev.seg(i, 54, 66))
        if tt > 0:
            ax.text(0.42, 0.24,
                    "fronteira de Pareto: %s\núnico ponto não dominado —\n"
                    "melhor em acurácia E em tempo"
                    % "  ".join(ROTULOS[d["chave"]] for d in nao_dom),
                    transform=ax.transAxes, ha="left", va="center",
                    fontfamily=ev.SANS, fontsize=ev.pt(ev.PX["sub"]),
                    color=ev.FG, alpha=tt, zorder=9, linespacing=1.6)

        th = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        ev.heroi(fig, "%s ×" % ev.milhar(speedup),
                 "aceleração do GP sobre o MEF (%s ms ÷ %s ms)"
                 % (ev.milhar(fem_ms), ms_rotulo(gp["ms"])),
                 alpha=th)
        ev.salvar(fig, pasta, i)
    print("s6b: %d quadros em %s" % (n_quadros, pasta))


# ===================================================================== #
# S6c -- indices de Sobol do recalque
# ===================================================================== #
def s6c(saida: str, n_quadros: int = 105) -> None:
    sob = carregar("resultados/ml/sobol/sobol_indices.json")
    alvo = sob["sobol_surrogate"]["settlement"]
    nomes = sob["sampling_space"]["names"]
    simb = {"permeability": "$k$", "young_modulus": "$E$",
            "poisson_ratio": "$\\nu$", "biot_coefficient": "$\\alpha$",
            "porosity": "$\\phi$"}
    legenda_par = {"permeability": "permeab.", "young_modulus": "Young",
                   "poisson_ratio": "Poisson", "biot_coefficient": "Biot",
                   "porosity": "porosid."}

    s1 = np.array([alvo["S1"][n] for n in nomes])
    s1c = np.array([alvo["S1_conf"][n] for n in nomes])
    st = np.array([alvo["ST"][n] for n in nomes])
    stc = np.array([alvo["ST_conf"][n] for n in nomes])
    dom = alvo["dominant_by_ST"]
    j_dom = nomes.index(dom)
    n_aval = int(sob["n_evaluations"])
    h0 = ini_heroi(n_quadros)

    x = np.arange(len(nomes))
    larg = 0.36
    pasta = os.path.join(saida, "s6c_sobol")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "Sensibilidade de Sobol — recalque",
                 "Saltelli · %s avaliações do modelo substituto GP · IC de 95 %%"
                 % ev.milhar(n_aval),
                 "fonte: resultados/ml/sobol/sobol_indices.json",
                 tag="5 modelos, 5 aprovados")
        ev.regua(fig)
        ev.legenda_linha(fig, [(ev.TEAL, "S1  (efeito principal)"),
                               (ev.AMBER, "ST  (efeito total)")],
                         alpha=ev.out_cubic(ev.seg(i, 2, 12)))

        ax = fig.add_axes(ev.eixo(196, 268, 808, 616))
        ev.style_axes(ax)
        ax.set_xlim(-0.62, len(nomes) - 0.38)
        ax.set_ylim(-0.045, 1.16)
        ax.set_ylabel("índice de Sobol", fontsize=ev.pt(ev.PX["rotulo"]),
                      color=ev.FG, labelpad=14)
        ax.set_xticks(x)
        ax.set_xticklabels([simb[n] for n in nomes])
        for lbl in ax.get_xticklabels():
            lbl.set_fontsize(ev.pt(30))
            lbl.set_color(ev.FG)
        ax.set_yticks([0.0, 0.25, 0.5, 0.75, 1.0])
        ev.comma_axis(ax, "y")
        for j, n in enumerate(nomes):
            ax.text(j, -0.105, legenda_par[n], ha="center", va="top",
                    transform=ax.get_xaxis_transform(), clip_on=False,
                    fontfamily=ev.MONO, fontsize=ev.pt(17), color=ev.FAINT)

        for j in range(len(nomes)):
            ini = 6 + 6 * j
            t = ev.out_cubic(ev.seg(i, ini, ini + 18))
            if t <= 0:
                continue
            for desl, val, conf, cor in ((-larg / 2 - 0.02, s1[j], s1c[j], ev.TEAL),
                                         (+larg / 2 + 0.02, st[j], stc[j], ev.AMBER)):
                ax.bar(x[j] + desl, val * t, width=larg, color=cor, alpha=0.92,
                       zorder=4, linewidth=0)
                if t > 0.8:
                    a = ev.a01((t - 0.8) / 0.2)
                    ax.errorbar(x[j] + desl, val, yerr=conf, ecolor=ev.FG,
                                elinewidth=2.0, capsize=9, capthick=2.0,
                                alpha=0.75 * a, zorder=6, fmt="none")

        # destaque do parametro dominante
        td = ev.out_cubic(ev.seg(i, 44, 58))
        if td > 0:
            ax.annotate("$E$ domina o recalque\nS1 = %s    ST = %s"
                        % (ev.fmt(s1[j_dom], 2), ev.fmt(st[j_dom], 2)),
                        xy=(x[j_dom] + larg / 2 + 0.02, st[j_dom]), xycoords="data",
                        xytext=(0.455, 0.905), textcoords="axes fraction",
                        fontfamily=ev.MONO, fontsize=ev.pt(ev.PX["anotacao"]),
                        color=ev.FG, ha="left", va="center", alpha=td, zorder=9,
                        linespacing=1.5,
                        arrowprops=dict(arrowstyle="-", color=ev.FAINT, lw=1.6,
                                        alpha=0.8 * td, shrinkB=12))
            ax.text(0.455, 0.735,
                    "a rigidez comanda o recalque;\na permeabilidade não entra",
                    transform=ax.transAxes, ha="left", va="center",
                    fontfamily=ev.SANS, fontsize=ev.pt(ev.PX["sub"]),
                    color=ev.MUTED, alpha=td, zorder=9, linespacing=1.6)

        th = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        ev.heroi(fig, "S1 = " + ev.fmt(s1[j_dom], 2),
                 "módulo de Young · soma dos S1 = %s"
                 % ev.fmt(alvo["sum_S1"], 2), alpha=th)
        ev.salvar(fig, pasta, i)
    print("s6c: %d quadros em %s" % (n_quadros, pasta))


# ===================================================================== #
# S6d -- incerteza do GP cresce longe do centro do espaco parametrico
# ===================================================================== #
def s6d(saida: str, n_quadros: int = 105) -> None:
    uq = carregar("resultados/ml/uq/uq_summary.json")
    ps = uq["per_sample"]
    ti = np.array(ps["test_indices"])
    dc = np.array(ps["test_d_center"], float)
    sg = np.array(ps["sigma_mean_per_sample"]["gp_fields"]["pressure"], float)
    hip = uq["hypothesis_border"]["per_model"]["gp_fields"]["pressure"]
    rho = float(hip["test_dist_center"]["rho"])
    pval = float(hip["test_dist_center"]["p_value"])
    razao = float(hip["sigma_ratio_out_in"])

    h0 = ini_heroi(n_quadros)
    j_centro = int(np.argmin(dc))          # amostra mais central
    j_borda = int(np.argmax(dc))           # amostra mais periferica
    it = 4                                 # mesmo passo adimensional (Tv = 0,2)

    with h5py.File(H5, "r") as h:
        z = h["z_coords"][:]
        tn = h["t_normalized"][:]
        perf_c = h["pressure_fields"][int(ti[j_centro])][it].astype(float)
        pini_c = float(np.abs(h["pressure_fields"][int(ti[j_centro])]).max())
        perf_b = h["pressure_fields"][int(ti[j_borda])][it].astype(float)
        pini_b = float(np.abs(h["pressure_fields"][int(ti[j_borda])]).max())
    tv = 2.0 * float(tn[it])

    AMPL = 15.0        # ampliacao da banda +-2 sigma (declarada em tela)
    casos = [
        dict(perf=perf_c / pini_c, meia=2 * sg[j_centro] / pini_c * AMPL,
             cor=ev.TEAL, idx=int(ti[j_centro]), d=dc[j_centro], sig=sg[j_centro],
             rot="mais central", ini=18),   # noqa: E501
        dict(perf=perf_b / pini_b, meia=2 * sg[j_borda] / pini_b * AMPL,
             cor=ev.AMBER, idx=int(ti[j_borda]), d=dc[j_borda], sig=sg[j_borda],
             rot="mais periférica", ini=34),
    ]

    ordem = np.argsort(dc)
    pasta = os.path.join(saida, "s6d_uq")
    for i in range(n_quadros):
        fig = ev.nova_figura()
        ev.cromo(fig, "O modelo sabe quando não sabe",
                 "incerteza do GP (posterior) · 75 amostras do split de teste",
                 "fonte: resultados/ml/uq/uq_summary.json + training_data.h5",
                 tag="5 modelos, 5 aprovados")
        ev.regua(fig)

        # ---- painel superior: perfil normalizado + banda +-2 sigma ------ #
        ax = fig.add_axes(ev.eixo(196, 516, 808, 344))
        ev.style_axes(ax)
        ax.set_xlim(-0.02, 1.03)
        ax.set_ylim(-0.22, 1.10)
        ax.set_xlabel("$z/H$   (0 = face drenada)", fontsize=ev.pt(21),
                      color=ev.FG, labelpad=8)
        ax.set_ylabel("$p/p_{ini}$", fontsize=ev.pt(21), color=ev.FG, labelpad=10)
        ax.set_xticks([0.0, 0.25, 0.5, 0.75, 1.0])
        ax.set_yticks([0.0, 0.5, 1.0])
        ax.tick_params(labelsize=ev.pt(18))
        ev.comma_axis(ax)

        tperf = ev.seg(i, 2, 18)
        if tperf > 0:
            xs, ys = ev.trecho(z, casos[0]["perf"], tperf)
            ax.plot(xs, ys, color=ev.FG, lw=3.0, zorder=6)

        for c in casos:
            tb = ev.out_cubic(ev.seg(i, c["ini"], c["ini"] + 20))
            if tb <= 0:
                continue
            meia = c["meia"] * tb
            ax.fill_between(z, c["perf"] - meia, c["perf"] + meia, color=c["cor"],
                            alpha=0.16 if c is casos[1] else 0.45, linewidth=0,
                            zorder=3 if c is casos[1] else 4)
            ax.plot(z, c["perf"] + meia, color=c["cor"], lw=1.8, alpha=0.9, zorder=5)
            ax.plot(z, c["perf"] - meia, color=c["cor"], lw=1.8, alpha=0.9, zorder=5)

        tl = ev.out_cubic(ev.seg(i, 24, 38))
        if tl > 0:
            for k, c in enumerate(casos):
                a = tl if k == 0 else ev.out_cubic(ev.seg(i, 40, 52))
                if a <= 0:
                    continue
                ev.texto_mono(ax, 0.030, 0.965 - 0.082 * k,
                              "amostra %3d · %-14s · d = %s · σ = %s Pa"
                              % (c["idx"], c["rot"], ev.fmt(c["d"], 2),
                                 ev.fmt(c["sig"], 1)),
                              size_px=19, color=c["cor"], transform=ax.transAxes,
                              ha="left", va="top", alpha=a, zorder=9)
            ev.texto_mono(ax, 0.985, 0.44,
                          "perfil MEF em Tv = %s\nbanda ±2σ do GP, ampliada %s×\n"
                          "σ = média do campo de pressão"
                          % (ev.fmt(tv, 1), ev.fmt(AMPL, 0)),
                          size_px=18, color=ev.MUTED, transform=ax.transAxes,
                          ha="right", va="top", alpha=tl, zorder=9, linespacing=1.5)

        # ---- painel inferior: sigma x distancia ao centro --------------- #
        ax2 = fig.add_axes(ev.eixo(196, 232, 808, 196))
        ev.style_axes(ax2)
        ax2.set_yscale("log")
        ax2.set_xlim(0.20, 0.93)
        ax2.set_ylim(30, 3000)
        ax2.set_xlabel("distância ao centro do espaço paramétrico",
                       fontsize=ev.pt(21), color=ev.FG, labelpad=8)
        ax2.set_ylabel("σ do GP   (Pa)", fontsize=ev.pt(21), color=ev.FG,
                       labelpad=10)
        ax2.set_xticks([0.2, 0.4, 0.6, 0.8])
        ax2.tick_params(labelsize=ev.pt(18))
        ev.comma_axis(ax2, "x")
        ev.log_comma_axis(ax2, "y")

        n = int(round(len(ordem) * ev.out_cubic(ev.seg(i, 10, 54))))
        if n > 0:
            sel = ordem[:n]
            ax2.plot(dc[sel], sg[sel], ls="none", marker="o", ms=9, mfc=ev.TEAL,
                     mec=ev.BG, mew=1.0, alpha=0.75, zorder=4)
        for c, j in ((casos[0], j_centro), (casos[1], j_borda)):
            tb = ev.out_cubic(ev.seg(i, c["ini"], c["ini"] + 16))
            if tb > 0:
                ax2.plot([dc[j]], [sg[j]], marker="o", ms=17 * min(1.0, tb),
                         mfc=c["cor"], mec=ev.BG, mew=2.2, zorder=6)

        tr = ev.out_cubic(ev.seg(i, 52, 64))
        if tr > 0:
            ev.texto_mono(ax2, 0.030, 0.93,
                          "ρ de Spearman = %s   (p = %s)"
                          % (ev.fmt(rho, 2), ev.fmt(float("%.0e" % pval))),
                          size_px=20, color=ev.FG, transform=ax2.transAxes,
                          ha="left", va="top", alpha=tr, zorder=9)

        th = ev.out_cubic(ev.seg(i, h0, h0 + REVELA))
        ev.heroi(fig, "σ  %s × maior fora" % ev.fmt(razao, 1),
                 "94 amostras fora do envelope de treino  vs  75 dentro",
                 alpha=th)
        ev.salvar(fig, pasta, i)
    print("s6d: %d quadros em %s" % (n_quadros, pasta))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--saida", default="/work/frames")
    ap.add_argument("--cena", default="todas")
    args = ap.parse_args()
    ev.setup()
    if args.cena in ("todas", "s6a"):
        s6a(args.saida)
    if args.cena in ("todas", "s6b"):
        s6b(args.saida)
    if args.cena in ("todas", "s6c"):
        s6c(args.saida)
    if args.cena in ("todas", "s6d"):
        s6d(args.saida)


if __name__ == "__main__":
    main()
