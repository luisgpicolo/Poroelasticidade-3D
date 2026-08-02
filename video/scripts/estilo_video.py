# -*- coding: utf-8 -*-
"""Estilo grafico dos motion graphics do video de lancamento do Poro3D.

Adaptacao de ``tcc/plot_style_ptbr.py`` para VIDEO EM FUNDO PRETO (AMOLED),
seguindo `video/roteiro.md` e `frontend/DESIGN.md`:

- fundo ``#000000`` puro; texto ``#f4f4f5``; texto fraco ``#a1a1aa``;
- eixos/spines ``#52525b`` com 1,5 pt; sem grade; sem spines superior/direita;
- series em teal ``#2dd4bf`` (fluido/dados) e ambar ``#fbbf24`` (carga/energia),
  terceira serie em rosa ``#f472b6`` e quarta em zinco claro ``#e4e4e7`` — a
  PALETA ESTENDIDA DE SERIE, registrada na secao de identidade de
  ``video/roteiro.md`` e em ``frontend/DESIGN.md``. Ela existe porque tres
  benchmarks (Terzaghi/Mandel/Cryer) nao cabem em dois acentos sem perder
  discriminabilidade; nao e cromo de interface e nunca aparece na UI;
- VIRGULA decimal em todo numero renderizado (pt-BR);
- tipografia: DejaVu Sans (stand-in de Space Grotesk) para titulos/rotulos e
  DejaVu Sans Mono (stand-in de JetBrains Mono) para TODO numero/rotulo tecnico.

Canvas padrao: 1080x1080 px a 100 dpi (10,8 x 10,8 in). Os tamanhos de fonte
sao declarados em PIXELS do canvas e convertidos para pontos por :func:`pt`.

Uso tipico::

    import estilo_video as ev
    ev.setup()
    fig = ev.nova_figura()
    ax = fig.add_axes(ev.eixo(150, 300, 860, 560))
    ...
    ev.cromo(fig, "Terzaghi", "analitico x MEF", "resultados/terzaghi/...")
    ev.salvar(fig, dir_saida, i)
"""
from __future__ import annotations

import math
import os

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.ticker import FixedFormatter, FixedLocator, FuncFormatter, NullFormatter

# --------------------------------------------------------------------- #
# paleta (espelha os tokens de frontend/src/app/globals.css)
# --------------------------------------------------------------------- #
BG = "#000000"          # --bg-base (AMOLED puro)
FG = "#f4f4f5"          # --text-primary
MUTED = "#a1a1aa"       # --text-secondary
FAINT = "#52525b"       # eixos / spines
GRID = "#18181b"        # linhas de apoio
TEAL = "#2dd4bf"        # --accent-primary
AMBER = "#fbbf24"       # --accent-warm
PINK = "#f472b6"        # terceira serie
ZINC = "#e4e4e7"        # quarta serie
RED = "#e5484d"         # reprovacao / limite duro

SERIES = [TEAL, AMBER, PINK, ZINC]

SANS = "DejaVu Sans"        # stand-in de Space Grotesk
MONO = "DejaVu Sans Mono"   # stand-in de JetBrains Mono

CANVAS = 1080
DPI = 100

#: tamanhos de fonte em PIXELS do canvas de 1080 px
PX = {
    "titulo": 30,
    "sub": 22,
    "rotulo": 24,
    "tick": 20,
    "legenda": 22,
    "anotacao": 24,
    "heroi": 52,
    "nota": 18,
}


def pt(px_size: float) -> float:
    """Converte um tamanho em pixels do canvas para pontos do matplotlib."""
    return px_size * 72.0 / DPI


def f(px_val: float) -> float:
    """Converte pixels do canvas para fracao de figura (0..1)."""
    return px_val / CANVAS


def setup() -> None:
    """Aplica os rcParams do tema escuro de video."""
    plt.rcParams.update(
        {
            "font.family": SANS,
            "font.size": pt(PX["tick"]),
            "axes.labelsize": pt(PX["rotulo"]),
            "axes.titlesize": pt(PX["titulo"]),
            "legend.fontsize": pt(PX["legenda"]),
            "xtick.labelsize": pt(PX["tick"]),
            "ytick.labelsize": pt(PX["tick"]),
            "axes.grid": False,
            "legend.frameon": False,
            "axes.unicode_minus": True,
            "figure.facecolor": BG,
            "axes.facecolor": BG,
            "savefig.facecolor": BG,
            "text.color": FG,
            "axes.labelcolor": FG,
            "xtick.color": MUTED,
            "ytick.color": MUTED,
            "axes.edgecolor": FAINT,
            "lines.solid_capstyle": "round",
            "lines.antialiased": True,
            "path.simplify": False,
        }
    )


# --------------------------------------------------------------------- #
# numeros em pt-BR
# --------------------------------------------------------------------- #
def fmt(x, decimals: int | None = None) -> str:
    """Formata um numero com virgula decimal (pt-BR).

    ``decimals=None`` usa formato compacto ``%g``; notacao cientifica vira
    mathtext ``a\\times10^{b}`` com virgula na mantissa.
    """
    if decimals is None:
        s = f"{x:g}"
    else:
        s = f"{x:.{decimals}f}"
    if "e" in s or "E" in s:
        mant, exp = s.lower().split("e")
        exp_i = int(exp)
        mant = mant.replace(".", "{,}")
        if mant in ("1", "-1"):
            sign = "-" if mant.startswith("-") else ""
            return rf"${sign}10^{{{exp_i}}}$"
        return rf"${mant}\times10^{{{exp_i}}}$"
    return s.replace(".", ",")


def milhar(x) -> str:
    """Inteiro com separador de milhar pt-BR (espaco fino): 4559 -> '4 559'."""
    return f"{int(round(x)):,}".replace(",", " ")


def _comma_tick(x, _pos=None) -> str:
    s = f"{x:g}"
    if "e" in s or "E" in s:
        return fmt(x)
    return s.replace(".", ",")


COMMA_FORMATTER = FuncFormatter(_comma_tick)


def comma_axis(ax, axis: str = "both") -> None:
    """Virgula decimal nos rotulos de eixos LINEARES."""
    if axis in ("x", "both"):
        ax.xaxis.set_major_formatter(COMMA_FORMATTER)
    if axis in ("y", "both"):
        ax.yaxis.set_major_formatter(COMMA_FORMATTER)


def _log_tick(x, _pos=None) -> str:
    if x <= 0:
        return ""
    e = math.log10(x)
    if abs(e - round(e)) < 1e-9:
        e = int(round(e))
        if -3 <= e <= 3:
            return _comma_tick(x)
        return rf"$10^{{{e}}}$"
    return _comma_tick(x)


LOG_COMMA_FORMATTER = FuncFormatter(_log_tick)


def log_comma_axis(ax, axis: str = "x", minor_labels: bool = False) -> None:
    """Virgula decimal nos rotulos de um eixo em escala LOG."""
    eixos = {"x": [ax.xaxis], "y": [ax.yaxis], "both": [ax.xaxis, ax.yaxis]}[axis]
    for a in eixos:
        a.set_major_formatter(LOG_COMMA_FORMATTER)
        if minor_labels:
            a.set_minor_formatter(LOG_COMMA_FORMATTER)
        else:
            a.set_minor_formatter(NullFormatter())


def fixed_ticks(ax, values, axis: str = "x", decimals: int | None = None,
                labels=None) -> None:
    """Fixa os ticks exatamente em ``values`` com rotulos de virgula."""
    labels = list(labels) if labels is not None else [fmt(v, decimals) for v in values]
    alvo = ax.xaxis if axis == "x" else ax.yaxis
    alvo.set_major_locator(FixedLocator(list(values)))
    alvo.set_major_formatter(FixedFormatter(labels))
    alvo.set_minor_formatter(NullFormatter())


# --------------------------------------------------------------------- #
# figura / eixos
# --------------------------------------------------------------------- #
def nova_figura(largura: int = CANVAS, altura: int = CANVAS):
    """Figura de ``largura x altura`` px em fundo AMOLED."""
    fig = plt.figure(figsize=(largura / DPI, altura / DPI), dpi=DPI)
    fig.patch.set_facecolor(BG)
    return fig


def eixo(x, y, w, h):
    """Retangulo de eixos em PIXELS (origem no canto inferior esquerdo)."""
    return [f(x), f(y), f(w), f(h)]


def style_axes(ax, spines=("left", "bottom")) -> None:
    """Sem grade; spines discretos em ``#52525b`` com 1,5 pt."""
    ax.set_facecolor(BG)
    ax.grid(False)
    for side in ("top", "right", "left", "bottom"):
        ax.spines[side].set_visible(side in spines)
        if side in spines:
            ax.spines[side].set_color(FAINT)
            ax.spines[side].set_linewidth(1.5)
    ax.tick_params(which="both", color=FAINT, labelcolor=MUTED, width=1.5,
                   length=7, labelsize=pt(PX["tick"]))
    ax.tick_params(which="minor", length=4)
    for lbl in ax.get_xticklabels() + ax.get_yticklabels():
        lbl.set_fontfamily(MONO)


#: retangulo padrao dos eixos (px): x, y, largura, altura
EIXO_PADRAO = (176, 252, 828, 636)


def cromo(fig, titulo: str, subtitulo: str = "", fonte: str = "",
          alpha_titulo: float = 1.0, tag: str = "") -> None:
    """Faixa superior (titulo + subtitulo + tag) e rodape com a fonte do dado.

    ``tag`` e o TEXTO DE FAIXA DA CENA exigido pelo roteiro ("A fisica,
    validada", "500 simulacoes, zero falhas", "5 modelos, 5 aprovados").
    Como as cartelas e graficos sangram o quadro inteiro no formato 1:1, nao ha
    faixa superior de montagem sobre eles; o texto da cena entra aqui, no canto
    superior direito, no MESMO idioma da tag das cenas de UI (mono ``#52525b``
    em caixa alta). Sem tracking: com ele as tags mais longas ("5 MODELOS, 5
    APROVADOS") colidiriam com os titulos mais longos ("Acuracia x tempo de
    inferencia").
    """
    if tag:
        fig.text(f(1016), f(1020), tag.upper(), color=FAINT,
                 fontsize=pt(PX["nota"]), fontfamily=MONO, va="center",
                 ha="right", alpha=alpha_titulo)
    if titulo:
        fig.text(f(64), f(1020), titulo, color=FG, fontsize=pt(PX["titulo"]),
                 fontfamily=SANS, fontweight="bold", va="center", ha="left",
                 alpha=alpha_titulo)
    if subtitulo:
        fig.text(f(64), f(978), subtitulo, color=MUTED, fontsize=pt(PX["sub"]),
                 fontfamily=MONO, va="center", ha="left", alpha=alpha_titulo)
    if fonte:
        fig.text(f(64), f(26), fonte, color=FAINT, fontsize=pt(PX["nota"]),
                 fontfamily=MONO, va="center", ha="left")


def regua(fig, y_px: int = 946, x0: int = 64, x1: int = 1016,
          cor: str = GRID, lw: float = 2.0) -> None:
    """Filete horizontal discreto sob o cabecalho."""
    fig.add_artist(plt.Line2D([f(x0), f(x1)], [f(y_px), f(y_px)],
                              color=cor, linewidth=lw, transform=fig.transFigure))


def heroi(fig, numero: str, legenda: str = "", alpha: float = 1.0,
          cor: str = TEAL, y_px: int = 104) -> None:
    """Leitura numerica grande no canto inferior direito (mono, teal)."""
    if alpha <= 0:
        return
    fig.text(f(1016), f(y_px), numero, color=cor, fontsize=pt(PX["heroi"]),
             fontfamily=MONO, ha="right", va="center", alpha=min(1.0, alpha))
    if legenda:
        fig.text(f(1016), f(y_px - 44), legenda, color=MUTED,
                 fontsize=pt(PX["nota"]), fontfamily=MONO, ha="right",
                 va="center", alpha=min(1.0, alpha))


def legenda_linha(fig, itens, y_px: int = 914, x0: int = 64,
                  alpha: float = 1.0, larg_traco: int = 34,
                  espaco: int = 26, size_px: float | None = None) -> None:
    """Linha horizontal de legenda: [traco colorido] rotulo, ... em mono.

    ``itens`` = sequencia de ``(cor, rotulo)``. Como o texto mono do DejaVu tem
    largura fixa (0,602 em), a posicao seguinte e calculada analiticamente.
    """
    if alpha <= 0:
        return
    size_px = size_px or PX["legenda"]
    larg_car = 0.6023 * size_px          # largura do glifo mono em px do canvas
    x = x0
    for cor, rotulo in itens:
        fig.add_artist(plt.Line2D([f(x), f(x + larg_traco)],
                                  [f(y_px), f(y_px)], color=cor, linewidth=4.0,
                                  solid_capstyle="round", alpha=alpha,
                                  transform=fig.transFigure))
        fig.text(f(x + larg_traco + 12), f(y_px), rotulo, color=FG,
                 fontsize=pt(size_px), fontfamily=MONO, ha="left", va="center",
                 alpha=alpha)
        x += larg_traco + 12 + larg_car * len(rotulo) + espaco


def salvar(fig, pasta: str, i: int) -> str:
    """Salva ``quadro_%04d.png`` e fecha a figura."""
    os.makedirs(pasta, exist_ok=True)
    caminho = os.path.join(pasta, "quadro_%04d.png" % i)
    fig.savefig(caminho, dpi=DPI, facecolor=BG)
    plt.close(fig)
    return caminho


# --------------------------------------------------------------------- #
# temporizacao / interpolacao
# --------------------------------------------------------------------- #
def a01(x: float) -> float:
    """Limita um alfa a [0, 1] (evita 1,0000000000000002 do ponto flutuante)."""
    return float(min(1.0, max(0.0, x)))


def seg(i: int, a: float, b: float) -> float:
    """Progresso linear em [0,1] do quadro ``i`` no intervalo [a, b]."""
    if b <= a:
        return 1.0 if i >= b else 0.0
    return float(min(1.0, max(0.0, (i - a) / (b - a))))


def out_cubic(t: float) -> float:
    return 1.0 - (1.0 - t) ** 3


def in_out_cubic(t: float) -> float:
    return 4 * t ** 3 if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2


def out_back(t: float, s: float = 1.70158) -> float:
    return 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2


def pulso(i: int, periodo: float = 24.0) -> float:
    """Onda 0..1 suave para destaques pulsantes."""
    return 0.5 * (1.0 - math.cos(2 * math.pi * (i % periodo) / periodo))


def trecho(x, y, frac: float):
    """Recorta ``(x, y)`` ate ``frac`` do comprimento, interpolando o fim.

    Usado para a "escrita progressiva" das curvas.
    """
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    n = len(x)
    if frac <= 0 or n < 2:
        return x[:0], y[:0]
    if frac >= 1:
        return x, y
    pos = frac * (n - 1)
    k = int(math.floor(pos))
    r = pos - k
    xs = np.empty(k + 2)
    ys = np.empty(k + 2)
    xs[: k + 1] = x[: k + 1]
    ys[: k + 1] = y[: k + 1]
    xs[k + 1] = x[k] + r * (x[k + 1] - x[k])
    ys[k + 1] = y[k] + r * (y[k + 1] - y[k])
    return xs, ys


def texto_mono(ax_or_fig, x, y, s, size_px=None, color=None, **kw):
    """Atalho para texto tecnico em fonte mono."""
    return ax_or_fig.text(x, y, s, fontfamily=MONO,
                          fontsize=pt(size_px or PX["anotacao"]),
                          color=color or FG, **kw)
