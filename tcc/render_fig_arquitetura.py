# -*- coding: utf-8 -*-
"""Renderiza a Figura 1 do TCC de Engenharia de Software (Poro3D):
diagrama da arquitetura hexagonal (Ports & Adapters) do contexto Simulation
(painel A) e mapa dos quatro bounded contexts (painel B).

Saida: tcc-assets/se-00-arquitetura-hexagonal.png (300 dpi, Arial, pt-BR).
Reproduzivel: python tcc/render_fig_arquitetura.py
"""
import math
import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Polygon

plt.rcParams["font.family"] = "Arial"

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "tcc-assets", "se-00-arquitetura-hexagonal.png")

INK = "#1a1a1a"
BLUE = "#2b5d8a"
BLUE_L = "#dbe7f1"
GRAY_L = "#f2f2f2"
GREEN_L = "#e2efe2"
GREEN = "#3a7d44"
ORANGE = "#b3661f"
ORANGE_L = "#f7e9d7"

fig = plt.figure(figsize=(5.91, 5.3), dpi=300)

# ----------------------------------------------------------------- Painel A
axA = fig.add_axes([0.0, 0.42, 1.0, 0.58])
axA.set_xlim(0, 100)
axA.set_ylim(0, 56)
axA.axis("off")
axA.text(1.5, 53.5, "A", fontsize=11, fontweight="bold", color=INK)

# hexagono central (dominio + aplicacao)
cx, cy, R = 50, 27, 20


def hexagon(cx, cy, r):
    return [
        (cx + r * math.cos(math.radians(60 * k)), cy + r * 0.92 * math.sin(math.radians(60 * k)))
        for k in range(6)
    ]


axA.add_patch(Polygon(hexagon(cx, cy, R), closed=True, facecolor=BLUE_L,
                      edgecolor=BLUE, linewidth=1.4, zorder=2))
axA.add_patch(Polygon(hexagon(cx, cy, R * 0.62), closed=True, facecolor="white",
                      edgecolor=BLUE, linewidth=1.0, zorder=3))
axA.text(cx, cy + 5.0, "Domínio Simulation", ha="center", va="center",
         fontsize=7.2, fontweight="bold", color=INK, zorder=4)
axA.text(cx, cy, "entidades · objetos de valor\neventos de domínio",
         ha="center", va="center", fontsize=5.8, color=INK, zorder=4, linespacing=1.3)
axA.text(cx, cy - 15.2, "Aplicação: comandos e consultas (CQRS)",
         ha="center", va="center", fontsize=5.6, color=BLUE, zorder=4)

# portas (quadrados na borda do hexagono)
def port(x, y, label, dx=0, dy=0, ha="center", va="center"):
    s = 2.2
    axA.add_patch(FancyBboxPatch((x - s, y - s), 2 * s, 2 * s,
                                 boxstyle="round,pad=0.1,rounding_size=0.4",
                                 facecolor="white", edgecolor=INK, linewidth=1.0, zorder=5))
    axA.text(x + dx, y + dy, label, ha=ha, va=va, fontsize=5.6,
             fontweight="bold", color=INK, zorder=6)


def box(x, y, w, h, title, sub=None, fc=GRAY_L, ec=INK, tfs=6.2, sfs=5.4):
    axA.add_patch(FancyBboxPatch((x, y), w, h,
                                 boxstyle="round,pad=0.25,rounding_size=1.2",
                                 facecolor=fc, edgecolor=ec, linewidth=1.0, zorder=4))
    if sub:
        axA.text(x + w / 2, y + h - h * 0.30, title, ha="center", va="center",
                 fontsize=tfs, fontweight="bold", color=INK, zorder=5)
        axA.text(x + w / 2, y + h * 0.30, sub, ha="center", va="center",
                 fontsize=sfs, color=INK, zorder=5, linespacing=1.25)
    else:
        axA.text(x + w / 2, y + h / 2, title, ha="center", va="center",
                 fontsize=tfs, fontweight="bold", color=INK, zorder=5)


def arrow(x1, y1, x2, y2, color=INK, lw=1.0, style="-|>", ls="-"):
    axA.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle=style,
                                  mutation_scale=7, linewidth=lw, color=color,
                                  linestyle=ls, zorder=6))


# ---- lado condutor (esquerda)
box(2, 33, 17, 10, "Frontend\nNext.js 15 / React 19", "Three.js · WebSocket",
    fc="white", tfs=6.0)
box(2, 17, 17, 9, "API FastAPI", "REST · WebSocket", fc="white")
arrow(19.6, 38, 33, 33.5)
arrow(19.6, 21.5, 32.6, 24)
axA.text(25.5, 36.8, "adaptadores\ncondutores", fontsize=5.2, color="#555555",
         ha="center", va="center", style="italic")

# porta de entrada
port(33.6, 28.5, "")
axA.text(28.0, 31.6, "casos de uso", fontsize=5.2, color="#555555", ha="center")

# ---- lado conduzido (direita)
port(66.4, 33.5, "")
axA.text(66.6, 37.6, "SolverPort (ABC)", fontsize=5.8, fontweight="bold",
         ha="center", color=INK)
port(66.4, 21.5, "")
axA.text(64.8, 15.6, "SimulationRepositoryPort\nMeshRepositoryPort\nResultsStoragePort",
         fontsize=5.0, ha="center", color=INK, linespacing=1.3)

# solver adapters
box(78, 43, 20.5, 9, "FEniCSxSolverAdapter", "MEF Biot 3D · DOLFINx\nTaylor-Hood P2–P1", fc=GREEN_L, ec=GREEN, tfs=5.9, sfs=5.0)
box(78, 29.5, 20.5, 9, "AnalyticalSolverAdapter", "Terzaghi 1D analítico\n(sem FEniCSx)", fc=GREEN_L, ec=GREEN, tfs=5.9, sfs=5.0)
arrow(78, 46.5, 68.4, 35.2, color=GREEN)
arrow(78, 33.5, 68.6, 33.5, color=GREEN)
box(72.5, 3.5, 26, 7.5, "SolverFactory (Strategy)", "seleção em runtime:\nAPP_SOLVER_BACKEND", fc=ORANGE_L, ec=ORANGE, tfs=5.9, sfs=5.2)
arrow(80.0, 11.6, 68.6, 30.0, color=ORANGE, ls=(0, (3, 2)))

# persistencia
box(78, 19, 20.5, 6.5, "PostgreSQL 16 · MinIO", "repositórios e malhas", fc="white", tfs=5.8, sfs=5.0)
arrow(78, 22, 68.6, 21.8)

plt.figtext(0.02, 0.415, " ", fontsize=4)

# ----------------------------------------------------------------- Painel B
axB = fig.add_axes([0.0, 0.0, 1.0, 0.40])
axB.set_xlim(0, 100)
axB.set_ylim(0, 38)
axB.axis("off")
axB.text(1.5, 35.0, "B", fontsize=11, fontweight="bold", color=INK)


def boxB(x, y, w, h, title, sub, fc, ec, tfs=6.4):
    axB.add_patch(FancyBboxPatch((x, y), w, h,
                                 boxstyle="round,pad=0.25,rounding_size=1.2",
                                 facecolor=fc, edgecolor=ec, linewidth=1.1, zorder=4))
    axB.text(x + w / 2, y + h - h * 0.28, title, ha="center", va="center",
             fontsize=tfs, fontweight="bold", color=INK, zorder=5)
    axB.text(x + w / 2, y + h * 0.30, sub, ha="center", va="center",
             fontsize=5.2, color=INK, zorder=5, linespacing=1.25)


def arrowB(x1, y1, x2, y2, label=None, lx=0, ly=0, color=INK, ls="-"):
    axB.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle="-|>",
                                  mutation_scale=7, linewidth=1.0, color=color,
                                  linestyle=ls, zorder=6))
    if label:
        axB.text((x1 + x2) / 2 + lx, (y1 + y2) / 2 + ly, label, fontsize=5.2,
                 color=color, ha="center", va="center", zorder=6)


boxB(6, 21, 22, 11, "Simulation", "núcleo do domínio\nEvent Sourcing + CQRS", BLUE_L, BLUE)
boxB(38, 21, 22, 11, "Visualization", "render 3D · exportação\nVTK/XDMF", GREEN_L, GREEN)
boxB(6, 4.5, 22, 11, "Analytics", "MLModelPort · GP/MLP/RF\nSobol · otimização", GREEN_L, GREEN)
boxB(38, 4.5, 22, 11, "User Management", "Keycloak · OAuth2/OIDC\nRBAC · auditoria", "#f5f5dc", "#8a7a1f")
axB.add_patch(FancyBboxPatch((70, 4.5), 27, 27.5,
                             boxstyle="round,pad=0.25,rounding_size=1.2",
                             facecolor=GRAY_L, edgecolor="#666666", linewidth=1.1, zorder=4))
axB.text(83.5, 28.2, "Núcleo compartilhado", ha="center", va="center",
         fontsize=6.4, fontweight="bold", color=INK, zorder=5)
axB.text(83.5, 16.5, "EventBus (Observer)\nEvent Store (append-only)\ncontratos publicados\n(published language)\nvalue objects comuns",
         fontsize=5.4, ha="center", va="center", color=INK, zorder=5, linespacing=1.6)

arrowB(28.4, 26.5, 37.6, 26.5, "linguagem\npublicada", 0, 3.4)
arrowB(17, 20.6, 17, 16.0, "conformista +\neventos de domínio", 8.6, 0.2)
arrowB(28.4, 10, 37.6, 10, "ACL", 0, 2.0)
arrowB(49, 16.0, 49, 20.6, "OHS: JWT/OIDC", 7.6, -0.2)
arrowB(60.4, 27, 69.6, 24, color="#666666", ls=(0, (3, 2)))
arrowB(60.4, 9, 69.6, 12, color="#666666", ls=(0, (3, 2)))
arrowB(28.4, 7.5, 69.6, 8.5, color="#666666", ls=(0, (3, 2)))

fig.savefig(OUT, dpi=300, facecolor="white")
print("ok:", OUT)
