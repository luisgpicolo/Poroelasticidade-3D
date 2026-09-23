#!/usr/bin/env python
"""render-covers.py -- renderiza a pagina 1 dos dois TCCs como PNG para a cena S8.

Re-executavel: rodar de novo sobrescreve os PNGs com o mesmo conteudo. Os PDFs
podem ser regerados (tcc/build_es.py, tcc/build_ds.py) sem que este script mude.

Saida (2x = 144 dpi, o dobro do tamanho de tela da miniatura):
  src/data/capa_es.png  <- tcc/TCC_Engenharia_de_Software.pdf, pagina 1
  src/data/capa_ds.png  <- tcc/TCC_Data_Science.pdf, pagina 1

Uso:  python scripts/render-covers.py        (a partir de video/cinematic)
"""

from __future__ import annotations

import sys
from pathlib import Path

try:
    import fitz  # PyMuPDF
except ImportError:  # pragma: no cover
    sys.exit("PyMuPDF nao instalado: pip install pymupdf")

HERE = Path(__file__).resolve().parent
CINEMATIC = HERE.parent
REPO = CINEMATIC.parent.parent  # D:/Desktop/Poro3D
OUT = CINEMATIC / "src" / "data"

ZOOM = 2.0  # 72 dpi * 2 = 144 dpi

JOBS = [
    ("tcc/TCC_Engenharia_de_Software.pdf", "capa_es.png"),
    ("tcc/TCC_Data_Science.pdf", "capa_ds.png"),
]


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    missing = 0
    for rel, name in JOBS:
        src = REPO / rel
        if not src.exists():
            print(f"- ausente, mantido como esta: {rel}")
            missing += 1
            continue
        with fitz.open(src) as doc:
            page = doc.load_page(0)
            pix = page.get_pixmap(matrix=fitz.Matrix(ZOOM, ZOOM), alpha=False)
            dest = OUT / name
            pix.save(dest)
            print(f"OK {name}  <-  {rel}  ({pix.width}x{pix.height})")
    if missing:
        print(f"\n{missing} PDF(s) ausente(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
