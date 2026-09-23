# -*- coding: utf-8 -*-
"""crop_ds_figs.py — Recortes das capturas de tela usadas pelo TCC de Data Science.

As capturas originais de MLflow, Dagster e MinIO foram feitas em 3840x2160 e
eram inseridas inteiras a 15,5 cm de largura: o texto da interface ficava com
cerca de 3 pt na pagina impressa, ilegivel. Este script recorta, de forma
determinista e reproduzivel, a regiao de interesse de cada captura, de modo que
o texto fique entre 5 e 6 pt no documento final.

As coordenadas estao em pixels da captura original (3840x2160). O recorte do
Dagster reproduz exatamente o mesmo enquadramento usado pelo TCC de Engenharia
de Software (tcc-assets/se-16-dagster-job-recorte.png), para que as duas
monografias mostrem a mesma figura com a mesma legenda.

Uso:  python tcc/crop_ds_figs.py
"""
from pathlib import Path

from PIL import Image

ASSETS = Path(__file__).resolve().parent.parent / "tcc-assets"

# (origem, destino, (esquerda, topo, largura, altura))
RECORTES = [
    # Grafo de ativos do job full_ml_pipeline: mesmo enquadramento do TCC de
    # Engenharia de Software.
    ("ds-08-dagster-assets.png", "ds-12-dagster-job-recorte.png",
     (549, 933, 1645, 480)),
    # MinIO: barra lateral com os dois "buckets", cabecalho do bucket aberto
    # (tamanho e numero de objetos) e as pastas por experimento.
    ("ds-09-minio-buckets.png", "ds-13-minio-buckets-recorte.png",
     (0, 211, 2112, 999)),
]

# O recorte do MLflow e composto: a tabela de execucoes fica no alto da pagina
# e o contador de execucoes no rodape, separados por mais de mil pixels de area
# vazia. Montar as duas faixas preserva a informacao sem a area morta; a legenda
# declara que a figura e um recorte composto da mesma pagina.
MLFLOW_FAIXAS = [(845, 163, 1960, 951), (845, 2074, 1960, 54)]
MLFLOW_SEP = 10  # linha separadora entre as duas faixas


def recortar(origem, destino, caixa):
    esq, topo, larg, alt = caixa
    img = Image.open(ASSETS / origem).convert("RGB")
    img.crop((esq, topo, esq + larg, topo + alt)).save(ASSETS / destino)
    print("%-34s -> %-34s %dx%d" % (origem, destino, larg, alt))


def compor_mlflow(origem, destino):
    img = Image.open(ASSETS / origem).convert("RGB")
    faixas = [img.crop((x, y, x + w, y + h)) for x, y, w, h in MLFLOW_FAIXAS]
    larg = max(f.width for f in faixas)
    alt = sum(f.height for f in faixas) + MLFLOW_SEP * (len(faixas) - 1)
    saida = Image.new("RGB", (larg, alt), (208, 213, 221))
    y = 0
    for i, f in enumerate(faixas):
        saida.paste(f, (0, y))
        y += f.height + (MLFLOW_SEP if i < len(faixas) - 1 else 0)
    saida.save(ASSETS / destino)
    print("%-34s -> %-34s %dx%d (composto)" % (origem, destino, larg, alt))


def main():
    for origem, destino, caixa in RECORTES:
        recortar(origem, destino, caixa)
    compor_mlflow("ds-06-mlflow-runs.png", "ds-10-mlflow-runs-recorte.png")


if __name__ == "__main__":
    main()
