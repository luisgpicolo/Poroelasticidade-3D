# -*- coding: utf-8 -*-
"""Renderiza os diagramas de arquitetura dos TCCs em tcc-assets/renders/:

1. arquitetura_hexagonal_ports_adapters.png — hexagono (Ports & Adapters)
   com os quatro bounded contexts e o Shared Kernel (docs/architecture/
   context-map.md + backend/src).
2. arquitetura_c4_conteineres.png — diagrama C4 nivel conteiner
   (docs/architecture/c4-diagrams.md, Level 2), re-desenhado em matplotlib
   para legibilidade de impressao (fontes >= ~6 pt no papel a 15,9 cm).
3. arquitetura_fluxo_eventos_simulation_completed.png — fluxo
   SimulationCompleted -> SimulationCompletedContract -> TrainingCandidate
   (backend/src/shared/event_handlers.py, contracts.py,
   analytics/application/services.py, analytics/adapters/
   training_candidates.py).
4. arquitetura_sequencia_simulacao.png — diagrama de sequencia da execucao
   de uma simulacao (routers/simulations.py, celery_solver_task.py).

Estilo: tcc/plot_style_ptbr.py (DejaVu Sans <= 11, pt-BR, 300 dpi).
Uso (container poro3d-train, cwd=/repo):
    python tcc/render_arquitetura_renders.py
"""
from __future__ import annotations

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Polygon, Rectangle

from plot_style_ptbr import save, setup

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "tcc-assets", "renders")
os.makedirs(OUT, exist_ok=True)

setup()
# Manual USP/Esalq (Tab. 8): textos das figuras em Arial. Este script so
# gera figuras do TCC de Engenharia de Software.
plt.rcParams["font.family"] = "Arial"

INK = "#000000"
GRAY = "#555555"
BLUE = "#1b4f72"
BLUE_L = "#dbe7f1"
GREEN = "#1e8449"
GREEN_L = "#e2efe2"
RED = "#b03a2e"
RED_L = "#f5dedc"
ORANGE = "#b9770e"
ORANGE_L = "#fdf3d7"
PURPLE = "#7d3c98"
PURPLE_L = "#ece3f0"
GRAY_L = "#f2f2f2"


def box(ax, x0, y0, w, h, fc, ec, lines, sizes=None, weights=None,
        lw=1.2, pad=0.25, radius=0.9, zorder=3, colors=None):
    """Caixa arredondada com linhas de texto centralizadas."""
    ax.add_patch(
        FancyBboxPatch((x0, y0), w, h,
                       boxstyle=f"round,pad={pad},rounding_size={radius}",
                       facecolor=fc, edgecolor=ec, linewidth=lw,
                       zorder=zorder)
    )
    n = len(lines)
    sizes = sizes or [9] * n
    weights = weights or ["normal"] * n
    colors = colors or [INK] * n
    total = sum(sizes)
    band = 0.86 * h
    y = y0 + h - 0.07 * h
    for txt, s, wgt, c in zip(lines, sizes, weights, colors):
        frac = s / total
        y_line = y - frac * band / 2
        ax.text(x0 + w / 2, y_line, txt, ha="center", va="center",
                fontsize=s, fontweight=wgt, color=c, zorder=zorder + 1)
        y -= frac * band
    return (x0, y0, w, h)


def arrow(ax, p0, p1, color=INK, lw=1.3, style="-|>", ls="solid",
          zorder=4, shrinkA=0, shrinkB=0, mutation=11):
    ax.add_patch(
        FancyArrowPatch(p0, p1, arrowstyle=style, linestyle=ls,
                        color=color, linewidth=lw, zorder=zorder,
                        shrinkA=shrinkA, shrinkB=shrinkB,
                        mutation_scale=mutation)
    )


# =========================================================================
# 1. Hexagonal (Ports & Adapters) com os 4 bounded contexts
# =========================================================================

def fig_hexagonal():
    fig, ax = plt.subplots(figsize=(10.6, 7.0))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 84)
    ax.axis("off")

    cx, cy, R = 50.0, 41.0, 31.0

    # hexagono com arestas verticais a esquerda/direita
    verts = [
        (cx + R * math.cos(math.radians(a)), cy + R * math.sin(math.radians(a)))
        for a in (30, 90, 150, 210, 270, 330)
    ]
    ax.add_patch(Polygon(verts, closed=True, facecolor="#f7f9fb",
                         edgecolor=INK, linewidth=1.8, zorder=1))
    x_left = cx - R * math.cos(math.radians(30))    # ~23,2
    x_right = cx + R * math.cos(math.radians(30))   # ~76,8

    ax.text(cx, 63.8, "Domínio e aplicação", ha="center", va="center",
            fontsize=9.5, style="italic", color=GRAY)
    ax.text(cx, 60.6, "quatro contextos delimitados (DDD)", ha="center",
            va="center", fontsize=9, style="italic", color=GRAY)

    # contextos (2 x 2) + shared kernel
    box(ax, 27, 45.5, 21, 9, BLUE_L, BLUE,
        ["Simulation", "domínio central"], sizes=[10, 8.5],
        weights=["bold", "normal"])
    box(ax, 52, 45.5, 21, 9, GREEN_L, GREEN,
        ["Visualization", "suporte"], sizes=[10, 8.5],
        weights=["bold", "normal"])
    box(ax, 27, 29.5, 21, 9, GREEN_L, GREEN,
        ["Analytics", "suporte"], sizes=[10, 8.5],
        weights=["bold", "normal"])
    box(ax, 52, 29.5, 21, 9, ORANGE_L, ORANGE,
        ["User Management", "subdomínio genérico"], sizes=[10, 8.5],
        weights=["bold", "normal"])
    box(ax, 38, 39.7, 24, 4.6, "white", GRAY,
        ["Shared Kernel: eventos, VOs, DTOs"], sizes=[7.5], radius=0.5)

    # ---------------- adaptadores de entrada (esquerda)
    ax.text(10.5, 79, "Adaptadores de entrada", ha="center", fontsize=10,
            fontweight="bold", color=INK)
    ax.text(10.5, 76.2, "(dirigentes: invocam casos de uso)", ha="center",
            fontsize=8.5, style="italic", color=GRAY)
    left = [
        (["API REST (FastAPI)", "roteadores /api/v1"], 48),
        (["WebSocket", "progresso em tempo real"], 34),
    ]
    for (lines, yc) in left:
        box(ax, 0.5, yc - 3.5, 20, 7, "white", INK, lines,
            sizes=[9.5, 8], weights=["bold", "normal"])
        arrow(ax, (20.9, yc), (x_left - 1.1, yc))
        # porta (quadrado na fronteira)
        ax.add_patch(Rectangle((x_left - 1.1, yc - 1.1), 2.2, 2.2,
                               facecolor="white", edgecolor=INK,
                               linewidth=1.4, zorder=5))

    # ---------------- adaptadores de saida (direita)
    ax.text(90, 79, "Adaptadores de saída", ha="center", fontsize=10,
            fontweight="bold", color=INK)
    ax.text(90, 76.2, "(dirigidos: implementam as portas)", ha="center",
            fontsize=8.5, style="italic", color=GRAY)
    # portas reais do codigo (backend/src): simulation/domain/ports.py define
    # SolverPort, SimulationRepositoryPort, MeshRepositoryPort e
    # ResultsStoragePort; analytics/domain/ports.py define MLModelPort
    # (SklearnSurrogateAdapter, a unica subclasse declarada; o DeepXDESurrogate
    # de FNO/PINN nao herda a porta). Event Store e EventBus sao
    # classes do shared kernel, sem porta declarada — sem guillemets.
    right = [
        (["Solver FEniCSx (MEF)", "« SolverPort »"], 55.5, 5.8, True),
        (["scikit-learn (GP, MLP, RF)", "« MLModelPort »"], 48.9, 5.8, True),
        (["PostgreSQL", "« SimulationRepositoryPort »",
          "Event Store (append-only)"], 41.4, 7.2, True),
        (["MinIO (S3)", "« MeshRepositoryPort »", "« ResultsStoragePort »"],
         33.4, 7.2, True),
        (["Redis / Celery", "EventBus e fila de tarefas"], 26.4, 5.8, False),
    ]
    for (lines, yc, hh, has_port) in right:
        n = len(lines)
        box(ax, 80.5, yc - hh / 2, 19, hh, "white", INK, lines,
            sizes=[8.8] + [7.2] * (n - 1),
            weights=["bold"] + ["normal"] * (n - 1),
            colors=[INK] + [GRAY] * (n - 1))
        arrow(ax, (x_right + 1.1 if has_port else x_right, yc), (80.1, yc))
        if has_port:
            ax.add_patch(Rectangle((x_right - 1.1, yc - 1.1), 2.2, 2.2,
                                   facecolor="white", edgecolor=INK,
                                   linewidth=1.4, zorder=5))

    ax.text(50, 2.5,
            "Portas (quadrados) são protocolos declarados no domínio; os adaptadores de saída as implementam, "
            "o que inverte a dependência.",
            ha="center", va="center", fontsize=8.5, style="italic",
            color=GRAY)
    save(fig, os.path.join(OUT, "arquitetura_hexagonal_ports_adapters.png"))


# =========================================================================
# 2. Diagrama C4 nivel conteiner (docs/architecture/c4-diagrams.md, Level 2)
# =========================================================================

def fig_c4():
    """C4 nivel conteiner re-desenhado em matplotlib.

    Substitui o render mermaid-cli (ilegivel no tamanho impresso): a 15,9 cm
    de largura util, os titulos das caixas resultam em ~7 pt no papel.
    O diagrama descreve a infraestrutura IMPLEMENTADA (docker-compose.yml),
    nao o desenho planejado de docs/architecture/c4-diagrams.md (Level 2:
    Container Diagram). O documento de arquitetura ainda lista conteineres que
    nunca existiram no repositorio e que por isso NAO aparecem aqui:

      - ferramenta CLI (nenhuma ocorrencia de Typer em backend/src);
      - 'Celery Beat' (nenhum servico beat no compose nem agendador no codigo);
      - 'Surrogate Worker' em Celery + PyTorch (ha um unico servico `worker`,
        Celery + FEniCSx; o treino dos substitutos roda no Dagster);
      - dois Redis separados (cache e broker) — o compose declara um unico
        servico `redis`, que acumula fila Celery, cache e pub/sub.

    Manter esses elementos fazia a Figura 2 contradizer a Tabela 3 do proprio
    TCC, que relaciona os 21 servicos reais do compose.
    """
    fig, ax = plt.subplots(figsize=(9.4, 6.2))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 66)
    ax.axis("off")

    ORANGE_L2 = "#fbe8d3"

    def band(x0, w, y0, h, titulo, ec, fc, tpos="tc"):
        ax.add_patch(FancyBboxPatch((x0, y0), w, h,
                                    boxstyle="round,pad=0.3,rounding_size=1.0",
                                    facecolor=fc, edgecolor=ec, linewidth=1.1,
                                    alpha=0.4, zorder=1))
        kw = dict(fontsize=8.4, fontweight="bold", color=ec, zorder=6,
                  va="center",
                  bbox=dict(boxstyle="round,pad=0.18", facecolor="white",
                            edgecolor="none", alpha=0.85))
        if tpos == "tc":
            ax.text(x0 + w / 2, y0 + h - 1.7, titulo, ha="center", **kw)
        elif tpos == "tl":
            ax.text(x0 + 1.6, y0 + h - 1.7, titulo, ha="left", **kw)
        else:  # 'bl'
            ax.text(x0 + 1.6, y0 + 1.6, titulo, ha="left", **kw)

    def node(x0, x1, y0, y1, ec, lines, tsize=9.2, ssize=7.4):
        n = len(lines)
        return box(ax, x0, y0, x1 - x0, y1 - y0, "white", ec, lines,
                   sizes=[tsize] + [ssize] * (n - 1),
                   weights=["bold"] + ["normal"] * (n - 1),
                   colors=[INK] + [GRAY] * (n - 1), radius=0.6, pad=0.18)

    def elabel(x, y, txt, size=7.4, rot=0):
        ax.text(x, y, txt, ha="center", va="center", fontsize=size,
                style="italic", color=INK, zorder=6, rotation=rot,
                bbox=dict(boxstyle="round,pad=0.18", facecolor="white",
                          edgecolor="none"))

    def edge(pts, label=None, lx=None, ly=None, lsize=7.4, lrot=0):
        for i in range(len(pts) - 1):
            last = i == len(pts) - 2
            if last:
                arrow(ax, pts[i], pts[i + 1], lw=1.1, mutation=10)
            else:
                ax.plot([pts[i][0], pts[i + 1][0]],
                        [pts[i][1], pts[i + 1][1]],
                        color=INK, lw=1.1, zorder=4, solid_capstyle="round")
        if label:
            elabel(lx, ly, label, size=lsize, rot=lrot)

    # ---------------- faixas (agrupamentos C4)
    band(0.5, 32, 54, 11.8, "Apresentação", BLUE, BLUE_L)
    band(35.5, 20.5, 54, 11.8, "Identidade", RED, RED_L)
    band(58.5, 41, 54, 11.8, "Pipeline de ML", ORANGE, ORANGE_L2)
    band(0.5, 99, 36, 15.8, "Serviços de aplicação", GREEN, GREEN_L,
         tpos="tl")
    band(0.5, 99, 17, 16.8, "Armazenamentos de dados", ORANGE, ORANGE_L,
         tpos="bl")
    band(0.5, 99, 0.8, 14.2, "Observabilidade", PURPLE, PURPLE_L, tpos="bl")

    # ---------------- nos (conteineres)
    node(1.5, 15, 56, 62.4, GRAY, ["Navegador web", "usuário"], tsize=8.4)
    node(16.5, 31.5, 56, 62.4, BLUE,
         ["SPA React", "TypeScript + Three.js", "porta 3000 · viewer 3D"],
         ssize=7.0)
    node(37.5, 54, 56, 62.4, RED,
         ["Keycloak", "OAuth2/OIDC · papéis", "porta 8080"])
    node(60.5, 76.5, 56, 62.4, ORANGE,
         ["MLflow", "experimentos e modelos", "porta 5000"], ssize=7.0)
    node(79.5, 98, 56, 62.4, ORANGE,
         ["Dagster", "orquestração de pipelines", "porta 3002"], ssize=7.0)

    node(8, 34, 38, 47.2, GREEN,
         ["Back-end FastAPI", "REST + WebSocket", "porta 8000 · Python 3.11+"])
    node(52, 78, 38, 47.2, GREEN,
         ["Worker de simulação", "Celery + FEniCSx", "execução do solver MEF"])

    node(4, 27, 20, 29.2, ORANGE,
         ["Redis 7", "fila Celery · cache · pub/sub", "porta 6379"],
         ssize=6.8)
    node(36, 59, 20, 29.2, ORANGE,
         ["PostgreSQL 16", "metadados · event store", "porta 5432"])
    node(68, 91, 20, 29.2, ORANGE,
         ["MinIO (S3)", "malhas · resultados · modelos", "porta 9000"],
         ssize=7.0)

    node(3, 19, 3.6, 10.8, PURPLE, ["OTel Collector", "telemetria"])
    node(23, 38, 3.6, 10.8, PURPLE, ["Prometheus", "métricas"])
    node(41, 51, 3.6, 10.8, PURPLE, ["Loki", "logs"])
    node(54, 64, 3.6, 10.8, PURPLE, ["Tempo", "traces"])
    node(68, 84, 3.6, 10.8, PURPLE,
         ["Grafana", "painéis e alertas", "porta 3001"])

    # ---------------- relacoes
    edge([(15.3, 59.2), (16.3, 59.2)])
    elabel(15.75, 55.1, "HTTPS", size=6.8)
    edge([(23, 55.7), (20, 47.5)], "REST + WebSocket", 27.6, 52.3)
    edge([(27, 47.5), (43, 55.7)], "validação de JWT", 36.6, 50.6)

    edge([(11, 37.7), (11, 29.5)], "fila · cache · pub/sub", 11, 33.6,
         lsize=6.8)
    edge([(24, 37.7), (40, 29.5)], "consultas e eventos", 25.4, 34.2,
         lsize=6.8)
    edge([(23.0, 29.4), (55.0, 37.4)], "consome tarefas", 34.0, 31.1,
         lsize=6.8)
    edge([(51.0, 37.5), (19.0, 29.5)], "publica progresso", 45.0, 36.4,
         lsize=6.8)
    edge([(65, 37.7), (57, 29.6)], "atualiza status", 67.2, 32.4, lsize=6.8)
    edge([(75, 37.7), (81, 29.6)], "grava resultados", 83.2, 33.4, lsize=6.8)

    # MLflow -> MinIO (artefatos): desce pela calha a direita do worker
    edge([(74.5, 55.8), (95.5, 47.4), (95.5, 25.5), (91.2, 25.5)],
         "grava artefatos", 95.5, 39.4, lrot=90)
    # MLflow -> Postgres (backend store): desce pela calha entre back-end e
    # worker (MLFLOW_BACKEND_STORE_URI aponta para o postgres do compose)
    edge([(62, 55.8), (47.3, 50), (47.3, 33.0), (47.3, 29.6)],
         "grava metadados", 47.3, 43.6, lrot=90)
    # Dagster -> MLflow: o pipeline registra os treinos pelo MLflowTracker
    edge([(79.2, 59.2), (76.7, 59.2)], "registra execuções", 84.0, 53.4,
         lsize=6.8)

    # observabilidade: coletor -> backends (metricas/logs/traces) -> Grafana
    edge([(19.4, 7.2), (22.6, 7.2)])
    edge([(11, 10.9), (11, 12.7), (46, 12.7), (46, 11.2)])
    edge([(15, 10.9), (15, 13.7), (59, 13.7), (59, 11.2)])
    edge([(30.5, 3.4), (30.5, 2.5), (72.5, 2.5), (72.5, 3.4)])
    edge([(46, 3.4), (46, 1.7), (76, 1.7), (76, 3.4)])
    edge([(64.4, 7.2), (67.6, 7.2)])

    save(fig, os.path.join(OUT, "arquitetura_c4_conteineres.png"))


# =========================================================================
# 3. Fluxo de eventos SimulationCompleted -> contrato -> TrainingCandidate
# =========================================================================

def fig_fluxo_eventos():
    fig, ax = plt.subplots(figsize=(9.6, 4.9))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 51)
    ax.axis("off")

    # faixas dos contextos
    bands = [
        (0.5, 32.0, "Contexto Simulation (núcleo)", BLUE, BLUE_L),
        (33.5, 32.0, "Shared Kernel: ling. publicada", GRAY, GRAY_L),
        (66.5, 33.0, "Contexto Analytics (suporte)", GREEN, GREEN_L),
    ]
    for x0, w, titulo, ec, fc in bands:
        ax.add_patch(FancyBboxPatch((x0, 1.5), w, 47,
                                    boxstyle="round,pad=0.3,rounding_size=1.2",
                                    facecolor=fc, edgecolor=ec, linewidth=1.2,
                                    alpha=0.45, zorder=1))
        ax.text(x0 + w / 2, 45.8, titulo, ha="center", va="center",
                fontsize=8.8, fontweight="bold", color=ec, zorder=2)

    # nos (fluxo em S: A -> B -> C -> D -> E -> F)
    A = box(ax, 4, 30, 25, 12, "white", BLUE,
            ["Agregado Simulation", "complete(result_summary)",
             "registra o evento pendente"],
            sizes=[9.5, 8.5, 8], weights=["bold", "normal", "normal"],
            colors=[INK, GRAY, GRAY])
    B = box(ax, 4, 7, 25, 13, BLUE_L, BLUE,
            ["SimulationCompleted", "evento de domínio",
             "simulation_id · elapsed_seconds", "result_summary"],
            sizes=[9.5, 8, 7.5, 7.5],
            weights=["bold", "normal", "normal", "normal"],
            colors=[INK, GRAY, GRAY, GRAY])
    C = box(ax, 37, 7, 26, 13, "white", GRAY,
            ["EventBus assíncrono", "src/shared/bootstrap.py",
             "entrega aos handlers inscritos"],
            sizes=[9.5, 8, 8], weights=["bold", "normal", "normal"],
            colors=[INK, GRAY, GRAY])
    D = box(ax, 37, 30, 26, 12, GRAY_L, GRAY,
            ["SimulationCompletedContract", "contrato publicado",
             "src/shared/contracts.py"],
            sizes=[9.2, 8.5, 8], weights=["bold", "normal", "normal"],
            colors=[INK, GRAY, GRAY])
    E = box(ax, 69, 30, 28, 12, "white", GREEN,
            ["TrainingDataCollectionService", "register_completed_",
             "simulation(contrato)"],
            sizes=[8.4, 8.5, 8.5], weights=["bold", "normal", "normal"],
            colors=[INK, GRAY, GRAY])
    F = box(ax, 69, 7, 28, 13, GREEN_L, GREEN,
            ["TrainingCandidate", "status «pending»",
             "TrainingCandidatePort →", "tabela training_candidates"],
            sizes=[9.5, 8, 7.5, 7.5],
            weights=["bold", "normal", "normal", "normal"],
            colors=[INK, GRAY, GRAY, GRAY])

    def mid_right(b):
        return (b[0] + b[2] + 0.35, b[1] + b[3] / 2)

    def mid_left(b):
        return (b[0] - 0.35, b[1] + b[3] / 2)

    def mid_bottom(b):
        return (b[0] + b[2] / 2, b[1] - 0.35)

    def mid_top(b):
        return (b[0] + b[2] / 2, b[1] + b[3] + 0.35)

    def elabel(x, y, txt):
        ax.text(x, y, txt, ha="center", va="center", fontsize=8,
                style="italic", color=INK, zorder=6,
                bbox=dict(boxstyle="round,pad=0.22", facecolor="white",
                          edgecolor="none"))

    arrow(ax, mid_bottom(A), mid_top(B))
    elabel(16.5, 24.8, "registra")
    arrow(ax, mid_right(B), mid_left(C))
    elabel(33.2, 15.5, "publica")
    arrow(ax, mid_top(C), mid_bottom(D))
    elabel(50, 24.8, "handler traduz (ACL)")
    arrow(ax, mid_right(D), mid_left(E))
    elabel(66.5, 38.0, "invoca")
    arrow(ax, mid_bottom(E), mid_top(F))
    elabel(83, 24.8, "persiste")

    save(fig, os.path.join(OUT,
         "arquitetura_fluxo_eventos_simulation_completed.png"))


# =========================================================================
# 3. Diagrama de sequencia da simulacao
# =========================================================================

def fig_sequencia():
    fig, ax = plt.subplots(figsize=(9.0, 7.2))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 108)
    ax.axis("off")

    parts = [
        (11, "Frontend", "SPA React", BLUE, BLUE_L),
        (37, "API", "FastAPI", GREEN, GREEN_L),
        (63, "Redis", "broker + pub/sub", ORANGE, ORANGE_L),
        (88, "Worker", "Celery + FEniCSx", PURPLE, PURPLE_L),
    ]
    y_top, y_bot = 100.0, 3.0
    for x, nome, sub, ec, fc in parts:
        ax.plot([x, x], [y_bot, y_top], color=GRAY, lw=1.0,
                ls=(0, (4, 3)), zorder=1)
        box(ax, x - 8.5, y_top, 17, 6.4, fc, ec, [nome, sub],
            sizes=[10, 8], weights=["bold", "normal"], radius=0.7,
            zorder=4)

    xF, xA, xR, xW = 11, 37, 63, 88

    # barras de ativacao
    for x, y0, y1 in ((xA, 8, 94), (xW, 24, 60), (xF, 8, 96)):
        ax.add_patch(Rectangle((x - 0.9, y0), 1.8, y1 - y0,
                               facecolor="#e6e6e6", edgecolor=GRAY,
                               linewidth=0.7, zorder=2))

    def msg(x0, x1, y, txt, dashed=False, size=8):
        arrow(ax, (x0, y), (x1, y), lw=1.2,
              ls=(0, (4, 3)) if dashed else "solid",
              style="-|>", mutation=10, zorder=5)
        ax.text((x0 + x1) / 2, y + 1.1, txt, ha="center", va="bottom",
                fontsize=size, color=INK, zorder=6,
                bbox=dict(facecolor="white", edgecolor="none", pad=0.6))

    # Caminho exercitado pela interface e pelo trace do Grafana Tempo
    # (Tabela 2 e resultados/arquitetura/evidencia-trace-tempo.txt): a rota
    # POST /api/v1/solver/run. Existe tambem POST /simulations/{id}/run, nao
    # usado pelo frontend. O nome real da tarefa Celery e 'solver.run_fenicsx'
    # (backend/src/simulation/adapters/celery_solver_task.py).
    msg(xF, xA, 94, "POST /api/v1/solver/run  (JWT)")
    msg(xA, xR, 89, "enfileira a tarefa solver.run_fenicsx")
    # POST /solver/run devolve 200 OK com o identificador da simulacao e o
    # task_id da tarefa enfileirada
    msg(xA, xF, 84, "200 OK (simulation_id, task_id)", dashed=True)
    msg(xF, xA, 79, "abre o WebSocket de progresso")
    msg(xA, xR, 74, "SUBSCRIBE sim:{id}:progress")
    msg(xR, xW, 69, "worker consome a tarefa da fila")

    # quadro de repeticao (loop)
    lx0, lx1, ly0, ly1 = 5, 96, 36, 64
    ax.add_patch(Rectangle((lx0, ly0), lx1 - lx0, ly1 - ly0, fill=False,
                           edgecolor=INK, linewidth=1.2, zorder=3))
    ax.add_patch(FancyBboxPatch((lx0, ly1 - 3.4), 30, 3.4,
                                boxstyle="round,pad=0,rounding_size=0.001",
                                facecolor="#eeeeee", edgecolor=INK,
                                linewidth=1.0, zorder=4))
    ax.text(lx0 + 1.2, ly1 - 1.7, "loop  [para cada passo de tempo]",
            ha="left", va="center", fontsize=8.5, fontweight="bold",
            color=INK, zorder=5)

    # auto-mensagem do worker
    ax.plot([xW + 0.9, xW + 6, xW + 6, xW + 0.9],
            [57, 57, 54, 54], color=INK, lw=1.2, zorder=5)
    arrow(ax, (xW + 2.2, 54), (xW + 0.95, 54), mutation=10, zorder=5)
    ax.text(xW - 1.5, 58.2, "resolve o passo (campos u, p)",
            ha="right", va="bottom", fontsize=8, color=INK, zorder=6)

    msg(xW, xR, 50, "PUBLISH progresso (passo, t, resíduo)")
    msg(xR, xA, 45, "mensagem do canal pub/sub")
    msg(xA, xF, 40, "JSON de progresso (WebSocket)", dashed=True)

    msg(xW, xR, 31, "grava resultados; status «completed»")
    ax.text((xR + xW) / 2, 28.2, "e publica SimulationCompleted",
            ha="center", va="bottom", fontsize=8, color=GRAY, zorder=6)
    msg(xR, xA, 24, "mensagem final do canal")
    msg(xA, xF, 19, "«completed» (WebSocket)", dashed=True)
    msg(xF, xA, 13, "GET /api/v1/solver/results/{id}")
    msg(xA, xF, 8, "campos e séries temporais", dashed=True)

    save(fig, os.path.join(OUT, "arquitetura_sequencia_simulacao.png"))


if __name__ == "__main__":
    fig_hexagonal()
    fig_c4()
    fig_fluxo_eventos()
    fig_sequencia()
    print("OK — 4 diagramas de arquitetura em", OUT)
