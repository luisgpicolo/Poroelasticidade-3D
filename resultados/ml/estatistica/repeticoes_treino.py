#!/usr/bin/env python3
"""Variação entre treinamentos dos substitutos clássicos (GP, MLP e RF).

Repete dez vezes o treinamento final dos modelos de CAMPO de
backend/solver/hpo_classical.py, com os hiperparâmetros já selecionados:

  Experimento A  muda só a semente do modelo (random_state = 0..9); mesmos 350
                 cenários de treino.
  Experimento B  muda só o conjunto de treino: em cada semente, 350 cenários são
                 sorteados entre os 425 de treino + validação; random_state = 42.

  Diagnóstico C  só a MLP, nas mesmas repetições de A e de B, com a paciência da
                 parada antecipada em 100 épocas em vez de 30. NÃO é o procedimento
                 publicado: mostra de onde vêm as falhas da MLP em A e B.

O teste é sempre o mesmo (75 cenários) e a referência é sempre o campo MEF
gravado em tcc-assets/renders/_data/ml_render_data.npz.

O HDF5 com os 500 campos MEF não está no repositório. Os campos de TREINO são
por isso regerados pela série de Terzaghi/Biot com os mesmos 50 passos de Euler
implícito. A diferença contra o MEF é medida nos 75 cenários de teste e vai para
o JSON; o script para se ela, ou as entradas, não conferirem.

PINN e FNO não são repetidos (exigem DeepXDE/PyTorch e horas de treino).

Uso, a partir da raiz do repositório:
    pip install numpy scipy scikit-learn==1.9.0
    python resultados/ml/estatistica/repeticoes_treino.py --repo . \
        --saida resultados/ml/estatistica/repeticoes_treino.json
"""
from __future__ import annotations

import argparse
import itertools
import json
import os
import platform
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import scipy
import sklearn
from scipy import stats
from sklearn.decomposition import PCA
from sklearn.ensemble import RandomForestRegressor
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.neural_network import MLPRegressor
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

MODELOS = ("gp", "mlp", "rf")
VARS = ("pressao", "deslocamento", "von_mises")
VARS_REPO = ("pressure", "displacement", "von_mises")
ROTULOS = (*VARS, "agregado")
METRICAS = ("l2_global", "l2_medio_por_cenario", "l2_pior_cenario")
SEMENTE, N_PCA = 42, 8

# Limites e constantes de generate_lhs_dataset.py, generate_fem_dataset.py e material.py
PARAMS = ("k", "E", "nu", "alpha", "phi")
LIMITES = [(1e-15, 1e-12, True), (1e9, 50e9, True), (0.1, 0.4, False),
           (0.5, 1.0, False), (0.05, 0.4, False)]          # (mínimo, máximo, log10?)
P0, H, MU_F, K_F, K_S = 1e6, 1.0, 1e-3, 2.2e9, 36e9
N_T, N_Z, TV_FINAL = 50, 33, 2.0

# Tolerâncias: acima delas o procedimento não vale e o script para
LIMITE_ACEITE_PCT = 10.0      # critério do repositório (ACCEPTANCE): L2 <= 10% por variável
PACIENCIA, PACIENCIA_DIAGNOSTICO = 30, 100     # épocas sem melhora na validação interna da MLP
TOL_ENTRADAS, TOL_PARAM_RECUPERADO, TOL_CAMPOS_PCT = 1e-12, 5e-3, 0.05


# --------------------------------------------------------------------------
# Entradas e partição (cópia das rotinas de generate_lhs_dataset.py)
# --------------------------------------------------------------------------
def hipercubo_latino(n: int, semente: int) -> np.ndarray:
    """latin_hypercube_sampling: a ordem dos sorteios tem de ser esta."""
    rng, s = np.random.default_rng(semente), np.zeros((n, len(LIMITES)))
    for j, (lo, hi, log) in enumerate(LIMITES):
        a, b = (np.log10(lo), np.log10(hi)) if log else (lo, hi)
        perm = rng.permutation(n)
        for i in range(n):
            v = a + (perm[i] + rng.random()) / n * (b - a)
            s[i, j] = 10.0**v if log else v
    return s


def particao(n: int, semente: int) -> dict[str, np.ndarray]:
    """create_split_indices: 70/15/15."""
    q = np.random.default_rng(semente).permutation(n)
    a, b = int(n * 0.70), int(n * 0.70) + int(n * 0.15)
    return {"train": q[:a], "validation": q[a:b], "test": q[b:]}


def constantes(th: np.ndarray) -> dict[str, np.ndarray]:
    """Grandezas derivadas, como em material.py e consolidation_coefficient."""
    k, E, nu, al, phi = th.T
    G = E / (2 * (1 + nu))
    Kv = E * nu / ((1 + nu) * (1 - 2 * nu)) + 2 * G        # módulo edométrico
    M = 1 / (phi / K_F + (al - phi) / K_S)                 # módulo de Biot
    cv = (k / MU_F) / (1 / M + al**2 / Kv)
    return {"G": G, "Kv": Kv, "cv": cv, "al": al, "p0": al * M * P0 / (Kv + al**2 * M)}


# --------------------------------------------------------------------------
# Campos: série de Terzaghi/Biot com 50 passos de Euler implícito
# --------------------------------------------------------------------------
_MN = (2 * np.arange(500) + 1) * np.pi / 2
# No modo n, um passo de Euler implícito multiplica a amplitude por 1/(1 + mn² dTv)
_DECAI = (1 + _MN**2 * TV_FINAL / N_T) ** -np.arange(1.0, N_T + 1)[:, None]


def serie_pressao(z):
    """p/p0 em (tempo, z)."""
    return (_DECAI * (2 / _MN)) @ np.sin(np.outer(_MN, np.atleast_1d(z) / H))


def serie_integral(z):
    """Integral de p/p0 entre z e H, em (tempo, z)."""
    return (_DECAI * (2 / _MN**2)) @ np.cos(np.outer(_MN, np.atleast_1d(z) / H)) * H


def deslocamentos_dos_centroides() -> list[float]:
    """Distância vertical, em elementos, do nó aos centroides dos 24 tetraedros
    que o tocam (create_box divide cada hexaedro em 6, em torno da diagonal 0-7)."""
    tets = [(0, 1, 3, 7), (0, 1, 5, 7), (0, 4, 5, 7), (0, 2, 3, 7), (0, 4, 6, 7), (0, 2, 6, 7)]
    r = []
    for dx, dy, dz in itertools.product((-1, 0), repeat=3):      # 8 hexaedros em torno do nó
        local = -dx - 2 * dy - 4 * dz                            # posição do nó no hexaedro
        r += [dz + np.mean([v >> 2 for v in t]) for t in tets if local in t]
    return r


def modos(z: np.ndarray) -> dict[str, np.ndarray]:
    """Funções universais de (Tv, z): iguais em todos os cenários."""
    f = serie_pressao(z)
    f[:, 0] = 0.0                                                # face drenada
    h, desl = H / (N_Z - 1), deslocamentos_dos_centroides()
    # O gerador avalia von Mises constante por célula (DG0) e tira, em cada ponto,
    # a média das células que o contêm: a pressão entra nos centroides delas.
    f_dg0 = np.stack([np.mean([serie_pressao(x)[:, 0] for x in (zi + d * h for d in desl)
                               if 0 < x < H], axis=0) for zi in z], axis=1)
    return {"f": f, "g": serie_integral(z), "f_dg0": f_dg0, "z": z}


def campos(th: np.ndarray, m: dict, dg0: bool = True) -> np.ndarray:
    """Campos (n, 50, 33, 3) na convenção gravada: pressão positiva em compressão
    e uz negativo no recalque.

      p  = p0 f
      uz = -[P0 (H - z) - alpha p0 g] / Kv
      vM = (2 G / Kv) |P0 - alpha p0 f|   (eps_xx = eps_yy = 0 => vM = 2 G |eps_zz|)
    """
    c = {k: v[:, None, None] for k, v in constantes(th).items()}
    p = c["p0"] * m["f"]
    uz = -(P0 * (H - m["z"]) - c["al"] * c["p0"] * m["g"]) / c["Kv"]
    vm = 2 * c["G"] / c["Kv"] * np.abs(P0 - c["al"] * c["p0"] * (m["f_dg0"] if dg0 else serie_pressao(m["z"])))
    return np.stack([p, uz, vm], axis=-1)


def recupera_parametros(Y: np.ndarray, t_final: np.ndarray, m: dict) -> np.ndarray:
    """Inverte os campos MEF e o tempo final para (k, E, nu, alpha, phi).

    O npz não guarda as entradas; esta é a conferência individual delas."""
    n = len(Y)
    p0 = (Y[..., 0] * m["f"]).sum((1, 2)) / (m["f"] ** 2).sum()
    A = np.column_stack([np.tile(H - m["z"], N_T), -m["g"].ravel()])
    a, b = np.linalg.lstsq(A, -Y[..., 1].reshape(n, -1).T, rcond=None)[0]
    Kv = P0 / a
    al = b * Kv / p0
    A = np.column_stack([np.ones(N_T * N_Z), -m["f_dg0"].ravel()])
    G = np.linalg.lstsq(A, Y[..., 2].reshape(n, -1).T, rcond=None)[0][0] / P0 * Kv / 2
    nu = (1 - 2 * G / Kv) / (2 - 2 * G / Kv)
    M = p0 * Kv / (al * P0 - al**2 * p0)
    phi = (1 / M - al / K_S) / (1 / K_F - 1 / K_S)
    k = TV_FINAL * H**2 / t_final * MU_F * (1 / M + al**2 / Kv)
    return np.column_stack([k, 2 * G * (1 + nu), nu, al, phi])


# --------------------------------------------------------------------------
# Modelos (mesmos construtores de hpo_classical.py: build_gp, build_mlp, build_rf)
# --------------------------------------------------------------------------
def constroi(nome: str, hp: dict, semente: int, n_jobs: int, paciencia: int = PACIENCIA):
    if nome == "gp":
        ls = np.full(5, hp["length_scale_init"]) if hp["anisotropic"] else hp["length_scale_init"]
        nucleo = (ConstantKernel(1.0, (1e-3, 1e3))
                  * Matern(length_scale=ls, length_scale_bounds=(1e-3, 1e3), nu=2.5)
                  + WhiteKernel(noise_level=hp["noise_init"], noise_level_bounds=(1e-12, 1e1)))
        # random_state só define os pontos de partida dos reinícios do otimizador
        return GaussianProcessRegressor(kernel=nucleo, alpha=hp["alpha"], normalize_y=False,
                                        n_restarts_optimizer=hp["n_restarts"], random_state=semente)
    if nome == "mlp":
        # random_state define pesos iniciais, lotes e os 15% separados para a parada antecipada
        return MLPRegressor(hidden_layer_sizes=tuple(int(q) for q in hp["hidden"].split("-")),
                            activation=hp["activation"], solver="adam", alpha=hp["alpha_l2"],
                            batch_size=hp["batch_size"], learning_rate_init=hp["learning_rate_init"],
                            max_iter=4000, early_stopping=True, validation_fraction=0.15,
                            n_iter_no_change=paciencia, random_state=semente)
    mf = hp["max_features"]
    return RandomForestRegressor(n_estimators=hp["n_estimators"], max_depth=hp["max_depth"],
                                 min_samples_leaf=hp["min_samples_leaf"],
                                 max_features=mf if mf == "sqrt" else float(mf),
                                 random_state=semente, n_jobs=n_jobs)


def prepara(th, F, treino, validacao, teste) -> dict:
    """build_context: log10 em k e E, padronização e PCA ajustadas só no treino."""
    # ordem das colunas usada no treinamento: k, E, alpha, phi, nu
    X = np.column_stack([np.log10(th[:, 0]), np.log10(th[:, 1]), th[:, 3], th[:, 4], th[:, 2]])
    esc = StandardScaler().fit(X[treino])
    ctx = {"x_tr": esc.transform(X[treino]), "x_te": esc.transform(X[teste]),
           "x_va": esc.transform(X[validacao]), "va": validacao, "pca": [], "coef": [], "escala": []}
    for j in range(3):
        plano = F[treino, :, :, j].reshape(len(treino), -1)
        pca = PCA(n_components=N_PCA, svd_solver="full", random_state=SEMENTE).fit(plano)
        c = pca.transform(plano)
        ctx["pca"].append(pca)
        ctx["escala"].append(float(c[:, 0].std()))
        ctx["coef"].append(c / ctx["escala"][j])
    return ctx


def treina_e_preve(nome, hp, ctx, semente, n_jobs, paciencia=PACIENCIA):
    """fit_field_models + predict_fields_flat: um regressor por variável.

    Devolve as previsões no teste e na validação, o tempo e dados do ajuste."""
    P, V, info, seg = [], [], [], 0.0
    for j in range(3):
        est = constroi(nome, hp, semente, n_jobs, paciencia)
        with warnings.catch_warnings(record=True) as avisos:
            warnings.simplefilter("always")
            t0 = time.perf_counter()
            est.fit(ctx["x_tr"], ctx["coef"][j])
            seg += time.perf_counter() - t0
        for destino, x in ((P, ctx["x_te"]), (V, ctx["x_va"])):
            destino.append(ctx["pca"][j].inverse_transform(est.predict(x) * ctx["escala"][j]))
        d = {"avisos": sorted({a.category.__name__ for a in avisos})}
        if nome == "gp":
            d |= {"nucleo": str(est.kernel_), "log_verossimilhanca": float(est.log_marginal_likelihood_value_)}
        elif nome == "mlp":
            d |= {"epocas": int(est.n_iter_), "perda_final": float(est.loss_),
                  "r2_da_parada_antecipada": float(est.best_validation_score_)}
        info.append(d)
    P, V = (np.stack(q, -1).reshape(-1, N_T, N_Z, 3) for q in (P, V))
    return P, V, seg, dict(zip(VARS, info))


# --------------------------------------------------------------------------
# Métricas (as de evaluate_all_models.py, em %)
# --------------------------------------------------------------------------
def erro_global(A, R):
    return 100 * np.sqrt(((A - R) ** 2).sum((0, 1, 2)) / (R**2).sum((0, 1, 2)))


def avalia(A: np.ndarray, R: np.ndarray, indices: np.ndarray) -> dict:
    """Agregado = média simples das três variáveis (no L2 global e em cada cenário)."""
    g = erro_global(A, R)
    c = 100 * np.sqrt(((A - R) ** 2).sum((1, 2)) / (R**2).sum((1, 2)))
    c = np.column_stack([c, c.mean(1)])
    return {"l2_global": dict(zip(ROTULOS, [*g, g.mean()])),
            "l2_medio_por_cenario": dict(zip(ROTULOS, c.mean(0))),
            "l2_pior_cenario": dict(zip(ROTULOS, c.max(0))),
            "indice_do_pior_cenario": dict(zip(ROTULOS, indices[c.argmax(0)]))}


def descreve(x) -> dict:
    x = np.asarray(x, float)
    return {"media": x.mean(), "desvio_padrao": x.std(ddof=1), "mediana": np.median(x), "minimo": x.min(), "maximo": x.max()}


def compara_modelos(reps: dict) -> dict:
    """Ordem dos modelos e testes pareados pelas dez repetições."""
    r = {}
    for met in METRICAS:
        r[met] = {}
        for v in ROTULOS:
            x = {m: np.array([q[met][v] for q in reps[m]]) for m in MODELOS}
            n = len(x["gp"])
            d = {"n": n, "repeticoes_com_gp<mlp<rf": int(((x["gp"] < x["mlp"]) & (x["mlp"] < x["rf"])).sum()),
                 "repeticoes_com_gp<mlp": int((x["gp"] < x["mlp"]).sum()),
                 "repeticoes_com_mlp<rf": int((x["mlp"] < x["rf"]).sum()),
                 "faixas_disjuntas_gp_mlp": bool(x["gp"].max() < x["mlp"].min()),
                 "faixas_disjuntas_mlp_rf": bool(x["mlp"].max() < x["rf"].min())}
            for a, b in (("gp", "mlp"), ("mlp", "rf")):
                dif = x[b] - x[a]
                t, w = stats.ttest_rel(x[b], x[a]), stats.wilcoxon(x[b], x[a])
                ic = t.confidence_interval(0.95)
                d[f"{b}-{a}"] = {"diferenca_media_pp": dif.mean(), "ic95_t_pp": [ic.low, ic.high],
                                 "t": t.statistic, "p_t_pareado": t.pvalue,
                                 "W": w.statistic, "p_wilcoxon": w.pvalue}
            r[met][v] = d
    return r


def resume(lista: list) -> dict:
    """Resumo das repetições de um modelo.

    O resumo sem as repetições reprovadas foi definido depois de ver os dados: só
    acompanha o resumo completo, nunca o substitui."""
    ok = [q for q in lista if max(q["l2_global"][v] for v in VARS) <= LIMITE_ACEITE_PCT]
    return {**{k: {v: descreve([q[k][v] for q in lista]) for v in ROTULOS} for k in METRICAS},
            "sem_as_reprovadas": {"n": len(ok), **{k: {v: descreve([q[k][v] for q in ok]) for v in ROTULOS}
                                                   for k in METRICAS}},
            "tempo_treino_s": descreve([q["tempo_treino_s"] for q in lista]),
            f"sementes_com_l2_global_acima_de_{LIMITE_ACEITE_PCT:g}pct": {
                v: [q["semente"] for q in lista if q["l2_global"][v] > LIMITE_ACEITE_PCT] for v in VARS}}


def limpa(o):
    """numpy -> python para o JSON."""
    if isinstance(o, dict):
        return {str(k): limpa(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [limpa(v) for v in o]
    if isinstance(o, np.ndarray):
        return limpa(o.tolist())
    return o.item() if isinstance(o, np.generic) else o


# --------------------------------------------------------------------------
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", type=Path, default=Path("."), help="raiz do repositório")
    ap.add_argument("--saida", type=Path, default=Path("repeticoes_treino.json"))
    ap.add_argument("--repeticoes", type=int, default=10)
    ap.add_argument("--threads", type=int, default=6, help="limite de núcleos (BLAS e RF)")
    arg = ap.parse_args()
    if arg.repeticoes < 2:
        ap.error("--repeticoes precisa ser 2 ou mais: o resumo usa desvio-padrão amostral")
    threadpool_limits(arg.threads)

    def le(rel):
        return json.loads((arg.repo / rel).read_text(encoding="utf-8"))

    D = np.load(arg.repo / "tcc-assets/renders/_data/ml_render_data.npz")
    META = le("data/training/fem/metadata.json")
    SUM = {m: le(f"data/models/fem/{m}_summary.json") for m in MODELOS}
    HP = {m: SUM[m]["hpo"]["best_fields"]["params"] for m in MODELOS}
    Y = D["true_fields"].astype(np.float64)                     # MEF do teste (75, 50, 33, 3)

    # ---- 1) entradas e partição ------------------------------------------
    TH, PART = hipercubo_latino(500, SEMENTE), particao(500, SEMENTE)
    tr, te = PART["train"], PART["test"]
    U = np.column_stack([(np.log10(TH[:, j]) - np.log10(a)) / (np.log10(b) - np.log10(a)) if lg
                         else (TH[:, j] - a) / (b - a) for j, (a, b, lg) in enumerate(LIMITES)])
    t_fim = TV_FINAL * H**2 / constantes(TH)["cv"]
    m = modos(D["z_coords"])
    rec = recupera_parametros(Y, D["sample_t_end"], m)
    dif_par = np.abs(rec / TH[te] - 1).max(0)
    conf = {
        "nota": "o npz não guarda as cinco entradas; guarda t_final e as distâncias no cubo unitário, que "
                "dependem das cinco, e os campos, de onde cada entrada é recuperada por inversão",
        "particao_igual_ao_metadata": {k: bool(np.array_equal(PART[k], META["splits"][k])) for k in PART},
        "indices_de_teste_iguais_ao_npz": bool(np.array_equal(te, D["test_indices"])),
        "dif_relativa_max_t_final_75": np.abs(t_fim[te] / D["sample_t_end"] - 1).max(),
        "dif_absoluta_max_distancia_a_borda_75": np.abs(np.minimum(U, 1 - U).min(1)[te] - D["d_border"]).max(),
        "dif_absoluta_max_distancia_ao_centro_75": np.abs(np.linalg.norm(U - 0.5, axis=1)[te] - D["d_center"]).max(),
        "dif_relativa_max_parametro_recuperado_do_mef_75": dict(zip(PARAMS, dif_par)),
        "faixa_t_final_500_s": [t_fim.min(), t_fim.max()],
        "faixa_t_final_500_metadata_s": META["time_integration"]["sample_t_end_range_s"]}
    ok = (all(conf["particao_igual_ao_metadata"].values()) and conf["indices_de_teste_iguais_ao_npz"]
          and conf["dif_relativa_max_t_final_75"] < TOL_ENTRADAS
          and conf["dif_absoluta_max_distancia_a_borda_75"] < TOL_ENTRADAS
          and conf["dif_absoluta_max_distancia_ao_centro_75"] < TOL_ENTRADAS
          and dif_par.max() < TOL_PARAM_RECUPERADO)
    print("[1] entradas:", json.dumps(limpa(conf), ensure_ascii=False), flush=True)
    if not ok:
        sys.exit("As entradas regeradas não coincidem com as do repositório: nada foi treinado.")

    # ---- 2) campos --------------------------------------------------------
    # o conjunto original foi gravado em float32 e lido em float64
    F = campos(TH, m).astype(np.float32).astype(np.float64)
    comp = avalia(F[te], Y, te)
    sem = erro_global(campos(TH[te], m, dg0=False), Y)
    conf_campos = {"serie_vs_mef_75_pct": comp,
                   "von_mises_avaliado_no_ponto_sem_media_dg0_l2_global_pct": sem[2],
                   "formula_von_mises": "2 G |eps_zz| = (2 G/Kv) |P0 - alpha p|, com p nos centroides dos tetraedros que "
                                        "tocam o ponto e média simples entre eles (DG0, como em run_fem_sample)"}
    print("[2] campos:", json.dumps(limpa(conf_campos), ensure_ascii=False), flush=True)
    if max(comp["l2_global"][v] for v in VARS) > TOL_CAMPOS_PCT:
        sys.exit("Os campos da série não reproduzem o MEF: nada foi treinado.")

    def rodada(ctx, nome, semente, paciencia=PACIENCIA):
        P, V, seg, info = treina_e_preve(nome, HP[nome], ctx, semente, arg.threads, paciencia)
        g = erro_global(V, F[ctx["va"]])          # validação contra a série: o MEF dela não está disponível
        return P, {"semente": semente, **avalia(P, Y, te), "tempo_treino_s": seg, "ajuste": info,
                   "l2_global_validacao_vs_serie": dict(zip(ROTULOS, [*g, g.mean()]))}

    # ---- 3) reprodução do resultado publicado (semente 42) ---------------
    ctx0, verif = prepara(TH, F, tr, PART["validation"], te), {}
    for nome in MODELOS:
        P, r = rodada(ctx0, nome, SEMENTE)
        pub = SUM[nome]["metrics"]["fields"]["test"]["per_variable"]
        chaves = dict(zip(METRICAS, ("rel_l2", "rel_l2_per_sample_mean", "rel_l2_per_sample_max")))
        r["publicado"] = {k: {v: 100 * pub[q][c] for v, q in zip(VARS, VARS_REPO)} for k, c in chaves.items()}
        r["publicado"]["l2_global"]["agregado"] = float(np.mean(list(r["publicado"]["l2_global"].values())))
        r["diferenca_l2_global_pp"] = {v: r["l2_global"][v] - r["publicado"]["l2_global"][v] for v in ROTULOS}
        # distância entre as previsões refeitas e as publicadas, ponto a ponto
        r["previsao_refeita_vs_publicada_l2_pct"] = dict(zip(VARS, erro_global(P, D[f"pred_{nome}"].astype(float))))
        if nome == "gp":
            r["nucleo_publicado"] = {v: SUM["gp"]["gp_learned_kernels"][f"field_{q}"] for v, q in zip(VARS, VARS_REPO)}
        verif[nome] = r
        print(f"[3] {nome}", json.dumps(limpa({k: r[k] for k in ("l2_global", "diferenca_l2_global_pp",
              "previsao_refeita_vs_publicada_l2_pct", "tempo_treino_s")})), flush=True)

    # ---- 4) experimentos --------------------------------------------------
    sementes = list(range(arg.repeticoes))
    conjunto = np.concatenate([PART["train"], PART["validation"]])
    perms = [np.random.default_rng(s).permutation(conjunto) for s in sementes]
    sorteios = [q[:len(tr)] for q in perms]
    reps = {e: {nome: [] for nome in MODELOS} for e in "AB"}
    mlp_c = {"A": [], "B": []}
    for s in sementes:
        for e, ctx, sm in (("A", ctx0, s), ("B", prepara(TH, F, sorteios[s], perms[s][len(tr):], te), SEMENTE)):
            for nome in MODELOS:
                r = rodada(ctx, nome, sm)[1]
                r["semente"] = s
                reps[e][nome].append(r)
                print(f"[4] {e} semente={s} {nome} " + " ".join(f"{v}={r['l2_global'][v]:.4f}" for v in ROTULOS)
                      + f" t={r['tempo_treino_s']:.1f}s", flush=True)
            r = rodada(ctx, "mlp", sm, PACIENCIA_DIAGNOSTICO)[1]
            r["semente"] = s
            mlp_c[e].append(r)
            print(f"[4] C{e} semente={s} mlp " + " ".join(f"{v}={r['l2_global'][v]:.4f}" for v in ROTULOS), flush=True)


    comuns = [len(np.intersect1d(a, b)) for a, b in itertools.combinations(sorteios, 2)]
    descr = {"A": "muda random_state do modelo (0..9); treino original de 350 cenários",
             "B": "muda o treino: permutação com default_rng(semente) dos 425 de treino+validação, 350 primeiros; "
                  "padronização e PCA refeitas em cada treino; random_state do modelo = 42"}
    exper = {}
    for e in "AB":
        exper[e] = {"descricao": descr[e], "resumo": {nome: resume(reps[e][nome]) for nome in MODELOS},
                    "comparacao": compara_modelos(reps[e]), "repeticoes": reps[e]}
    exper["B"]["cenarios_em_comum_entre_dois_treinos"] = {"media": np.mean(comuns), "minimo": min(comuns),
                                                          "maximo": max(comuns), "de": len(tr)}
    exper["B"]["cenarios_da_validacao_original_por_treino"] = [
        int(np.isin(x, PART["validation"]).sum()) for x in sorteios]
    exper["B"]["indices_de_treino"] = sorteios

    exper["C_diagnostico_mlp"] = {
        "descricao": "MLP nas mesmas repetições de A e de B, mudando só a paciência da parada antecipada "
                     f"({PACIENCIA} -> {PACIENCIA_DIAGNOSTICO} épocas); não é o procedimento publicado, e o valor "
                     f"{PACIENCIA_DIAGNOSTICO} foi escolhido depois de examinar as falhas das sementes 0 e 2 de A",
        **{e: {"resumo": resume(mlp_c[e]), "comparacao": compara_modelos({**reps[e], "mlp": mlp_c[e]}),
               "repeticoes": mlp_c[e]} for e in "AB"}}

    # desvio dos 8 coeficientes: no treino (série) e no teste (MEF real), relativo ao primeiro
    def espectro(A):
        s = PCA(N_PCA, svd_solver="full").fit(A.reshape(len(A), -1)).singular_values_
        return s / s[0]

    nota_parada = {
        "mecanismo": "com paciência de 30 épocas, algumas sementes encerram o treino do deslocamento num platô da "
                     "validação interna (53 cenários), por volta da época 80 a 110, com a perda de treino ainda em "
                     "queda; o diagnóstico C mede o efeito de aumentar só a paciência",
        "observacao": "o R2 usado na parada é a média simples das 8 saídas e 6 ou 7 delas são arredondamento float32, "
                      "o que o leva à ordem de -1e11 a -1e14 (r2_da_parada_antecipada); não é a causa única: em verificação à "
                      "parte, fora deste script, treinando só nos coeficientes com sinal, 2 de 10 sementes ainda falharam",
        "desvio_relativo_dos_coeficientes": {v: {"serie_treino_350": espectro(F[tr, :, :, j]),
                                                 "mef_teste_75": espectro(Y[..., j]),
                                                 "serie_teste_75": espectro(F[te][..., j])} for j, v in enumerate(VARS)}}

    saida = {
        "meta": {"unidade": "erros em %, tempos em s", "sementes": sementes, "semente_original": SEMENTE,
                 "n_treino": len(tr), "n_teste": len(te), "hiperparametros_de_campo": HP,
                 "desvio_padrao": "amostral (n - 1)", "threads": arg.threads, "nucleos_da_maquina": os.cpu_count(),
                 "versoes": {"python": platform.python_version(), "numpy": np.__version__, "scipy": scipy.__version__,
                             "scikit-learn": sklearn.__version__, "sistema": platform.platform()},
                 "scikit-learn_dos_resultados_publicados":
                     le("resultados/ml/comparacao/comparacao_modelos.json")["modelos"]["gp"]["info"]["sklearn_version"],
                 "ressalvas": [
                     "Campos de treino pela série com 50 passos de Euler implícito, não pelo MEF; a avaliação usa o MEF.",
                     "Hiperparâmetros fixos: a busca (Optuna) não foi repetida, e sua variação não está medida.",
                     "Os hiperparâmetros foram escolhidos com a validação original; em B parte dela entra no treino.",
                     "Em B os treinos se sobrepõem, logo as repetições não são independentes e o desvio-padrão "
                     "subestima o de conjuntos de treino novos; os valores-p são descritivos.",
                     "Em A a semente não cria par natural entre modelos; o pareamento é só por número de ordem.",
                     "O teste é fixo: a variação do conjunto de teste não está incluída.",
                     "Tempos dependem da máquina; não são comparáveis aos publicados.",
                     "Os coeficientes de PCA sem sinal (ruído) da série não são idênticos aos do MEF original; como eles "
                     "influem na parada antecipada da MLP, a frequência de paradas precoces pode diferir no dado original.",
                     "PINN e FNO não foram repetidos (exigem DeepXDE/PyTorch e horas de treino)."]},
        "1_conferencia_entradas": conf, "2_conferencia_campos": conf_campos,
        "3_reproducao_semente_42": verif, "4_experimentos": exper,
        "nota_parada_antecipada": nota_parada}
    arg.saida.write_text(json.dumps(limpa(saida), ensure_ascii=False, indent=1), encoding="utf-8")
    print("gravado em", arg.saida)


if __name__ == "__main__":
    main()
