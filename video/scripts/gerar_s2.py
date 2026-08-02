# -*- coding: utf-8 -*-
"""Cena S2 — TITULO (5,0 s · 150 quadros · 1080x1080).

    fundo    malha quadrilateral graduada em #18181b se FORMANDO — cada linha
             cresce da sua origem com desaceleracao cubica, escalonada; os nos
             das intersecoes acendem depois em #27272a. Evoca a discretizacao
             por elementos finitos sem imitar nenhum resultado (e ornamento,
             nao dado).
    0,07 s   "Poro3D" entra POR BAIXO (Space Grotesk 700, 200 px, teal)
    0,73 s   filete teal cresce do centro sob o logotipo
    1,07 s   subtitulo "Simulador web de poroelasticidade 3D · equacoes de Biot"
    1,93 s   rodape mono "2 TCCs · MBA USP/Esalq · Engenharia de Software +
             Data Science"

O logotipo comeca no QUADRO 2 (e nao no 14): S2 entra por corte seco logo apos
o climax de S1, e os 0,37 s de quadro quase vazio que havia antes liam como
travamento em autoplay.
    ate 5,0  Ken Burns de 3,4 % SO na malha (o texto fica cravado)

Nao ha numero de resultado nesta cartela — apenas identidade. "2 TCCs" e a
contagem real dos dois PDFs em ``tcc/``.
"""
from __future__ import annotations

import os

import estilo_cartela as ec
from estilo_cartela import (FG, GRID, GRID2, MUTED, TEAL, Trecho, blit, ent,
                            in_out_cubic, lerp, out_cubic, render, seg)

SAIDA = os.environ.get("PORO3D_QUADROS", "/work/frames")
N = 150                                     # 5,0 s a 30 fps

# --------------------------------------------------------------------- #
# malha de fundo — graduada (mais fina em baixo, como refino junto a face
# drenada de uma coluna de consolidacao)
# --------------------------------------------------------------------- #
NV, NH = 12, 12                             # divisoes vertical / horizontal
MARGEM = -40                                # a malha sangra para fora do quadro

XS = [lerp(MARGEM, 1080 - MARGEM, k / NV) for k in range(NV + 1)]
YS = [lerp(MARGEM, 1080 - MARGEM, 1.0 - (1.0 - k / NH) ** 1.28)
      for k in range(NH + 1)]

DUR_LINHA = 20                              # quadros por linha
PASSO = 1.7                                 # escalonamento entre linhas


def _zoom(i: int) -> float:
    """Ken Burns lento (<= 6 % conforme roteiro), so na camada de malha."""
    return lerp(1.0, 1.034, in_out_cubic(seg(i, 0, N - 1)))


def _z(p, z: float):
    """Escala um ponto em torno do centro do quadro."""
    return (540 + (p[0] - 540) * z, 540 + (p[1] - 540) * z)


# --------------------------------------------------------------------- #
# tipografia
# --------------------------------------------------------------------- #
# Corpo do logotipo: o roteiro rascunhou 120 px, mas a 120 px o logotipo mede
# 414 px de largura contra 910 px do subtitulo — a hierarquia INVERTE num quadro
# de 1080 sangrado (aqueles 120 px pressupoem a janela de 1080x608 da moldura de
# montagem). A 200 px o logotipo mede 690 px e volta a dominar, no mesmo patamar
# dos numeros-heroi de S1 (210-225 px). Deviacao deliberada e registrada.
B_LOGO = render(Trecho("Poro3D", ec.sg(200, 700), TEAL, tracking=-2.5))
B_SUB = render(Trecho("Simulador web de poroelasticidade 3D · equações de Biot",
                      ec.sg(30, 400), FG, tracking=0.3))
B_PE = render(Trecho("2 TCCs · MBA USP/Esalq · Engenharia de Software + Data Science",
                     ec.jb(20, 400), MUTED))

Y_LOGO, Y_REGUA, Y_SUB, Y_PE = 500, 556, 632, 706


def desenha(i: int):
    img = ec.quadro()
    lay, d = ec.camada_formas()
    z = _zoom(i)

    # linhas verticais (crescem de cima para baixo)
    for k, x in enumerate(XS):
        p = out_cubic(seg(i, k * PASSO, k * PASSO + DUR_LINHA))
        if p > 0:
            ec.linha_parcial(d, _z((x, MARGEM), z), _z((x, 1080 - MARGEM), z),
                             p, GRID, 2.0)

    # linhas horizontais (crescem da esquerda para a direita)
    for k, y in enumerate(YS):
        t0 = (NV + 1) * PASSO * 0.45 + k * PASSO
        p = out_cubic(seg(i, t0, t0 + DUR_LINHA))
        if p > 0:
            ec.linha_parcial(d, _z((MARGEM, y), z), _z((1080 - MARGEM, y), z),
                             p, GRID, 2.0)

    # nos das intersecoes — acendem depois que as duas linhas passaram
    for kx, x in enumerate(XS):
        for ky, y in enumerate(YS):
            t0 = max(kx * PASSO + DUR_LINHA,
                     (NV + 1) * PASSO * 0.45 + ky * PASSO + DUR_LINHA)
            a = out_cubic(seg(i, t0, t0 + 9))
            if a > 0.01:
                cx, cy = _z((x, y), z)
                r = 3.2 * z
                ec.retangulo(d, (cx - r, cy - r, cx + r, cy + r), cor=GRID2,
                             raio=r, alpha=a)

    ec.aplicar_formas(img, lay)

    # logotipo — entrada por baixo, ja no comeco do clipe
    p = out_cubic(seg(i, 2, 28))
    blit(img, B_LOGO, 540, Y_LOGO + 70 * (1 - p), "cb", ent(i, 2, 18))

    # filete teal crescendo do centro
    lr = 250 * out_cubic(seg(i, 22, 44))
    if lr > 1:
        lay2, d2 = ec.camada_formas()
        ec.linha(d2, (540 - lr, Y_REGUA), (540 + lr, Y_REGUA), TEAL, 3.0)
        ec.aplicar_formas(img, lay2)

    p = out_cubic(seg(i, 32, 54))
    blit(img, B_SUB, 540, Y_SUB + 18 * (1 - p), "cb", ent(i, 32, 50))

    p = out_cubic(seg(i, 58, 80))
    blit(img, B_PE, 540, Y_PE + 14 * (1 - p), "cb", ent(i, 58, 76))
    return img


if __name__ == "__main__":
    print(f"S2 · logotipo {B_LOGO.adv:.0f} px · subtitulo {B_SUB.adv:.0f} px · "
          f"rodape {B_PE.adv:.0f} px")
    ec.sequencia(os.path.join(SAIDA, "s2_titulo"), N, desenha)
