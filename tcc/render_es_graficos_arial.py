# -*- coding: utf-8 -*-
"""Re-renderiza, em Arial, os graficos de benchmark usados SO no TCC de
Engenharia de Software (tcc-assets/renders/es/).

O Manual USP/Esalq (Tab. 8) pede titulos de eixo em Arial. As funcoes de
desenho sao as de render_benchmarks_renders.py; este script apenas troca a
fonte e o diretorio de saida, para nao alterar os arquivos compartilhados
com o TCC de Data Science.

Uso:
    python tcc/render_es_graficos_arial.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import matplotlib.pyplot as plt  # noqa: E402

import render_benchmarks_renders as rb  # noqa: E402  (aplica setup())

plt.rcParams.update({
    "font.family": "Arial",
    "mathtext.fontset": "custom",
    "mathtext.rm": "Arial",
    "mathtext.it": "Arial:italic",
    "mathtext.bf": "Arial:bold",
})
rb.OUT = os.path.join(rb.REPO, "tcc-assets", "renders", "es")
os.makedirs(rb.OUT, exist_ok=True)

for f in (rb.mandel_pico, rb.terzaghi_convergencia, rb.mandel_convergencia,
          rb.cryer_convergencia):
    f()
print("ok:", rb.OUT)
