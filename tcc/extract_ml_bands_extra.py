# -*- coding: utf-8 -*-
"""Complemento do extract_ml_render_data.py: MC-Dropout do FNO (50 passes)
para as amostras de teste globais 76 e 275 (as mesmas da figura original
uq_perfis_bandas_*), gravado em tcc-assets/renders/_data/ml_bands_extra.npz.

Execucao:
  wsl -d poro3d -u root bash -c 'docker run --rm -v /mnt/d/Projetos/Poroelasticidade-3D:/repo -w /repo poro3d-train python tcc/extract_ml_bands_extra.py'
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

REPO = Path("/repo")
for p in (str(REPO / "backend"), str(REPO / "backend" / "solver")):
    if p not in sys.path:
        sys.path.insert(0, p)

import evaluate_all_models as ev  # noqa: E402
import uq_analysis as uq  # noqa: E402

GLOBALS = [76, 275]
N_MC_PASSES = 50


def main() -> None:
    data = ev.load_dataset(REPO / "data/training/fem")
    test = data["splits"]["test"]
    rows = [int(np.where(test == g)[0][0]) for g in GLOBALS]

    # IMPORTANTE: o FNO2dMCDropout tem BatchNorm; em model.train() as
    # estatisticas dependem do LOTE. Para reproduzir exatamente a
    # computacao oficial (uq_analysis.py), o MC Dropout roda sobre o
    # split de teste COMPLETO (75 amostras, batch 16, seed 42) e so
    # depois extraimos as amostras 76 e 275.
    mc = uq.load_fno_mc(REPO / "data/models/fem/fno_fem_mc_dropout.pt")
    sc = mc["scalers"]
    data_uq = {"t_norm": data["t_normalized"], "z": data["z_coords"]}
    x_test = uq.build_fno_inputs(data["params"][test], data_uq, sc)
    mean_all, std_all = uq.mc_dropout_predict(mc["model"], x_test,
                                              N_MC_PASSES)
    mean_n, std_n = mean_all[rows], std_all[rows]
    field_mean = np.asarray(sc["field_mean"], dtype=np.float64)
    field_std = np.asarray(sc["field_std"], dtype=np.float64)

    out = REPO / "tcc-assets/renders/_data/ml_bands_extra.npz"
    np.savez_compressed(
        out,
        global_indices=np.asarray(GLOBALS, dtype=np.int32),
        rows=np.asarray(rows, dtype=np.int32),
        fno_mc_mean=(mean_n * field_std + field_mean).astype(np.float32),
        fno_mc_std=(std_n * field_std).astype(np.float32),
        n_passes=np.int32(N_MC_PASSES),
    )
    print("OK ->", out, "rows:", rows)


if __name__ == "__main__":
    main()
