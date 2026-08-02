# -*- coding: utf-8 -*-
"""Driver das 4 CARTELAS de marca do video de lancamento (S1, S2, S7a, S8).

Gera as sequencias de quadros PNG em ``$PORO3D_QUADROS`` (padrao /work/frames).
Idempotente: cada execucao regrava os mesmos arquivos.

    python gerar_cartelas.py             # todas
    python gerar_cartelas.py s1 s7a      # so as cenas pedidas
"""
from __future__ import annotations

import os
import sys
import time

import estilo_cartela as ec

SAIDA = os.environ.get("PORO3D_QUADROS", "/work/frames")

CENAS = {
    "s1": ("gerar_s1", "s1_gancho", 210),
    "s2": ("gerar_s2", "s2_titulo", 150),
    "s7a": ("gerar_s7a", "s7a_hexagonal", 90),
    "s8": ("gerar_s8", "s8_fecho", 240),
}


def main(argv: list[str]) -> int:
    alvos = [a.lower() for a in argv] or list(CENAS)
    desconhecidas = [a for a in alvos if a not in CENAS]
    if desconhecidas:
        print(f"cena(s) desconhecida(s): {desconhecidas}; use {list(CENAS)}")
        return 2

    for chave in alvos:
        modulo, pasta, n = CENAS[chave]
        mod = __import__(modulo)
        if mod.N != n:
            print(f"!! {chave}: modulo declara N={mod.N}, contrato pede {n}")
            return 1
        t0 = time.time()
        print(f"== {chave} -> {pasta} ({n} quadros · {n / 30:.2f} s)")
        ec.sequencia(os.path.join(SAIDA, pasta), n, mod.desenha)
        print(f"   {time.time() - t0:.1f} s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
