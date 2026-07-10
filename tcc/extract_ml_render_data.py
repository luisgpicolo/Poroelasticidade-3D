# -*- coding: utf-8 -*-
"""Extrai, DENTRO do container poro3d-train, os dados necessarios para as
figuras de ML dos TCCs (re-renders com virgula decimal).

Nao gera figura nenhuma: apenas roda os 5 surrogates no split de teste
oficial (seed 42) e grava NPZ + JSON em tcc-assets/renders/_data/, para o
render acontecer no host com o estilo compartilhado (tcc/plot_style_ptbr.py).

Conteudo gravado (ml_render_data.npz):
  pred_<m>            (75, 50, 33, 3) campos fisicos preditos, m in gp/mlp/rf/pinn/fno
  true_fields         (75, 50, 33, 3) campos FEM (verdade)
  scalars_pred_<m>    (75, 3) escalares fisicos preditos (gp/mlp/rf; ordem target_names)
  scalars_true        (75, 3)
  gp_sigma_<var>      (75, 50, 33) desvio-padrao posterior do GP (unid. fisicas)
  gp_mu_<var>         (75, 50, 33) media posterior do GP
  gp_sc_mu / gp_sc_sigma  (75, 3) posterior do GP escalares (espaco log10)
  fno_mc_mean / fno_mc_std (2, 50, 33, 3) MC-Dropout (50 passes) p/ 2 amostras
  band_sample_rows    indices (no vetor de teste) das 2 amostras das bandas
  d_border            (75,) distancia a borda do hipercubo unitario
  test_indices        (75,) indices globais do split de teste

Execucao (Git Bash no host):
  wsl -d poro3d -u root bash -c 'docker run --rm -v /mnt/d/Projetos/Poroelasticidade-3D:/repo -w /repo poro3d-train python tcc/extract_ml_render_data.py'
"""
from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

REPO = Path("/repo")
for p in (str(REPO / "backend"), str(REPO / "backend" / "solver")):
    if p not in sys.path:
        sys.path.insert(0, p)

import joblib  # noqa: E402

import evaluate_all_models as ev  # noqa: E402
import uq_analysis as uq  # noqa: E402

OUT_DIR = REPO / "tcc-assets" / "renders" / "_data"
OUT_DIR.mkdir(parents=True, exist_ok=True)
MODELS_DIR = REPO / "data" / "models" / "fem"
DATA_DIR = REPO / "data" / "training" / "fem"

N_MC_PASSES = 50


def main() -> None:
    np.random.seed(ev.SEED)
    data = ev.load_dataset(DATA_DIR)
    test = data["splits"]["test"]
    params_test = data["params"][test]
    out: dict[str, np.ndarray] = {}
    meta: dict = {"gerado_em": datetime.now(UTC).isoformat(),
                  "seed": ev.SEED, "n_test": int(len(test)),
                  "script": "tcc/extract_ml_render_data.py"}

    # verdade FEM (mesma ordem de variaveis do evaluate: p, uz, von Mises)
    true = np.stack([data["fields"][v][test] for v in ev.FIELD_VARS], axis=-1)
    out["true_fields"] = true.astype(np.float32)
    out["test_indices"] = test.astype(np.int32)
    out["z_coords"] = data["z_coords"]
    out["t_normalized"] = data["t_normalized"]
    out["sample_t_end"] = np.asarray(
        [data["sample_times"][i, -1] for i in test])

    # distancia a borda do cubo unitario (espaco de amostragem, log10 k/E)
    u = uq.to_unit_cube(params_test, data["param_names"],
                        data["param_bounds"], data["log_scale_params"])
    d = uq.border_distances(u)
    out["d_border"] = d["d_border"]
    out["d_center"] = d["d_center"]

    # ------------------------------------------------------------------ #
    # predicoes de campos dos 5 modelos
    # ------------------------------------------------------------------ #
    for name in ("gp", "mlp", "rf"):
        print(f"[{name}] predicting fields ...", flush=True)
        ad = ev.load_classical(MODELS_DIR, name, data)
        out[f"pred_{name}"] = ad["predict"](params_test).astype(np.float32)

    print("[pinn] predicting fields ...", flush=True)
    pinn = ev.load_pinn(MODELS_DIR, data)
    out["pred_pinn"] = pinn["predict_indices"](test).astype(np.float32)

    print("[fno] predicting fields ...", flush=True)
    fno = ev.load_fno(MODELS_DIR, data)
    out["pred_fno"] = fno["predict_indices"](test).astype(np.float32)

    # ------------------------------------------------------------------ #
    # escalares dos classicos
    # ------------------------------------------------------------------ #
    out["scalars_true"] = np.column_stack(
        [data["scalars"][t][test]
         for t in ("settlement", "max_pressure", "t90")])
    meta["scalar_order"] = ["settlement", "max_pressure", "t90"]
    for name in ("gp", "mlp", "rf"):
        ad = ev.load_classical_scalars(MODELS_DIR, name, data)
        assert list(ad["target_names"]) == meta["scalar_order"], \
            f"{name}: ordem de escalares inesperada {ad['target_names']}"
        out[f"scalars_pred_{name}"] = ad["predict"](params_test)

    # ------------------------------------------------------------------ #
    # posterior do GP (campos + escalares) -- mesmas rotinas do uq_analysis
    # ------------------------------------------------------------------ #
    print("[gp] posterior std (fields) ...", flush=True)
    bundle_fl = joblib.load(MODELS_DIR / "gp_fields.joblib")
    xs = uq.gp_transform_x(params_test, bundle_fl, data)
    mus, sigmas, _ = uq.gp_fields_predict(bundle_fl, xs)
    for v in ev.FIELD_VARS:
        out[f"gp_mu_{v}"] = mus[v].astype(np.float32)
        out[f"gp_sigma_{v}"] = sigmas[v].astype(np.float32)

    bundle_sc = joblib.load(MODELS_DIR / "gp_scalars.joblib")
    xs_sc = uq.gp_transform_x(params_test, bundle_sc, data)
    mu_sc, sig_sc = uq.gp_scalars_predict(bundle_sc, xs_sc)
    out["gp_sc_mu"] = mu_sc
    out["gp_sc_sigma"] = sig_sc
    meta["gp_sc_space"] = "log10(target)"
    meta["gp_sc_order"] = list(bundle_sc["target_names"])

    # ------------------------------------------------------------------ #
    # FNO MC-Dropout: bandas para 2 amostras (interior e proxima da borda)
    # ------------------------------------------------------------------ #
    rows = [int(np.argmax(out["d_border"])), int(np.argmin(out["d_border"]))]
    out["band_sample_rows"] = np.asarray(rows, dtype=np.int32)
    meta["band_samples"] = {
        "interior": {"row": rows[0], "global_index": int(test[rows[0]]),
                     "d_border": float(out["d_border"][rows[0]])},
        "borda": {"row": rows[1], "global_index": int(test[rows[1]]),
                  "d_border": float(out["d_border"][rows[1]])},
    }
    print(f"[fno-mc] MC dropout ({N_MC_PASSES} passes) rows={rows}",
          flush=True)
    mc = uq.load_fno_mc(MODELS_DIR / "fno_fem_mc_dropout.pt")
    sc = mc["scalers"]
    data_uq = {"t_norm": data["t_normalized"], "z": data["z_coords"]}
    x_sel = uq.build_fno_inputs(params_test[rows], data_uq, sc)
    mean_n, std_n = uq.mc_dropout_predict(mc["model"], x_sel, N_MC_PASSES)
    field_mean = np.asarray(sc["field_mean"], dtype=np.float64)
    field_std = np.asarray(sc["field_std"], dtype=np.float64)
    out["fno_mc_mean"] = (mean_n * field_std + field_mean).astype(np.float32)
    out["fno_mc_std"] = (std_n * field_std).astype(np.float32)
    meta["fno_mc_passes"] = N_MC_PASSES

    npz_path = OUT_DIR / "ml_render_data.npz"
    np.savez_compressed(npz_path, **out)
    with open(OUT_DIR / "ml_render_data.meta.json", "w") as fh:
        json.dump(meta, fh, indent=2, ensure_ascii=False)
    print(f"OK -> {npz_path} ({npz_path.stat().st_size/1e6:.1f} MB)")
    print(json.dumps(meta, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
