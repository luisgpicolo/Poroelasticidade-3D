# -*- coding: utf-8 -*-
"""Compoe a figura de picos de Mandel-Cryer do TCC de Engenharia de Software:
painel A = resultados/mandel/pico_mandel_cryer.png,
painel B = resultados/cryer/pico_mandel_cryer.png,
com rotulos A/B no canto superior esquerdo (norma USP/Esalq).

Saida: tcc-assets/se-00b-picos-mandel-cryer.png.
Reproduzivel: python tcc/render_fig_picos.py
"""
import os

from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = Image.open(os.path.join(REPO, "resultados", "mandel", "pico_mandel_cryer.png")).convert("RGB")
B = Image.open(os.path.join(REPO, "resultados", "cryer", "pico_mandel_cryer.png")).convert("RGB")
assert A.size == B.size, (A.size, B.size)
w, h = A.size
GAP = 60
canvas = Image.new("RGB", (2 * w + GAP, h), "white")
canvas.paste(A, (0, 0))
canvas.paste(B, (w + GAP, 0))

draw = ImageDraw.Draw(canvas)
font = ImageFont.truetype("arialbd.ttf", 64)
draw.text((18, 6), "A", fill="black", font=font)
draw.text((w + GAP + 18, 6), "B", fill="black", font=font)

out = os.path.join(REPO, "tcc-assets", "se-00b-picos-mandel-cryer.png")
canvas.save(out, dpi=(300, 300))
print("ok:", out, canvas.size)
