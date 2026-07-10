# -*- coding: utf-8 -*-
"""Acrescenta (merge por 'arquivo', sem apagar entradas existentes) as
figuras de ML ao tcc-assets/renders/manifest.json."""
from __future__ import annotations

import json
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MANIFEST = REPO / "tcc-assets" / "renders" / "manifest.json"

NPZ = ("tcc-assets/renders/_data/ml_render_data.npz (predicoes dos 5 "
       "surrogates no split de teste oficial, seed 42, geradas no container "
       "poro3d-train por tcc/extract_ml_render_data.py)")

ENTRIES = [
    {"arquivo": "ml_comparacao_r2_l2_barras.png",
     "descricao": "Comparacao dos 5 surrogates (GP, MLP, RF, PINN, FNO): "
                  "barras de R2 e de erro L2 relativo global por variavel "
                  "(pressao, uz, von Mises) no teste, com criterio de 10%",
     "dados_origem": "resultados/ml/comparacao/comparacao_modelos.json",
     "publico": "ambos"},
    {"arquivo": "ml_pareto_acuracia_tempo.png",
     "descricao": "Dispersao acuracia (erro L2 agregado) x tempo de "
                  "inferencia por amostra (log-log) com fronteira de Pareto "
                  "(GP) e linha do baseline FEM de 11,98 s/amostra",
     "dados_origem": "resultados/ml/comparacao/comparacao_modelos.json",
     "publico": "ambos"},
    {"arquivo": "ml_classicos_predito_vs_real_escalares.png",
     "descricao": "Predito x real (log-log) dos 3 alvos escalares "
                  "(recalque, pressao maxima, t90) para GP, MLP e RF nas "
                  "75 amostras de teste",
     "dados_origem": NPZ,
     "publico": "ds"},
    {"arquivo": "ml_classicos_predito_vs_real_campos.png",
     "descricao": "Predito x real dos campos (pressao, uz, von Mises) para "
                  "GP, MLP e RF no teste (3 500 pontos amostrados por "
                  "painel, seed 42)",
     "dados_origem": NPZ,
     "publico": "ds"},
    {"arquivo": "ml_fno_predito_vs_real_campos.png",
     "descricao": "FNO 2D: predito x real por variavel no teste, com R2 e "
                  "L2 relativo anotados",
     "dados_origem": NPZ + " + resultados/ml/comparacao/"
                  "comparacao_modelos.json (metricas anotadas)",
     "publico": "ds"},
    {"arquivo": "ml_pinn_predito_vs_real_campos.png",
     "descricao": "PINN (DeepXDE): predito x real por variavel no teste, "
                  "com R2 e L2 relativo anotados",
     "dados_origem": NPZ + " + resultados/ml/comparacao/"
                  "comparacao_modelos.json (metricas anotadas)",
     "publico": "ds"},
    {"arquivo": "ml_fno_perfis_exemplo.png",
     "descricao": "Perfis em z de pressao, uz e von Mises da amostra de "
                  "teste 141 em Tv = 0,08; 0,24; 0,52; 1,00 - FEM (linha) "
                  "x FNO (tracejado com marcadores)",
     "dados_origem": NPZ,
     "publico": "ds"},
    {"arquivo": "ml_fno_curva_treino.png",
     "descricao": "Curva de treino do FNO final: perda L2 relativa media "
                  "de treino e validacao por epoca, melhor epoca 32 "
                  "(early stopping)",
     "dados_origem": "MLflow http://localhost:5000, experimento fno_fem, "
                  "run 0934a06ae1dd4f8a809cba3effd504fb (train_loss/"
                  "val_loss por epoca) via tcc/fetch_mlflow_histories.py",
     "publico": "ds"},
    {"arquivo": "ml_pinn_perdas_dados_fisica.png",
     "descricao": "PINN: perda de dados (MSE), perda fisica (residuo da "
                  "PDE) e MSE de validacao por iteracao Adam (15 000 "
                  "iteracoes, w_PDE = 0,1)",
     "dados_origem": "MLflow http://localhost:5000, experimento "
                  "fem-pinn-deepxde, run dd0d212d798140cfb930f984ab0ba376 "
                  "via tcc/fetch_mlflow_histories.py",
     "publico": "ds"},
    {"arquivo": "ml_uq_incerteza_vs_distancia_campos.png",
     "descricao": "UQ campos: sigma medio por amostra x distancia a borda "
                  "do hipercubo (GP posterior exata e FNO MC Dropout, 3 "
                  "variaveis), com rho de Spearman e valor-p",
     "dados_origem": "resultados/ml/uq/uq_summary.json (per_sample, "
                  "hypothesis_border)",
     "publico": "ds"},
    {"arquivo": "ml_uq_incerteza_vs_distancia_escalares.png",
     "descricao": "UQ escalares: sigma posterior do GP (espaco log10) x "
                  "distancia a borda para recalque, pressao maxima e t90",
     "dados_origem": NPZ + " (gp_sc_sigma via gp_scalars.joblib)",
     "publico": "ds"},
    {"arquivo": "ml_uq_perfis_bandas_gp.png",
     "descricao": "Perfis com bandas +-2 sigma do GP nas amostras de teste "
                  "76 e 275 em Tv = 0,2 e 1,0, com FEM como referencia",
     "dados_origem": NPZ + " (gp_mu_*/gp_sigma_* via posterior exata)",
     "publico": "ds"},
    {"arquivo": "ml_uq_perfis_bandas_fno.png",
     "descricao": "Perfis com bandas +-2 sigma do FNO MC Dropout (50 "
                  "passes, batch fiel ao run oficial) nas amostras de "
                  "teste 76 e 275 em Tv = 0,2 e 1,0",
     "dados_origem": "tcc-assets/renders/_data/ml_bands_extra.npz "
                  "(tcc/extract_ml_bands_extra.py, seed 42) + "
                  "ml_render_data.npz (FEM)",
     "publico": "ds"},
    {"arquivo": "ml_uq_calibracao.png",
     "descricao": "Curvas de calibracao (cobertura empirica x nominal) do "
                  "GP campos, GP escalares e FNO MC Dropout campos",
     "dados_origem": "resultados/ml/uq/uq_summary.json (calibration)",
     "publico": "ds"},
    {"arquivo": "ml_uq_sigma_dentro_fora.png",
     "descricao": "Boxplots do sigma medio por amostra dentro (teste, "
                  "n = 75) x fora (extrapolacao, n = 94) do dominio de "
                  "treino, GP e FNO MC Dropout",
     "dados_origem": "resultados/ml/uq/uq_summary.json (per_sample)",
     "publico": "ds"},
    {"arquivo": "ml_xai_shap_importancia_global.png",
     "descricao": "XAI: importancia global |SHAP| medio por parametro "
                  "(espaco log10 do alvo) para GP, MLP e RF nos 3 alvos "
                  "escalares (KernelSHAP exato, 75 amostras)",
     "dados_origem": "resultados/ml/xai/xai_resumo.json (+ shap_valores"
                  ".npz)",
     "publico": "ds"},
    {"arquivo": "ml_xai_shap_vs_analitico.png",
     "descricao": "XAI: |SHAP| medio do surrogate GP x referencia "
                  "analitica de Biot/Terzaghi (mesmo protocolo SHAP sobre "
                  "as formulas fechadas), por alvo escalar",
     "dados_origem": "resultados/ml/xai/xai_resumo.json + resultados/ml/"
                  "xai/fisica_referencia.json (shap_analytic)",
     "publico": "ds"},
    {"arquivo": "ml_sobol_s1_st_barras.png",
     "descricao": "Sensibilidade de Sobol (Saltelli, 6 144 avaliacoes do "
                  "GP): S1 e ST com IC bootstrap 95% por parametro, para "
                  "recalque, pressao maxima e t90",
     "dados_origem": "resultados/ml/sobol/sobol_indices.json "
                  "(sobol_surrogate)",
     "publico": "ds"},
    {"arquivo": "ml_sobol_tornado.png",
     "descricao": "Tornado dos indices de Sobol: ST (claro) sobreposto por "
                  "S1 (escuro), parametros ordenados por ST em cada alvo",
     "dados_origem": "resultados/ml/sobol/sobol_indices.json "
                  "(sobol_surrogate)",
     "publico": "ds"},
    {"arquivo": "ml_lhs_cobertura_pares.png",
     "descricao": "Matriz de pares dos 500 pontos LHS (log10 k, log10 E, "
                  "nu, alpha, phi) com marcacao do split de teste, "
                  "mostrando a cobertura uniforme do espaco parametrico",
     "dados_origem": "data/training/fem/features.npy + data/training/fem/"
                  "metadata.json (splits)",
     "publico": "ds"},
    {"arquivo": "ml_svd_espectro_campos.png",
     "descricao": "Espectro de valores singulares dos campos do dataset "
                  "(500 amostras normalizadas pelo maximo, grade "
                  "adimensional 50x33): colapso de posto 1-2 "
                  "(sigma2/sigma1 = 4,3e-7 na pressao)",
     "dados_origem": "data/training/fem/training_data.h5 (SVD por "
                  "variavel, calculada em tcc/render_ml_figs.py)",
     "publico": "ds"},
    {"arquivo": "ml_amostra_exemplo_perfis.png",
     "descricao": "Amostra 141 do teste: perfis FEM de pressao, uz e von "
                  "Mises em Tv = 0,08; 0,24; 0,52; 1,00; 2,00 (T = 38,7 s)",
     "dados_origem": "data/training/fem/training_data.h5 (via "
                  "ml_render_data.npz)",
     "publico": "ds"},
    {"arquivo": "ml_erro_vs_distancia_borda.png",
     "descricao": "Erro L2 relativo por amostra x distancia a borda do "
                  "hipercubo, GP x FNO por variavel, com rho de Spearman",
     "dados_origem": NPZ,
     "publico": "ds"},
]


def main() -> None:
    if MANIFEST.exists():
        with open(MANIFEST, encoding="utf-8") as fh:
            man = json.load(fh)
    else:
        man = {"figuras": []}
    figs = man.setdefault("figuras", [])
    by_file = {f.get("arquivo"): i for i, f in enumerate(figs)}
    added, updated = 0, 0
    for e in ENTRIES:
        if e["arquivo"] in by_file:
            figs[by_file[e["arquivo"]]] = e
            updated += 1
        else:
            figs.append(e)
            added += 1
    ml_note = ("tcc/render_ml_figs.py (dados: tcc/extract_ml_render_data.py"
               " + tcc/extract_ml_bands_extra.py no container poro3d-train,"
               " tcc/fetch_mlflow_histories.py)")
    gp = man.get("gerado_por", "")
    if "render_ml_figs" not in gp:
        man["gerado_por"] = (gp + " | " if gp else "") + ml_note
    with open(MANIFEST, "w", encoding="utf-8") as fh:
        json.dump(man, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(f"manifest: +{added} novas, {updated} atualizadas, "
          f"total {len(figs)}")


if __name__ == "__main__":
    main()
