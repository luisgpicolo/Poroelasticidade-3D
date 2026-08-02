# -*- coding: utf-8 -*-
"""Renderiza a PAGINA 1 dos dois TCCs em miniatura para a cartela S8.

Fonte de verdade (execucao real, nada de arte inventada):
    tcc/TCC_Engenharia_de_Software.pdf
    tcc/TCC_Data_Science.pdf

Saidas em ``D:\\Temp\\poro3d-video\\capas``:
    capa_eng.png / capa_ds.png   — pagina 1 a 150 dpi, ja com borda #27272a
    capas.json                   — numero REAL de paginas de cada PDF

O numero de paginas impresso nos rotulos da cartela S8 vem deste JSON; nao ha
valor digitado a mao.

Uso (dentro da distro WSL 'poro3d', imagem poro3d-train + pymupdf):
    python /repo/video/scripts/gerar_capas_tcc.py
"""
from __future__ import annotations

import json
import os

import fitz  # PyMuPDF
from PIL import Image

REPO = os.environ.get("PORO3D_REPO", "/repo")
SAIDA = os.environ.get("PORO3D_CAPAS", "/work/capas")

DPI = 150
BORDA = (39, 39, 42)        # #27272a — borda pedida no roteiro da cena
LARGURA_BORDA = 3

PDFS = {
    "eng": ("tcc/TCC_Engenharia_de_Software.pdf", "Engenharia de Software"),
    "ds": ("tcc/TCC_Data_Science.pdf", "Data Science"),
}


def main() -> None:
    os.makedirs(SAIDA, exist_ok=True)
    meta: dict[str, dict] = {}

    for chave, (rel, rotulo) in PDFS.items():
        caminho = os.path.join(REPO, rel)
        doc = fitz.open(caminho)
        n_paginas = doc.page_count

        pagina = doc.load_page(0)
        pix = pagina.get_pixmap(dpi=DPI, alpha=False)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)

        # borda solida #27272a por fora da pagina (nao cobre conteudo)
        moldura = Image.new(
            "RGB",
            (img.width + 2 * LARGURA_BORDA, img.height + 2 * LARGURA_BORDA),
            BORDA,
        )
        moldura.paste(img, (LARGURA_BORDA, LARGURA_BORDA))

        destino = os.path.join(SAIDA, f"capa_{chave}.png")
        moldura.save(destino)

        meta[chave] = {
            "pdf": rel,
            "rotulo": rotulo,
            "paginas": n_paginas,
            "png": destino,
            "px": [moldura.width, moldura.height],
            "dpi": DPI,
        }
        print(f"{rel}: {n_paginas} paginas · pagina 1 -> {destino} "
              f"({moldura.width}x{moldura.height} px @ {DPI} dpi)")
        doc.close()

    with open(os.path.join(SAIDA, "capas.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
