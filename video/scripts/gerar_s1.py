# -*- coding: utf-8 -*-
"""Cena S1 — GANCHO (7,0 s · 210 quadros · 1080x1080).

    0,00-0,40 s  preto absoluto
    0,40-2,80 s  "11,35 s" ambar gigante + "cada simulacao de elementos finitos"
    2,80-3,00 s  CORTE SECO para preto
    3,00-5,00 s  "2,63 ms" teal ainda maior + "a mesma resposta, pelo modelo
                 substituto"
    5,00-5,93 s  os dois valores encolhem para o topo e o CONTADOR sobe de 0
                 ate "4 317x" com desaceleracao cubica
    5,93-7,00 s  o valor final fica PARADO por 32 quadros (1,07 s), sob o rotulo
                 "mais rapido, com R2 = 0,99999". E o quadro do poster.

REGRA DE HONESTIDADE — todo numero desta cartela vem de execucao real, lido de
``resultados/ml/comparacao/comparacao_modelos.json`` (gerado por
``backend/solver/evaluate_all_models.py``, seed 42, avaliacao unica no split de
teste). O script LE o JSON: nao ha nenhum literal numerico digitado a mao.

    baseline_fem.media_sample_wall_time_s_h5   = 11.345  s/amostra (MEF FEniCSx)
    modelos.gp.timing.t_per_sample_ms_mean     = 2.6277 ms/amostra (lote 1)
    modelos.gp.fields_test.aggregate.r2        = 0.9999894

LINHA DE BASE DO MEF -- decisao registrada. O mesmo JSON traz DOIS tempos de
MEF por amostra: ``s_por_amostra = 11.98`` (progress.json de uma geracao
anterior, que e o divisor do campo ``speedup_vs_fem = 4559.078``) e
``media_sample_wall_time_s_h5 = 11.345`` (a media MEDIDA nas 500 amostras do
dataset atual, identica a ``wall_time_mean_s`` de data/training/fem/metadata.json).
``resultados/ml/uq/uq_summary.json`` declara em texto que "o valor medido no H5
atual e 11.345 s -- os speedups usam o valor medido (conservador)". Publicar
4 559x no video enquanto o proprio relatorio de UQ usa a base conservadora seria
uma contradicao publica, e a diferenca so existe a favor do projeto. Esta cena
usa a base MEDIDA e recalcula o speedup a partir dos dois tempos medidos:
11,345 s / 2,6277 ms = 4 317x. O rodape declara as duas bases em tela.

Observacao registrada: o roteiro rascunhou "2,5 ms"; o valor MEDIDO e 2,63 ms.
Prevalece o dado real. Mantido 2,63 ms.
"""
from __future__ import annotations

import json
import os

import estilo_cartela as ec
from estilo_cartela import (AMBER, FAINT, FG, GRID, MUTED, TEAL, Trecho, blit,
                            ent, in_out_cubic, lerp, out_cubic, render, seg,
                            texto)

REPO = os.environ.get("PORO3D_REPO", "/repo")
SAIDA = os.environ.get("PORO3D_QUADROS", "/work/frames")
FONTE_JSON = "resultados/ml/comparacao/comparacao_modelos.json"

N = 210                                     # 7,0 s a 30 fps

# --------------------------------------------------------------------- #
# dados REAIS
# --------------------------------------------------------------------- #
with open(os.path.join(REPO, FONTE_JSON), encoding="utf-8") as fh:
    D = json.load(fh)

GP = D["modelos"]["gp"]
FEM_S = float(D["baseline_fem"]["media_sample_wall_time_s_h5"])   # 11.345 s
FEM_S_PROGRESS = float(D["baseline_fem"]["s_por_amostra"])        # 11.98 s
GP_MS = float(GP["timing"]["t_per_sample_ms_mean"])               # 2.6277 ms
SPEEDUP = FEM_S * 1000.0 / GP_MS                                  # 4317.3
R2 = float(GP["fields_test"]["aggregate"]["r2"])                  # 0.9999894

TXT_FEM = ec.fmt(FEM_S, 2)                  # "11,35" (base medida)
TXT_GP = ec.fmt(GP_MS, 2)                   # "2,63"
TXT_R2 = ec.fmt(R2, 5)                      # "0,99999"
ALVO = int(round(SPEEDUP))                  # 4317

# --------------------------------------------------------------------- #
# marcas de tempo (quadros)
# --------------------------------------------------------------------- #
A0, A1 = 12, 84             # 0,40 s .. 2,80 s  — bloco ambar
B1 = 90                     # 3,00 s            — fim do corte seco
C1 = 150                    # 5,00 s            — fim do bloco teal
MOVE0, MOVE1 = 150, 160     # encolhimento para o topo (0,33 s)
# A contagem termina em 178 e o valor real fica PARADO ate o fim do clipe (209):
# 32 quadros = 1,07 s. Antes ela terminava em 199 e sobravam 0,37 s -- em
# autoplay o espectador lia um numero MENOR que o medido durante quase toda a
# cena, e o poster (tirado em 6,93 s) so era honesto por acidente.
CONT0, CONT1 = 157, 178     # contagem 0 -> 4 317

# --------------------------------------------------------------------- #
# tipografia (corpos escolhidos para caberem com margem >= 100 px)
# --------------------------------------------------------------------- #
CORPO_A, CORPO_B, CORPO_TOPO, CORPO_CONT = 210, 225, 64, 200

F_A_NUM, F_A_UNI = ec.jb(CORPO_A, 600), ec.jb(CORPO_A, 400)
F_B_NUM, F_B_UNI = ec.jb(CORPO_B, 600), ec.jb(CORPO_B, 400)
F_T_NUM, F_T_UNI = ec.jb(CORPO_TOPO, 600), ec.jb(CORPO_TOPO, 400)
F_CONT = ec.jb(CORPO_CONT, 700)
F_SUB = ec.sg(34, 400)
F_ROT = ec.jb(22, 400)
F_PE = ec.jb(18, 400)

#: "espaco fino" entre valor e unidade (roteiro: "Unidades com espaco fino")
FINO = 0.26
#: separador de milhar do contador (mais apertado que o espaco mono cheio)
MILHAR = 0.32


def _valor(num: str, uni: str, f_num, f_uni, cor):
    return [Trecho(num, f_num, cor, gap=FINO * f_num.size), Trecho(uni, f_uni, cor)]


# blocos estaticos (rasterizados uma unica vez e reutilizados nos 210 quadros)
B_FEM_G = render(_valor(TXT_FEM, "s", F_A_NUM, F_A_UNI, AMBER))
B_GP_G = render(_valor(TXT_GP, "ms", F_B_NUM, F_B_UNI, TEAL))
B_FEM_P = render(_valor(TXT_FEM, "s", F_T_NUM, F_T_UNI, AMBER))
B_GP_P = render(_valor(TXT_GP, "ms", F_T_NUM, F_T_UNI, TEAL))
B_SUB_A = render(Trecho("cada simulação de elementos finitos", F_SUB, MUTED,
                        tracking=0.4))
B_SUB_B = render(Trecho("a mesma resposta, pelo modelo substituto", F_SUB, MUTED,
                        tracking=0.4))
B_ROT_A = render(Trecho("elementos finitos", F_ROT, FAINT))
B_ROT_B = render(Trecho("modelo substituto", F_ROT, FAINT))
#: o "÷" entre os dois valores torna a aritmetica do contador explicita
B_DIV = render(Trecho("÷", ec.jb(40, 400), FAINT))
B_LEGENDA = render([Trecho("mais rápido, com ", ec.sg(34, 400), MUTED),
                    Trecho("R² = " + TXT_R2, ec.jb(34, 600), TEAL)])
B_PE = render(Trecho("fonte: " + FONTE_JSON + " · lote = 1", F_PE, FAINT))
#: as DUAS linhas de base do MEF declaradas em tela (ver docstring)
B_PE2 = render(Trecho(
    "linha de base do MEF: %s s/amostra medidos no dataset "
    "(progress.json da geração: %s s → %s ×)"
    % (ec.fmt(FEM_S, 3), ec.fmt(FEM_S_PROGRESS, 2),
       ec.milhar(FEM_S_PROGRESS * 1000.0 / GP_MS)),
    ec.jb(16, 400), FAINT))


def _runs_contador(v: int):
    """Runs do contador com separador de milhar apertado + sufixo multiplicador."""
    partes = f"{v:,}".split(",")
    runs = []
    for k, p in enumerate(partes):
        gap = MILHAR * CORPO_CONT if k < len(partes) - 1 else 0.0
        runs.append(Trecho(p, F_CONT, TEAL, gap=gap))
    runs.append(Trecho("×", ec.jb(CORPO_CONT, 500), TEAL))
    return runs


#: borda direita fixa do contador — os digitos crescem para a ESQUERDA (efeito
#: odometro) e o estado final fica exatamente centrado no quadro.
X_CONT_DIR = 540 + ec.largura(_runs_contador(ALVO)) / 2.0

# posicoes (verticais calibradas para que o bloco de tinta fique centrado)
Y_REGUA = 385               # filete colorido acima do numero grande
Y_HERO = 595                # linha de base dos numeros grandes
Y_SUB = 680                 # linha de base da sublinha
Y_TOPO = 318                # linha de base do par no topo
Y_ROT = 358                 # rotulos das colunas do topo
Y_FILETE = 402              # filete separando o par do contador
Y_CONT = 690                # linha de base do contador
Y_LEGENDA = 770             # "mais rapido, com R2 = ..."
X_ESQ, X_DIR = 330, 750     # centros das colunas do topo


def desenha(i: int):
    img = ec.quadro()
    lay, d = ec.camada_formas()

    # ---------------- 0,00-0,40 s · preto absoluto -----------------------
    # (sem esta guarda os 12 primeiros quadros caiam no ultimo bloco, que com
    #  t = 0 desenha o "2,63 ms" grande e opaco no centro — o gancho comecava
    #  pelo fim.)
    if i < A0:
        return img

    # ---------------- 0,40-2,80 s · bloco ambar --------------------------
    if A0 <= i < A1:
        a = ent(i, A0, A0 + 12)
        s = lerp(0.96, 1.0, out_cubic(seg(i, A0, A0 + 18)))
        lr = 140 * out_cubic(seg(i, A0 + 2, A0 + 20))
        ec.linha(d, (540 - lr / 2, Y_REGUA), (540 + lr / 2, Y_REGUA), AMBER, 3.0, a)
        ec.aplicar_formas(img, lay)
        blit(img, B_FEM_G, 540, Y_HERO, "cb", a, s)
        a2 = ent(i, A0 + 7, A0 + 19)
        blit(img, B_SUB_A, 540, Y_SUB + 14 * (1 - out_cubic(seg(i, A0 + 7, A0 + 25))),
             "cb", a2)
        return img

    # ---------------- 2,80-3,00 s · corte seco (preto) -------------------
    if A1 <= i < B1:
        return img

    # ---------------- 3,00-5,00 s · bloco teal ---------------------------
    if B1 <= i < C1:
        a = ent(i, B1, B1 + 12)
        s = lerp(0.96, 1.0, out_cubic(seg(i, B1, B1 + 18)))
        lr = 140 * out_cubic(seg(i, B1 + 2, B1 + 20))
        ec.linha(d, (540 - lr / 2, Y_REGUA), (540 + lr / 2, Y_REGUA), TEAL, 3.0, a)
        ec.aplicar_formas(img, lay)
        blit(img, B_GP_G, 540, Y_HERO, "cb", a, s)
        a2 = ent(i, B1 + 7, B1 + 19)
        blit(img, B_SUB_B, 540, Y_SUB + 14 * (1 - out_cubic(seg(i, B1 + 7, B1 + 25))),
             "cb", a2)
        return img

    # ---------------- 5,00-7,00 s · comparacao + contador ----------------
    t = in_out_cubic(seg(i, MOVE0, MOVE1))          # 0 = centro grande, 1 = topo

    # filete separando o par do contador
    lr = 370 * out_cubic(seg(i, MOVE1 - 4, MOVE1 + 14))
    ec.linha(d, (540 - lr, Y_FILETE), (540 + lr, Y_FILETE), GRID, 2.0, 1.0)
    ec.aplicar_formas(img, lay)

    # "2,63 ms" encolhe do centro para a coluna direita do topo
    if t < 1.0:
        blit(img, B_GP_G, lerp(540, X_DIR, t), lerp(Y_HERO, Y_TOPO, t), "cb",
             1.0, lerp(1.0, CORPO_TOPO / CORPO_B, t))
    else:                                            # estado final rasterizado
        blit(img, B_GP_P, X_DIR, Y_TOPO, "cb", 1.0)  # nativo em 64 px = mais nitido

    # "11,35 s" volta, ja pequeno, na coluna esquerda
    blit(img, B_FEM_P, X_ESQ, Y_TOPO, "cb", ent(i, MOVE0 + 6, MOVE0 + 22))

    # rotulos das colunas + o divisor que explicita a aritmetica do contador
    a_rot = ent(i, MOVE1 - 2, MOVE1 + 14)
    blit(img, B_ROT_A, X_ESQ, Y_ROT, "cb", a_rot)
    blit(img, B_ROT_B, X_DIR, Y_ROT, "cb", a_rot)
    blit(img, B_DIV, 540, Y_TOPO, "cb", a_rot)

    # CONTADOR — desaceleracao cubica de 0 ate 4 317
    a_cont = ent(i, CONT0, CONT0 + 11)
    if a_cont > 0:
        v = int(round(ALVO * out_cubic(seg(i, CONT0, CONT1))))
        blit(img, render(_runs_contador(v)), X_CONT_DIR, Y_CONT, "rb", a_cont)

    blit(img, B_LEGENDA, 540, Y_LEGENDA, "cb", ent(i, CONT1 - 6, CONT1 + 6))
    a_pe = ent(i, CONT1 - 4, CONT1 + 6) * 0.9
    blit(img, B_PE, 540, 996, "cb", a_pe)
    blit(img, B_PE2, 540, 1024, "cb", a_pe * 0.85)
    return img


if __name__ == "__main__":
    print(f"S1 · MEF {TXT_FEM} s (medido) · GP {TXT_GP} ms · {ALVO}x · R2 {TXT_R2}")
    print(f"   rodape 2: {B_PE2.adv:.0f} px (limite 1080)")
    print(f"   larguras: ambar {B_FEM_G.adv:.0f} px · teal {B_GP_G.adv:.0f} px · "
          f"contador {ec.largura(_runs_contador(ALVO)):.0f} px")
    ec.sequencia(os.path.join(SAIDA, "s1_gancho"), N, desenha)
