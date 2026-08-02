# -*- coding: utf-8 -*-
"""Cena S8 — FECHO (8,0 s · 240 quadros · 1080x1080).

    0,10-0,70 s  "Do solver ao artigo." entra suave (Space Grotesk, sobe 26 px)
    1,00-1,40 s  a frase sobe para o topo, abrindo espaco
    1,13-2,03 s  as CAPAS dos dois TCCs deslizam de fora do quadro ate o centro,
                 lado a lado (pagina 1 real dos PDFs, renderizada a 150 dpi)
    1,67-2,33 s  rotulos "Engenharia de Software · 29 p." e "Data Science · 49 p."
    1,87-2,67 s  Ken Burns de 2,6 % no par de capas
    2,67-3,00 s  capas e frase saem (descem + esmaecem); 2 quadros de preto
    3,07-4,40 s  cartela final: nome, filete teal crescendo sob ele, endereco em
                 mono teal e "MBA USP/Esalq · 2026"
    4,40-7,73 s  CARTELA COMPLETA E PARADA -- 3,3 s (a chamada para acao do post)
    7,73-8,00 s  fade to black nos ULTIMOS 8 QUADROS

O REPOUSO DA CARTELA FINAL e o motivo desta temporizacao. Na versao anterior o
bloco de capas ocupava 5,4 s e o endereco so ficava plenamente legivel por
~0,95 s antes do fade: o unico elemento acionavel do post era o que menos tempo
tinha na tela. O beat das capas foi encurtado em 2,4 s e realocado inteiro para
o repouso do fecho.

Numeros REAIS: a contagem de paginas (29 e 49) e lida de
``/work/capas/capas.json``, produzido por ``gerar_capas_tcc.py``, que abre os
PDFs de ``tcc/`` com PyMuPDF. Nao ha valor digitado a mao. As miniaturas sao a
pagina 1 verdadeira de cada TCC — nao ha capa desenhada/ficticia.
"""
from __future__ import annotations

import json
import os

from PIL import Image, ImageDraw, ImageEnhance

import estilo_cartela as ec
from estilo_cartela import (FAINT, FG, GRID2, MUTED, TEAL, Trecho, blit, ent,
                            in_out_cubic, lerp, out_cubic, render, seg)

SAIDA = os.environ.get("PORO3D_QUADROS", "/work/frames")
DIR_CAPAS = os.environ.get("PORO3D_CAPAS", "/work/capas")
N = 240                                     # 8,0 s a 30 fps

# --------------------------------------------------------------------- #
# capas reais (pagina 1 dos PDFs) + contagem real de paginas
# --------------------------------------------------------------------- #
with open(os.path.join(DIR_CAPAS, "capas.json"), encoding="utf-8") as fh:
    CAPAS = json.load(fh)

CAPA_H = 536                                # altura da miniatura no quadro
GAP = 48                                    # respiro entre as duas capas


#: luminancia das miniaturas (a pagina 1 de um TCC e papel branco; a 100 % ela
#: estoura contra o fundo AMOLED e destoa de toda a linguagem do video)
BRILHO_CAPA = 0.70
LADO_CANTO = 22                              # braco das marcas de canto


def _mini(chave: str) -> Image.Image:
    """Pagina 1 real do PDF, escurecida e emoldurada como a janela de UI.

    O tratamento (borda de 1 px ``#27272a`` + marcas de canto ``#52525b``) e o
    MESMO da janela de midia do formato 1:1 -- e o que integra uma folha branca
    de artigo a uma pecha que e preta em todo o resto.
    """
    im = Image.open(CAPAS[chave]["png"]).convert("RGBA")
    w = int(round(im.width * CAPA_H / im.height))
    im = im.resize((w, CAPA_H), Image.LANCZOS)
    im = ImageEnhance.Brightness(im.convert("RGB")).enhance(BRILHO_CAPA)
    im = im.convert("RGBA")

    d = ImageDraw.Draw(im)
    h = CAPA_H
    d.rectangle([0, 0, w - 1, h - 1], outline=GRID2 + (255,), width=1)
    c, L = FAINT + (255,), LADO_CANTO
    for x0, y0, dx, dy in ((0, 0, 1, 1), (w - 1, 0, -1, 1),
                           (0, h - 1, 1, -1), (w - 1, h - 1, -1, -1)):
        d.rectangle(sorted_box(x0, y0, x0 + dx * L, y0 + dy * 1), fill=c)
        d.rectangle(sorted_box(x0, y0, x0 + dx * 1, y0 + dy * L), fill=c)
    return im


def sorted_box(x0, y0, x1, y1):
    return [min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)]


MINI = {k: _mini(k) for k in ("eng", "ds")}
CAPA_W = MINI["eng"].width
X_ESQ = 540 - GAP / 2 - CAPA_W               # borda esquerda da capa da esquerda
X_DIR = 540 + GAP / 2                        # borda esquerda da capa da direita
Y_CAPA = 296

# --------------------------------------------------------------------- #
# marcas de tempo (quadros)
# --------------------------------------------------------------------- #
F_FRASE = 3
F_SOBE0, F_SOBE1 = 30, 42                   # a frase sobe para o topo
F_CAPA, CAPA_PASSO, CAPA_DUR = 34, 5, 22    # entrada das capas
F_ROT, ROT_PASSO = 50, 4                    # rotulos sob as capas
# A saida separa MOVIMENTO de OPACIDADE: as capas continuam descendo ate F_SAI1
# (out_cubic), mas o alfa cai LINEARMENTE e zera em F_SAI_A. Assim a cartela
# final nao cruza com as capas semitransparentes (ficaria turvo: pagina branca
# sob nome branco) e mesmo assim so restam 4 quadros de preto (158-161, 0,13 s)
# entre os dois blocos — uma batida seca deliberada, no mesmo idioma do corte de
# S1. Com out_cubic no alfa o preto acidental passava de 0,3 s e lia como falha.
F_SAI0, F_SAI1 = 80, 100                    # saida das capas e da frase (motion)
F_SAI_A = F_SAI0 + 10                       # alfa zerado em 90 (0,33 s)
F_NOME, F_FILETE, F_URL, F_MBA = 92, 100, 104, 112
F_FADE = 232                                # ultimos 8 quadros

Y_FRASE_C, Y_FRASE_T = 560, 190             # linha de base da frase: centro/topo
Y_ROT = 886
Y_NOME, Y_REGUA, Y_URL, Y_MBA = 470, 506, 576, 636

# --------------------------------------------------------------------- #
# tipografia
# --------------------------------------------------------------------- #
B_FRASE = render(Trecho("Do solver ao artigo.", ec.sg(56, 600), FG, tracking=0.3))


def _rotulo(chave: str):
    """"<curso> · <n> p." — o numero vem do JSON gerado a partir do PDF."""
    m = CAPAS[chave]
    return render([Trecho(m["rotulo"], ec.sg(22, 500), FG, gap=10),
                   Trecho("·", ec.jb(20, 400), FAINT, gap=10),
                   Trecho(f"{m['paginas']} p.", ec.jb(20, 500), TEAL)])


B_ROT = {k: _rotulo(k) for k in ("eng", "ds")}
B_NOME = render(Trecho("Luís Gustavo Picolo", ec.sg(44, 600), FG, tracking=0.4))
B_URL = render(Trecho("poroelasticidade-3d.vercel.app", ec.jb(30, 500), TEAL))
B_MBA = render(Trecho("MBA USP/Esalq · 2026", ec.sg(26, 400), MUTED, tracking=0.6))


def desenha(i: int):
    img = ec.quadro()

    # ---------------- capas + rotulos (ate a saida) ----------------------
    if F_CAPA <= i < F_SAI_A:
        # Ken Burns lento no par, depois que as duas pousam
        z = lerp(1.0, 1.026, in_out_cubic(seg(i, F_CAPA + CAPA_DUR, F_SAI0)))
        saida = out_cubic(seg(i, F_SAI0, F_SAI1))       # movimento
        a_saida = 1.0 - seg(i, F_SAI0, F_SAI_A)         # opacidade (linear)

        for k, (chave, x_alvo, x0) in enumerate(
                (("eng", X_ESQ, -CAPA_W - 60), ("ds", X_DIR, 1080 + 60))):
            t0 = F_CAPA + k * CAPA_PASSO
            p = out_cubic(seg(i, t0, t0 + CAPA_DUR))
            if p <= 0:
                continue
            mini = MINI[chave]
            if z != 1.0:
                mini = mini.resize((int(mini.width * z), int(mini.height * z)),
                                   Image.LANCZOS)
            cx = lerp(x0, x_alvo, p) + CAPA_W / 2
            cy = Y_CAPA + CAPA_H / 2 + 60 * saida
            ec.compor(img, mini, cx - mini.width / 2, cy - mini.height / 2,
                      ent(i, t0, t0 + 10) * a_saida)

            t1 = F_ROT + k * ROT_PASSO
            a_rot = ent(i, t1, t1 + 16) * a_saida
            blit(img, B_ROT[chave], x_alvo + CAPA_W / 2,
                 Y_ROT + 12 * (1 - out_cubic(seg(i, t1, t1 + 16))) + 60 * saida,
                 "cb", a_rot)

    # ---------------- frase de abertura ----------------------------------
    if i < F_SAI_A:
        p_sobe = out_cubic(seg(i, F_SOBE0, F_SOBE1))
        y = lerp(Y_FRASE_C, Y_FRASE_T, p_sobe)
        y += 26 * (1 - out_cubic(seg(i, F_FRASE, F_FRASE + 27)))
        blit(img, B_FRASE, 540, y, "cb",
             ent(i, F_FRASE, F_FRASE + 18) * (1 - seg(i, F_SAI0, F_SAI_A)))

    # ---------------- cartela final --------------------------------------
    p = out_cubic(seg(i, F_NOME, F_NOME + 22))
    blit(img, B_NOME, 540, Y_NOME + 20 * (1 - p), "cb", ent(i, F_NOME, F_NOME + 20))

    lr = 180 * out_cubic(seg(i, F_FILETE, F_FILETE + 24))
    if lr > 1:
        lay, d = ec.camada_formas()
        ec.linha(d, (540 - lr, Y_REGUA), (540 + lr, Y_REGUA), TEAL, 3.0)
        ec.aplicar_formas(img, lay)

    p = out_cubic(seg(i, F_URL, F_URL + 22))
    blit(img, B_URL, 540, Y_URL + 14 * (1 - p), "cb", ent(i, F_URL, F_URL + 20))

    p = out_cubic(seg(i, F_MBA, F_MBA + 20))
    blit(img, B_MBA, 540, Y_MBA + 12 * (1 - p), "cb", ent(i, F_MBA, F_MBA + 18))

    # ---------------- fade to black nos ultimos 8 quadros ----------------
    ec.escurecer(img, seg(i, F_FADE - 1, N - 1))
    return img


if __name__ == "__main__":
    print(f"S8 · capas {CAPA_W}x{CAPA_H} px em x={X_ESQ:.0f} e x={X_DIR:.0f}")
    for k in ("eng", "ds"):
        print(f"   {CAPAS[k]['pdf']}: {CAPAS[k]['paginas']} p. · "
              f"rotulo {B_ROT[k].adv:.0f} px (capa {CAPA_W} px)")
    print(f"   nome {B_NOME.adv:.0f} · url {B_URL.adv:.0f} · mba {B_MBA.adv:.0f} px")
    ec.sequencia(os.path.join(SAIDA, "s8_fecho"), N, desenha)
