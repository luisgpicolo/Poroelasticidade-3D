# -*- coding: utf-8 -*-
"""render_mlops_figs.py — Figura do registro de experimentos (MLflow) do TCC de DS.

Gera tcc-assets/ds-11-mlflow-execucoes-finais.png a partir da evidencia de
rastreamento exportada do servidor MLflow
(resultados/ml/mlops/evidencia-mlflow.txt, produzida por
scripts/mlflow_evidence.py consultando o MlflowClient).

Motivo: a captura de tela que ocupava esta posicao no documento
(tcc-assets/ds-07-mlflow-comparacao.png) era do experimento legado
"poroelasticidade-surrogates" — pipeline analitico do Dagster, 200 amostras —
cujos R2 de 0,88/0,38/0,33 contradizem os resultados deste trabalho, obtidos no
experimento "classical_fem". Como o servidor MLflow nao esta no ar para uma
nova captura, a figura passa a ser gerada a partir do proprio registro
exportado, que e a fonte primaria dos numeros.

Painel A: numero de execucoes registradas por experimento.
Painel B: melhor objetivo de validacao (RMSE agregado normalizado) de cada
            estudo de otimizacao de hiperparametros do experimento
            classical_fem, por familia de modelo e por tarefa.

Uso:  python tcc/render_mlops_figs.py
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

from plot_style_ptbr import (  # noqa: E402
    INK,
    PALETTE,
    fmt,
    log_comma_axis,
    save,
    setup,
    style_axes,
)

REPO = Path(__file__).resolve().parent.parent
EVID = REPO / "resultados" / "ml" / "mlops" / "evidencia-mlflow.txt"
SAIDA = REPO / "tcc-assets" / "ds-11-mlflow-execucoes-finais.png"

# Rotulos legiveis dos estudos de HPO do experimento classical_fem.
ESTUDOS = [
    ("hpo_gp_fields", "GP", "campos"),
    ("hpo_gp_scalars", "GP", "escalares"),
    ("hpo_mlp_fields", "MLP", "campos"),
    ("hpo_mlp_scalars", "MLP", "escalares"),
    ("hpo_rf_fields", "RF", "campos"),
    ("hpo_rf_scalars", "RF", "escalares"),
]


def ler_evidencia():
    texto = EVID.read_text(encoding="utf-8")
    blocos = re.split(r"EXPERIMENTO: ", texto)[1:]
    experimentos = []
    objetivos = {}
    for bloco in blocos:
        cab = re.match(r"(\S+)\s+\(id=(\d+), (\d+) runs\)", bloco)
        nome, _id, n = cab.group(1), cab.group(2), int(cab.group(3))
        if n:
            experimentos.append((nome, n))
        if nome == "classical_fem":
            for m in re.finditer(
                r"name='(hpo_\w+)'\s+status=FINISHED[^\n]*\n"
                r"\s+metricas: best_val_objective=([\d.eE+-]+)",
                bloco,
            ):
                objetivos[m.group(1)] = float(m.group(2))
    experimentos.sort(key=lambda t: t[1], reverse=True)
    return experimentos, objetivos


def main():
    experimentos, objetivos = ler_evidencia()
    faltando = [e for e, _, _ in ESTUDOS if e not in objetivos]
    assert not faltando, "estudos de HPO ausentes na evidencia: %s" % faltando

    setup()
    # Arial nos rotulos (Manual USP/Esalq, Tab. 8)
    plt.rcParams.update({"font.family": "Arial"})
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 3.5))

    # ------------------------------------------------ (a) execucoes por exp.
    nomes = [n for n, _ in experimentos]
    contagens = [c for _, c in experimentos]
    y = np.arange(len(nomes))[::-1]
    ax1.barh(y, contagens, height=0.68, color=PALETTE[0], edgecolor=INK,
             linewidth=0.6)
    ax1.set_yticks(y)
    ax1.set_yticklabels(nomes, fontsize=8)
    ax1.set_xscale("log")
    ax1.set_xlim(0.8, 420)
    log_comma_axis(ax1, "x")
    ax1.set_xlabel("Execuções registradas (escala log)")
    for yi, c in zip(y, contagens):
        ax1.text(c * 1.18, yi, fmt(c), va="center", ha="left", fontsize=8,
                 color=INK)
    style_axes(ax1)
    ax1.text(0.0, 1.03, "A", transform=ax1.transAxes, fontsize=11,
             fontweight="bold", ha="left", va="bottom")

    # ---------------------------------- (b) melhor objetivo de validacao HPO
    rot = ["%s\n%s" % (fam, tar) for _, fam, tar in ESTUDOS]
    vals = [objetivos[e] for e, _, _ in ESTUDOS]
    cores = [PALETTE[0], PALETTE[0], PALETTE[1], PALETTE[1],
             PALETTE[2], PALETTE[2]]
    x = np.arange(len(rot))
    ax2.bar(x, vals, width=0.66, color=cores, edgecolor=INK, linewidth=0.6)
    ax2.set_xticks(x)
    ax2.set_xticklabels(rot, fontsize=8)
    ax2.set_yscale("log")
    ax2.set_ylim(8e-4, 0.6)
    log_comma_axis(ax2, "y")
    ax2.set_ylabel("Melhor objetivo de validação\n(RMSE agregado normalizado)")
    for xi, v in zip(x, vals):
        ax2.text(xi, v * 1.25, fmt(v, 4), ha="center", va="bottom", fontsize=7.5,
                 color=INK)
    style_axes(ax2)
    ax2.text(0.0, 1.03, "B", transform=ax2.transAxes, fontsize=11,
             fontweight="bold", ha="left", va="bottom")

    fig.subplots_adjust(wspace=0.42)
    SAIDA.parent.mkdir(exist_ok=True)
    save(fig, str(SAIDA))
    print("gravado:", SAIDA)
    print("experimentos:", experimentos)
    print("objetivos:", objetivos)


if __name__ == "__main__":
    main()
