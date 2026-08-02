# -*- coding: utf-8 -*-
"""Cena S7a — ARQUITETURA HEXAGONAL (3,0 s · 90 quadros · 1080x1080).

    0,00-0,95 s  os SEIS lados do hexagono se desenham em sequencia (cada lado
                 cresce do vertice anterior com desaceleracao cubica)
    0,80-1,27 s  o nucleo "Dominio" ACENDE (halo teal concentrico)
    1,00-1,77 s  os 4 contextos delimitados surgem ao redor, escalonados
    1,20-1,93 s  a PORTA (quadrado na aresta direita) e a bifurcacao se desenham
    1,47-2,10 s  os dois adaptadores de solver deslizam da direita
    1,87-3,00 s  os adaptadores PULSAM ALTERNADAMENTE (2 ciclos completos) —
                 uma porta, duas implementacoes, troca em tempo de execucao

Layout inspirado em ``tcc-assets/renders/arquitetura_hexagonal_ports_adapters.png``
(referencia estatica), redesenhado para 1:1 em fundo AMOLED e ANIMADO.

Tudo o que a cartela afirma esta no codigo do repositorio:
  - 4 contextos delimitados: ``backend/src/{simulation,visualization,analytics,
    user_management}`` — ZERO importacoes cruzadas nas 12 direcoes verificadas
    (``resultados/arquitetura/evidencia-fronteiras.txt``);
  - nucleo compartilhado ``backend/src/shared`` (eventos, VOs, DTOs);
  - uma porta ``SolverPort`` (``backend/src/simulation/domain/ports.py``) com
    DUAS implementacoes — ``FEniCSxSolverAdapter`` e ``AnalyticalSolverAdapter``
    — escolhidas em tempo de execucao por ``adapters/solver_factory.py``
    (padrao Factory + Strategy). Dai o pulso alternado.
"""
from __future__ import annotations

import math
import os

import estilo_cartela as ec
from estilo_cartela import (FAINT, FG, GRID, GRID2, MUTED, TEAL, Trecho, blit,
                            ent, lerp, mistura, out_back, out_cubic, render, seg)

SAIDA = os.environ.get("PORO3D_QUADROS", "/work/frames")
N = 90                                      # 3,0 s a 30 fps

# --------------------------------------------------------------------- #
# geometria (px do canvas 1080)
# --------------------------------------------------------------------- #
# O conjunto hexagono + porta + bifurcacao + adaptadores e dimensionado para
# ficar CENTRADO no quadro com margens iguais de 94 px:
#   2*HW (600) + saliencia da porta (11) + tronco (34) + ramo (36) + chip (210)
#   = 891 px  ->  (1080 - 891) / 2 = 94
CX, CY = 394, 550                           # centro do hexagono
HW, R, HL = 300, 270, 115                   # meia-largura, meia-altura, ombro

V = [(CX, CY - R),          # V0 apice superior
     (CX + HW, CY - HL),    # V1
     (CX + HW, CY + HL),    # V2
     (CX, CY + R),          # V3 apice inferior
     (CX - HW, CY + HL),    # V4
     (CX - HW, CY - HL)]    # V5

NUCLEO = (CX - 98, CY - 31, CX + 98, CY + 31)

#: (rotulo, papel DDD, centro) — os 4 contextos delimitados reais
#: as caixas guardam >= 16 px das arestas inclinadas do hexagono
CONTEXTOS = [
    ("Simulation", "domínio central", (CX - 116, CY - 118)),
    ("Visualization", "suporte", (CX + 116, CY - 118)),
    ("Analytics", "suporte", (CX - 116, CY + 118)),
    ("User Management", "genérico", (CX + 116, CY + 118)),
]
CTX_W, CTX_H = 196, 66

PORTA = (CX + HW - 11, CY - 11, CX + HW + 11, CY + 11)   # quadrado na aresta
X_TRONCO = PORTA[2] + 34                    # coluna vertical da bifurcacao
X_CHIP = X_TRONCO + 36                      # borda esquerda dos adaptadores
CHIP_W, CHIP_H = 210, 76

#: (rotulo, porta implementada, y do centro) — as duas implementacoes reais
ADAPTADORES = [
    ("FEniCSx (MEF)", "« SolverPort »", CY - 70),
    ("Analítico (1D)", "« SolverPort »", CY + 70),
]
Y_KERNEL = CY + 58          # linha do nucleo compartilhado, sob o dominio
Y_ROTULO_SAIDA = CY - 138   # rotulo da coluna de adaptadores
Y_LEGENDA = 920             # "troca de solver em tempo de execucao"

# --------------------------------------------------------------------- #
# marcas de tempo (quadros)
# --------------------------------------------------------------------- #
LADO_PASSO, LADO_DUR = 3.5, 11
F_NUCLEO, F_BRILHO = 24, 30
F_CTX, CTX_PASSO, CTX_DUR = 30, 3, 14
F_KERNEL = 46
F_PORTA, F_TRONCO, F_VERT, F_RAMO = 36, 40, 44, 50
F_ADAPT, ADAPT_PASSO, ADAPT_DUR = 44, 3, 16
F_ROTULO, F_LEGENDA = 52, 58
F_PULSO, PULSO_PERIODO = 56, 16.0

# --------------------------------------------------------------------- #
# tipografia
# --------------------------------------------------------------------- #
B_TITULO = render(Trecho("Arquitetura Hexagonal", ec.sg(30, 700), FG))
B_SUBTITULO = render(Trecho("4 contextos delimitados · portas e adaptadores",
                            ec.jb(22, 400), MUTED))
B_NUCLEO = render(Trecho("Domínio", ec.sg(26, 600), TEAL))
B_KERNEL = render(Trecho("shared kernel · eventos, VOs, DTOs", ec.jb(15, 400),
                         FAINT))
B_ROTULO_SAIDA = render(Trecho("adaptadores de saída", ec.jb(18, 500), FAINT))
B_LEGENDA = render(Trecho("troca de solver em tempo de execução",
                          ec.jb(24, 400), MUTED))
B_PE = render(Trecho("backend/src/simulation/adapters/ · solver_factory.py "
                     "escolhe a implementação", ec.jb(15, 400), FAINT))

# nomes dos contextos em dois estados (apagado / aceso) e as legendas de papel
_CTX_ON = {n: render(Trecho(n, ec.sg(19, 600), FG)) for n, _, _ in CONTEXTOS}
_CTX_SUB = {n: render(Trecho(p, ec.jb(13, 400), FAINT)) for n, p, _ in CONTEXTOS}

# nomes dos adaptadores nos dois estados do pulso
_AD_ON = {n: render(Trecho(n, ec.sg(21, 600), FG)) for n, _, _ in ADAPTADORES}
_AD_OFF = {n: render(Trecho(n, ec.sg(21, 600), FAINT)) for n, _, _ in ADAPTADORES}
_AD_SUB = {n: render(Trecho(p, ec.jb(15, 400), FAINT)) for n, p, _ in ADAPTADORES}


def _fase(i: int) -> float:
    """0 = FEniCSx ativo · 1 = Analitico ativo (cosseno = sem trancos)."""
    if i < F_PULSO:
        return 0.0
    return 0.5 - 0.5 * math.cos(2 * math.pi * (i - F_PULSO) / PULSO_PERIODO)


def desenha(i: int):
    img = ec.quadro()
    lay, d = ec.camada_formas()
    fase = _fase(i)

    # ---------------- cabecalho -----------------------------------------
    lr = 952 * out_cubic(seg(i, 8, 26))
    ec.linha(d, (64, 134), (64 + lr, 134), GRID, 2.0)

    # ---------------- hexagono: um lado por vez -------------------------
    for k in range(6):
        p = out_cubic(seg(i, k * LADO_PASSO, k * LADO_PASSO + LADO_DUR))
        if p > 0:
            ec.linha_parcial(d, V[k], V[(k + 1) % 6], p, FG, 3.0)

    # ---------------- nucleo do dominio ---------------------------------
    a_nuc = ent(i, F_NUCLEO, F_NUCLEO + 14)
    if a_nuc > 0:
        s = out_back(seg(i, F_NUCLEO, F_NUCLEO + 14))
        cx, cy = (NUCLEO[0] + NUCLEO[2]) / 2, (NUCLEO[1] + NUCLEO[3]) / 2
        hw, hh = (NUCLEO[2] - NUCLEO[0]) / 2 * s, (NUCLEO[3] - NUCLEO[1]) / 2 * s
        caixa = (cx - hw, cy - hh, cx + hw, cy + hh)
        # o halo respira de leve depois de acender
        respiro = 0.80 + 0.20 * (0.5 - 0.5 * math.cos(2 * math.pi * i / 34.0))
        ec.brilho(d, caixa, TEAL, raio=10, alcance=20,
                  alpha=ent(i, F_BRILHO, F_BRILHO + 16) * respiro)
        ec.retangulo(d, caixa, cor=ec.BG, borda=TEAL, lw=2.5, raio=10, alpha=a_nuc)

    # ---------------- 4 contextos delimitados ---------------------------
    for k, (nome, _, (cx, cy)) in enumerate(CONTEXTOS):
        t0 = F_CTX + k * CTX_PASSO
        a = ent(i, t0, t0 + CTX_DUR)
        if a <= 0.001:
            continue
        s = out_back(seg(i, t0, t0 + CTX_DUR)) * 0.12 + 0.88
        hw, hh = CTX_W / 2 * s, CTX_H / 2 * s
        borda = TEAL if nome == "Simulation" else GRID2
        alpha_b = a * (0.55 if nome == "Simulation" else 1.0)
        ec.retangulo(d, (cx - hw, cy - hh, cx + hw, cy + hh), cor=ec.BG,
                     borda=borda, lw=2.0, raio=8, alpha=alpha_b)

    # ---------------- porta unica + bifurcacao --------------------------
    a_porta = ent(i, F_PORTA, F_PORTA + 10)
    if a_porta > 0:
        ec.retangulo(d, PORTA, cor=ec.BG, borda=FG, lw=2.5, alpha=a_porta)
    ec.linha_parcial(d, (PORTA[2], CY), (X_TRONCO, CY),
                     out_cubic(seg(i, F_TRONCO, F_TRONCO + 10)), FG, 2.0)
    p_vert = out_cubic(seg(i, F_VERT, F_VERT + 12))
    for lado in (-1, 1):
        ec.linha_parcial(d, (X_TRONCO, CY), (X_TRONCO, CY + lado * 70), p_vert,
                         FG, 2.0)
    # os ramos assumem a cor do adaptador ativo
    p_ramo = out_cubic(seg(i, F_RAMO, F_RAMO + 8))
    for k, (_, _, cy) in enumerate(ADAPTADORES):
        ativo = (1.0 - fase) if k == 0 else fase
        ec.linha_parcial(d, (X_TRONCO, cy), (X_CHIP, cy), p_ramo,
                         mistura(GRID2, TEAL, ativo), 2.0)

    # ---------------- adaptadores (pulso alternado) ---------------------
    for k, (nome, _, cy) in enumerate(ADAPTADORES):
        t0 = F_ADAPT + k * ADAPT_PASSO
        a = ent(i, t0, t0 + ADAPT_DUR)
        if a <= 0.001:
            continue
        dx = 44 * (1 - out_cubic(seg(i, t0, t0 + ADAPT_DUR)))
        ativo = (1.0 - fase) if k == 0 else fase
        ec.retangulo(d, (X_CHIP + dx, cy - CHIP_H / 2,
                         X_CHIP + CHIP_W + dx, cy + CHIP_H / 2),
                     cor=ec.BG, borda=mistura(GRID2, TEAL, ativo),
                     lw=lerp(1.8, 2.6, ativo), raio=8, alpha=a)

    ec.aplicar_formas(img, lay)

    # ---------------- textos --------------------------------------------
    blit(img, B_TITULO, 64, 70, "lb", ent(i, 0, 10))
    blit(img, B_SUBTITULO, 64, 110, "lb", ent(i, 4, 16))

    blit(img, B_NUCLEO, CX, CY + 9, "cb", ent(i, F_NUCLEO + 4, F_NUCLEO + 16))
    blit(img, B_KERNEL, CX, Y_KERNEL, "cb", ent(i, F_KERNEL, F_KERNEL + 12))

    for k, (nome, _, (cx, cy)) in enumerate(CONTEXTOS):
        t0 = F_CTX + k * CTX_PASSO
        a = ent(i, t0 + 3, t0 + CTX_DUR + 3)
        if a <= 0.001:
            continue
        blit(img, _CTX_ON[nome], cx, cy + 1, "cb", a)
        blit(img, _CTX_SUB[nome], cx, cy + 23, "cb", a)

    for k, (nome, _, cy) in enumerate(ADAPTADORES):
        t0 = F_ADAPT + k * ADAPT_PASSO
        a = ent(i, t0 + 3, t0 + ADAPT_DUR + 3)
        if a <= 0.001:
            continue
        dx = 44 * (1 - out_cubic(seg(i, t0, t0 + ADAPT_DUR)))
        cx = X_CHIP + CHIP_W / 2 + dx
        ativo = (1.0 - fase) if k == 0 else fase
        blit(img, _AD_OFF[nome], cx, cy - 2, "cb", a * (1 - ativo))
        blit(img, _AD_ON[nome], cx, cy - 2, "cb", a * ativo)
        blit(img, _AD_SUB[nome], cx, cy + 24, "cb", a)

    blit(img, B_ROTULO_SAIDA, X_CHIP, Y_ROTULO_SAIDA, "lb",
         ent(i, F_ROTULO, F_ROTULO + 12))
    blit(img, B_LEGENDA, 540, Y_LEGENDA, "cb", ent(i, F_LEGENDA, F_LEGENDA + 14))
    blit(img, B_PE, 540, 1040, "cb", ent(i, F_LEGENDA + 6, F_LEGENDA + 18) * 0.9)
    return img


if __name__ == "__main__":
    print(f"S7a · titulo {B_TITULO.adv:.0f} · legenda {B_LEGENDA.adv:.0f} · "
          f"pe {B_PE.adv:.0f} px")
    for n, _, _ in CONTEXTOS:
        print(f"   contexto '{n}': {_CTX_ON[n].adv:.0f} px (caixa {CTX_W} px)")
    for n, _, _ in ADAPTADORES:
        print(f"   adaptador '{n}': {_AD_ON[n].adv:.0f} px (caixa {CHIP_W} px)")
    ec.sequencia(os.path.join(SAIDA, "s7a_hexagonal"), N, desenha)
