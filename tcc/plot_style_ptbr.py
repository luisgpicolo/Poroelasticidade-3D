# -*- coding: utf-8 -*-
"""Estilo grafico compartilhado das figuras dos TCCs Poro3D (pt-BR).

Convencoes obrigatorias (usar em TODOS os scripts de figura):
- sem gridlines; sem spines superior/direita; spines esquerda/inferior
  pretos com 1,5 pt;
- DejaVu Sans, corpo <= 11 pt;
- dpi = 300, bbox_inches='tight';
- rotulos em pt-BR com VIRGULA decimal em todos os eixos e anotacoes
  (inclusive notacao cientifica);
- sem titulo interno e sem letras de painel dentro da imagem.

Uso tipico::

    from plot_style_ptbr import setup, style_axes, comma_axis, fmt, save
    setup()
    fig, ax = plt.subplots(figsize=(5.9, 3.6))
    ...
    style_axes(ax)
    comma_axis(ax)          # eixos lineares
    save(fig, caminho_png)
"""
from __future__ import annotations

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
from matplotlib.ticker import FixedFormatter, FixedLocator, FuncFormatter, NullFormatter

#: paleta sobria compartilhada (ordem fixa entre benchmarks)
PALETTE = ["#1b4f72", "#b03a2e", "#1e8449", "#7d3c98", "#b9770e"]
INK = "#000000"


def setup() -> None:
    """Aplica os rcParams padrao (DejaVu Sans <= 11 pt, sem grade)."""
    plt.rcParams.update(
        {
            "font.family": "DejaVu Sans",
            "font.size": 10,
            "axes.labelsize": 11,
            "axes.titlesize": 11,
            "legend.fontsize": 9,
            "xtick.labelsize": 9,
            "ytick.labelsize": 9,
            "axes.grid": False,
            "legend.frameon": False,
            "axes.unicode_minus": True,
            "savefig.dpi": 300,
        }
    )


def fmt(x, decimals: int | None = None) -> str:
    """Formata um numero com virgula decimal (pt-BR).

    ``decimals=None`` usa o formato compacto ``%g``; notacao cientifica e
    convertida para mathtext ``a\\times10^{b}`` (com virgula na mantissa).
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


def _comma_tick(x, _pos=None) -> str:
    s = f"{x:g}"
    if "e" in s or "E" in s:
        return fmt(x)
    return s.replace(".", ",")


#: FuncFormatter com virgula decimal para eixos lineares
COMMA_FORMATTER = FuncFormatter(_comma_tick)


def comma_axis(ax, axis: str = "both") -> None:
    """Aplica virgula decimal aos rotulos de eixos LINEARES."""
    if axis in ("x", "both"):
        ax.xaxis.set_major_formatter(COMMA_FORMATTER)
    if axis in ("y", "both"):
        ax.yaxis.set_major_formatter(COMMA_FORMATTER)


def _log_tick(x, _pos=None) -> str:
    """Rotulo pt-BR para eixo log: potencias de 10 em mathtext; demais
    valores 'redondos' com virgula decimal."""
    if x <= 0:
        return ""
    import math

    e = math.log10(x)
    if abs(e - round(e)) < 1e-9:
        e = int(round(e))
        if -3 <= e <= 3:
            return _comma_tick(x)
        return rf"$10^{{{e}}}$"
    return _comma_tick(x)


#: formatter com virgula decimal para eixos LOG
LOG_COMMA_FORMATTER = FuncFormatter(_log_tick)


def log_comma_axis(ax, axis: str = "x", minor_labels: bool = False) -> None:
    """Aplica virgula decimal aos rotulos de um eixo em escala log."""
    axes = {"x": [ax.xaxis], "y": [ax.yaxis], "both": [ax.xaxis, ax.yaxis]}[axis]
    for a in axes:
        a.set_major_formatter(LOG_COMMA_FORMATTER)
        if minor_labels:
            a.set_minor_formatter(LOG_COMMA_FORMATTER)
        else:
            a.set_minor_formatter(NullFormatter())


def fixed_ticks(ax, values, axis: str = "x", decimals: int | None = None) -> None:
    """Fixa os ticks exatamente nos ``values`` com rotulos de virgula.

    Util em graficos log-log de convergencia com poucos pontos, onde as
    decadas inteiras nao caem sobre os dados.
    """
    labels = [fmt(v, decimals) for v in values]
    target = ax.xaxis if axis == "x" else ax.yaxis
    target.set_major_locator(FixedLocator(list(values)))
    target.set_major_formatter(FixedFormatter(labels))
    target.set_minor_formatter(NullFormatter())


def style_axes(ax) -> None:
    """Sem grade; sem spines sup/dir; spines esq/inf pretos com 1,5 pt."""
    ax.grid(False)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_visible(True)
        ax.spines[side].set_color(INK)
        ax.spines[side].set_linewidth(1.5)
    ax.tick_params(which="both", color=INK, labelcolor=INK, width=1.5)


def save(fig, path: str) -> None:
    """Salva PNG em 300 dpi com bbox tight e fundo branco."""
    fig.savefig(path, dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)
