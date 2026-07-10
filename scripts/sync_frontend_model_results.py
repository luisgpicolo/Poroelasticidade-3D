#!/usr/bin/env python3
"""Sync the FEM-dataset model summaries into the frontend bake directory.

Copies the canonical Phase-2 artefacts (training summaries + unified
comparison table, all produced from data/training/fem/training_data.h5)
into ``frontend/src/lib/model-results/`` with a ``fem_`` prefix, so the
Next.js API routes can serve REAL results when the Python backend is
offline (e.g. Vercel). Legacy analytical-dataset JSONs are never touched.

Pure stdlib -- runs on the Windows host or inside any container:

    python scripts/sync_frontend_model_results.py
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
DEST = REPO / "frontend" / "src" / "lib" / "model-results"

# source (relative to repo root) -> destination filename (fem_ prefix keeps
# the legacy analytical-dataset JSONs intact).
SYNC_MAP: dict[str, str] = {
    "data/models/fem/gp_summary.json": "fem_gp_summary.json",
    "data/models/fem/mlp_summary.json": "fem_mlp_summary.json",
    "data/models/fem/rf_summary.json": "fem_rf_summary.json",
    "data/models/fem/pinn_fem_summary.json": "fem_pinn_summary.json",
    "resultados/ml/comparacao/comparacao_modelos.json": "fem_comparacao_modelos.json",
}

# Synced when the FEM FNO training (data/training/train_fno.py) has finished.
OPTIONAL_SYNC_MAP: dict[str, str] = {
    "data/models/fem/fno_fem_summary.json": "fem_fno_summary.json",
}


def main() -> int:
    DEST.mkdir(parents=True, exist_ok=True)
    synced, missing = [], []

    for rel_src, dst_name in {**SYNC_MAP, **OPTIONAL_SYNC_MAP}.items():
        src = REPO / rel_src
        optional = rel_src in OPTIONAL_SYNC_MAP
        if not src.exists():
            (missing if not optional else synced[:0]).append(rel_src)
            if optional:
                print(f"[sync] opcional ausente (ok): {rel_src}")
            continue
        # sanity: only copy valid JSON, never partial files
        json.loads(src.read_text(encoding="utf-8"))
        shutil.copyfile(src, DEST / dst_name)
        synced.append(f"{rel_src} -> {DEST / dst_name}")
        print(f"[sync] {rel_src} -> frontend/src/lib/model-results/{dst_name}")

    if missing:
        print(f"[sync] ERRO: artefatos obrigatorios ausentes: {missing}", file=sys.stderr)
        return 1
    print(f"[sync] concluido: {len(synced)} arquivos sincronizados.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
