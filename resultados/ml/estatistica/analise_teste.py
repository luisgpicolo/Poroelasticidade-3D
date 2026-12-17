#!/usr/bin/env python3
"""Análise estatística do conjunto de teste (75 amostras) dos cinco substitutos.

Lê somente arquivos do repositório, sem alterá-los, e grava
analise_teste.json ao lado deste script. Semente fixa: 42.

Uso, de qualquer pasta:
    pip install numpy scipy
    python resultados/ml/estatistica/analise_teste.py

Convenções (iguais às de backend/solver/evaluate_all_models.py)
  L2 global por variável : ||pred - MEF|| / ||MEF|| sobre o tensor 75x50x33
  L2 agregado            : média simples dos três L2 globais
  L2 por amostra         : o mesmo quociente calculado em cada amostra; o
                           "agregado por amostra" é a média das três variáveis
"""
from __future__ import annotations

import itertools
import json
import re
from pathlib import Path

import numpy as np
from scipy import stats

# --------------------------------------------------------------------------
# Caminhos e constantes
# --------------------------------------------------------------------------
AQUI = Path(__file__).resolve().parent
REPO = AQUI.parents[2]                              # raiz do repositório
SEED, B = 42, 10_000
MODELOS = ("gp", "mlp", "pinn", "fno", "rf")        # ordem publicada na Tabela 7
VARS = ("pressao", "deslocamento", "von_mises")
VARS_REPO = ("pressure", "displacement", "von_mises")
P0, H, MU_F, K_F, K_S, TV_FINAL = 1e6, 1.0, 1e-3, 2.2e9, 36e9, 2.0
PARAMS = ("log10_k", "log10_E", "nu", "alpha", "phi")
BOUNDS = [(1e-15, 1e-12, True), (1e9, 50e9, True), (0.1, 0.4, False),
          (0.5, 1.0, False), (0.05, 0.4, False)]


def le_json(rel):
    return json.loads((REPO / rel).read_text(encoding="utf-8"))


def limpa(o):
    """Converte numpy -> python e arredonda a 7 algarismos para o JSON."""
    if isinstance(o, dict):
        return {str(k): limpa(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [limpa(v) for v in o]
    if isinstance(o, np.ndarray):
        return limpa(o.tolist())
    if isinstance(o, (bool, np.bool_)):
        return bool(o)
    if isinstance(o, (int, np.integer)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        return float(f"{o:.7g}") if np.isfinite(o) else None
    return o


def ic95(x, axis=0):
    """Intervalo percentil de 95%."""
    q = np.percentile(x, [2.5, 97.5], axis=axis)
    return [q[0], q[1]]


def holm(p):
    """Valores-p ajustados por Holm."""
    p = np.asarray(p, float)
    ordem, adj, corr = np.argsort(p), np.empty(p.size), 0.0
    for i, j in enumerate(ordem):
        corr = max(corr, (p.size - i) * p[j])
        adj[j] = min(1.0, corr)
    return adj


# --------------------------------------------------------------------------
# Dados
# --------------------------------------------------------------------------
D = np.load(REPO / "tcc-assets/renders/_data/ml_render_data.npz")
COMP = le_json("resultados/ml/comparacao/comparacao_modelos.json")
UQ = le_json("resultados/ml/uq/uq_summary.json")
META = le_json("data/training/fem/metadata.json")
SUM = {m: le_json(f"data/models/fem/{f}_summary.json") for m, f in
       dict(gp="gp", mlp="mlp", rf="rf", pinn="pinn_fem", fno="fno_fem").items()}

Y = D["true_fields"].astype(np.float64)                   # (75, 50, 33, 3)
P = {m: D[f"pred_{m}"].astype(np.float64) for m in MODELOS}
IDX, Z, TN = D["test_indices"], D["z_coords"], D["t_normalized"]
TV, N = TV_FINAL * TN, Y.shape[0]
D_BORDA = D["d_border"]


def lhs(n, bounds, seed=42):
    """Cópia de generate_lhs_dataset.latin_hypercube_sampling (mesma ordem de
    sorteio): regenera os 500 pontos, pois o HDF5 não está no repositório."""
    rng, s = np.random.default_rng(seed), np.zeros((n, len(bounds)))
    for j, (lo, hi, lg) in enumerate(bounds):
        a, b = (np.log10(lo), np.log10(hi)) if lg else (lo, hi)
        perm = rng.permutation(n)
        for i in range(n):
            v = a + (perm[i] + rng.random()) / n * (b - a)
            s[i, j] = 10.0**v if lg else v
    return s


TODOS = lhs(500, BOUNDS)
TH = TODOS[IDX]                                            # parâmetros do teste


def derivados(th):
    """cv, p0 não drenado e módulos: fórmulas de material.py."""
    k, E, nu, al, ph = th.T
    lam, G = E * nu / ((1 + nu) * (1 - 2 * nu)), E / (2 * (1 + nu))
    Kv, M = lam + 2 * G, 1 / (ph / K_F + (al - ph) / K_S)
    cv = (k / MU_F) / (1 / M + al**2 / Kv)
    return dict(G=G, Kv=Kv, M=M, cv=cv, p0=al * M * P0 / (Kv + al**2 * M), al=al)


DER = derivados(TH)
U = np.stack([(np.log10(TH[:, j]) - np.log10(b[0])) / (np.log10(b[1]) - np.log10(b[0]))
              if b[2] else (TH[:, j] - b[0]) / (b[1] - b[0])
              for j, b in enumerate(BOUNDS)], axis=1)      # cubo unitário
X = np.column_stack([np.log10(TH[:, 0]), np.log10(TH[:, 1]), TH[:, 2:]])
T_FIM_500 = TV_FINAL / derivados(TODOS)["cv"]

out: dict = {"meta": {
    "script": "work/stats/analise_teste.py", "semente": SEED, "reamostragens": B,
    "modelos": MODELOS, "variaveis": VARS, "n_teste": N,
    "parametros_do_teste": {
        "origem": "hipercubo latino regenerado com semente 42 (o HDF5 não está no repositório)",
        "erro_max_relativo_t_final_vs_npz": np.max(np.abs(2 / DER["cv"] / D["sample_t_end"] - 1)),
        "erro_max_absoluto_distancia_borda_vs_npz": np.max(np.abs(np.minimum(U, 1 - U).min(1) - D_BORDA)),
        "faixa_t_final_500_amostras_s": [T_FIM_500.min(), T_FIM_500.max()],
        "faixa_t_final_metadata_s": META["time_integration"]["sample_t_end_range_s"],
        "indices_teste_iguais_metadata": bool(np.array_equal(IDX, META["splits"]["test"])),
    },
    "unidades": "erros relativos em porcentagem (%), salvo indicação"}}

# --------------------------------------------------------------------------
# 0) Reprodução dos números publicados
# --------------------------------------------------------------------------
SSE = np.stack([((P[m] - Y) ** 2).sum((1, 2)) for m in MODELOS])   # (5, 75, 3)
SST = (Y**2).sum((1, 2))                                           # (75, 3)
L2G = np.sqrt(SSE.sum(1) / SST.sum(0)) * 100                       # (5, 3)
L2A = np.sqrt(SSE / SST) * 100                                     # (5, 75, 3) por amostra
AGA = L2A.mean(2)                                                  # (5, 75) agregado por amostra

rep = {}
for i, m in enumerate(MODELOS):
    pub = COMP["modelos"][m]["fields_test"]
    r = {}
    for j, v in enumerate(VARS):
        q, e, t = pub["per_variable"][VARS_REPO[j]], P[m][..., j] - Y[..., j], Y[..., j]
        r[v] = {"l2_global": L2G[i, j], "publicado": 100 * q["rel_l2"],
                "diferenca_pp": L2G[i, j] - 100 * q["rel_l2"],
                "l2_medio_por_amostra": L2A[i, :, j].mean(), "publicado_medio": 100 * q["rel_l2_mean"],
                "l2_maximo_por_amostra": L2A[i, :, j].max(), "publicado_maximo": 100 * q["rel_l2_max"],
                "r2": 1 - (e**2).sum() / ((t - t.mean()) ** 2).sum(), "r2_publicado": q["r2"],
                "mae": np.abs(e).mean(), "mae_publicado": q["mae"],
                "rmse": np.sqrt((e**2).mean()), "rmse_publicado": q["rmse"]}
    r["agregado"] = {"l2_global": L2G[i].mean(), "publicado": 100 * pub["aggregate"]["rel_l2"],
                     "diferenca_pp": L2G[i].mean() - 100 * pub["aggregate"]["rel_l2"],
                     "l2_medio_por_amostra": AGA[i].mean(),
                     "publicado_medio": 100 * pub["aggregate"]["rel_l2_mean"]}
    rep[m] = r
out["0_reproducao"] = {
    "definicao": "agregado = média não ponderada dos três L2 globais (norma sobre o tensor de teste)",
    "fonte": "backend/solver/evaluate_all_models.py: regression_metrics, evaluate_fields",
    "diferenca_maxima_pp": max(abs(rep[m][v]["diferenca_pp"]) for m in MODELOS for v in (*VARS, "agregado")),
    "modelos": rep,
    "ordem_por_metrica": {
        "agregado_global": [MODELOS[i] for i in np.argsort(L2G.mean(1))],
        "agregado_medio_por_amostra": [MODELOS[i] for i in np.argsort(AGA.mean(1))],
        "agregado_mediano_por_amostra": [MODELOS[i] for i in np.argsort(np.median(AGA, 1))],
        **{f"global_{v}": [MODELOS[i] for i in np.argsort(L2G[:, j])] for j, v in enumerate(VARS)},
        **{f"medio_por_amostra_{v}": [MODELOS[i] for i in np.argsort(L2A[:, :, j].mean(1))]
           for j, v in enumerate(VARS)}}}

# --------------------------------------------------------------------------
# 1) Bootstrap pareado, Friedman e Wilcoxon-Holm
# --------------------------------------------------------------------------
rng = np.random.default_rng(SEED)
CONT = np.stack([np.bincount(rng.integers(0, N, N), minlength=N) for _ in range(B)]).astype(float)
bG = np.sqrt(np.einsum("bn,mnv->bmv", CONT, SSE, optimize=True) / (CONT @ SST)[:, None, :]) * 100   # (B,5,3)
bM = np.einsum("bn,mnv->bmv", CONT, L2A, optimize=True) / N    # média por amostra
bG = np.concatenate([bG, bG.mean(2, keepdims=True)], 2)        # coluna 3 = agregado
bM = np.concatenate([bM, bM.mean(2, keepdims=True)], 2)
ROT = (*VARS, "agregado")
ptG = np.column_stack([L2G, L2G.mean(1)])
ptM = np.column_stack([L2A.mean(1), AGA.mean(1)])


def bloco_boot(bt, pt):
    r = {"ic95": {m: {v: {"estimativa": pt[i, j], "ic95": ic95(bt[:, i, j])} for j, v in enumerate(ROT)}
                  for i, m in enumerate(MODELOS)},
         "diferencas_pareadas": {}, "ordenacoes": {}}
    for a, b in itertools.combinations(range(5), 2):
        r["diferencas_pareadas"][f"{MODELOS[b]}-{MODELOS[a]}"] = {
            v: {"diferenca_pp": pt[b, j] - pt[a, j], "ic95": ic95(bt[:, b, j] - bt[:, a, j]),
                "freq_segundo_pior": float((bt[:, b, j] > bt[:, a, j]).mean())} for j, v in enumerate(ROT)}
    ordens = np.argsort(bt, axis=1)                             # (B, posição, variável)
    for j, v in enumerate(ROT):
        u, c = np.unique(ordens[:, :, j], axis=0, return_counts=True)
        r["ordenacoes"][v] = [{"ordem": " < ".join(MODELOS[q] for q in u[x]), "freq": c[x] / B}
                              for x in np.argsort(-c)]
    publ = (ordens == np.arange(5)[None, :, None]).all(1)
    r["freq_ordem_publicada"] = {v: publ[:, j].mean() for j, v in enumerate(ROT)}
    r["freq_ordem_publicada_nas_tres_variaveis_ao_mesmo_tempo"] = publ[:, :3].all(1).mean()
    r["freq_mesma_ordem_qualquer_nas_tres_variaveis"] = (ordens[:, :, :3] == ordens[:, :, :1]).all((1, 2)).mean()
    return r


def testes(E):
    """Friedman e os dez Wilcoxon bilaterais pareados (Holm) sobre (5, 75)."""
    fr = stats.friedmanchisquare(*E)
    postos = stats.rankdata(E, axis=0).mean(1)
    pares = list(itertools.combinations(range(5), 2))
    w = [stats.wilcoxon(E[b], E[a]) for a, b in pares]
    adj = holm([x.pvalue for x in w])
    return {"friedman": {"qui2": fr.statistic, "gl": 4, "p": fr.pvalue,
                         "kendall_W": fr.statistic / (N * 4)},
            "posto_medio": dict(zip(MODELOS, postos)),
            "wilcoxon_holm": {f"{MODELOS[b]}-{MODELOS[a]}": {
                "W": x.statistic, "p": x.pvalue, "p_holm": q, "significativo_5pct": q < 0.05,
                "mediana_diferenca_pp": np.median(E[b] - E[a]),
                "pct_amostras_segundo_pior": 100 * np.mean(E[b] > E[a])}
                for (a, b), x, q in zip(pares, w, adj)}}


out["1_bootstrap"] = {
    "nota": "reamostra as 75 amostras de teste com os mesmos índices para todos os modelos; mede a "
            "variação devida ao conjunto de teste, não a do retreinamento (há um treino por modelo)",
    "l2_global": bloco_boot(bG, ptG), "l2_medio_por_amostra": bloco_boot(bM, ptM),
    "testes_por_amostra": {"agregado": testes(AGA), **{v: testes(L2A[:, :, j]) for j, v in enumerate(VARS)}}}

# --------------------------------------------------------------------------
# 2) Distribuição do erro por amostra, vencedores, piores casos, Spearman
# --------------------------------------------------------------------------


def resumo(e):
    return {"media": e.mean(), "mediana": np.median(e), "p90": np.percentile(e, 90), "p95": np.percentile(e, 95),
            "maximo": e.max(), **{f"pct_abaixo_{c}pct": 100 * np.mean(e < c) for c in (1, 2, 5, 10)}}


COV = {p: X[:, j] for j, p in enumerate(PARAMS)}
COV.update(distancia_borda=D_BORDA, distancia_centro=D["d_center"],
           amplitude_pressao_p0=DER["p0"], amplitude_recalque=np.abs(Y[..., 1]).max((1, 2)))


def desc(n):
    return {"linha": int(n), "indice_500": int(IDX[n]), "k_m2": TH[n, 0], "E_GPa": TH[n, 1] / 1e9, "nu": TH[n, 2],
            "alpha": TH[n, 3], "phi": TH[n, 4], "distancia_borda": D_BORDA[n],
            "parametro_mais_perto_da_borda": PARAMS[np.argmin(np.minimum(U[n], 1 - U[n]))],
            "p0_kPa": DER["p0"][n] / 1e3, "recalque_max_um": np.abs(Y[n, ..., 1]).max() * 1e6}


r2 = {"por_modelo": {}, "melhor_em": {}, "pior_em": {}}
for i, m in enumerate(MODELOS):
    r = {"distribuicao": {"agregado": resumo(AGA[i]), **{v: resumo(L2A[i, :, j]) for j, v in enumerate(VARS)}}}
    r["cinco_piores"] = [{**desc(n), "erro_agregado": AGA[i, n], "erro_por_variavel": dict(zip(VARS, L2A[i, n]))}
                         for n in np.argsort(-AGA[i])[:5]]
    q = np.sort(SSE[i], axis=0)[::-1]
    r["parcela_do_erro_quadratico_nas_5_piores_pct"] = dict(zip(VARS, 100 * q[:5].sum(0) / q.sum(0)))
    med_b = np.median(D_BORDA)
    r["erro_agregado_mediano_por_metade_de_distancia"] = {
        "corte_distancia": med_b, "perto_da_borda": np.median(AGA[i][D_BORDA <= med_b]),
        "longe_da_borda": np.median(AGA[i][D_BORDA > med_b])}
    r["spearman"] = {}
    for nome, e in (("agregado", AGA[i]), *((v, L2A[i, :, j]) for j, v in enumerate(VARS))):
        s = {c: stats.spearmanr(e, x) for c, x in COV.items()}
        adj = holm([s[c].pvalue for c in PARAMS])
        r["spearman"][nome] = {c: {"rho": s[c].statistic, "p": s[c].pvalue} for c in COV}
        for c, a in zip(PARAMS, adj):
            r["spearman"][nome][c]["p_holm_5_parametros"] = a
    r2["por_modelo"][m] = r
for nome, E in (("agregado", AGA), *((v, L2A[:, :, j]) for j, v in enumerate(VARS))):
    r2["melhor_em"][nome] = dict(zip(MODELOS, np.bincount(E.argmin(0), minlength=5)))
    r2["pior_em"][nome] = dict(zip(MODELOS, np.bincount(E.argmax(0), minlength=5)))
r2["erro_por_amostra_agregado"] = {m: AGA[i] for i, m in enumerate(MODELOS)}
r2["parametros_teste"] = {p: X[:, j] for j, p in enumerate(PARAMS)}
r2["distancia_borda"] = D_BORDA
out["2_erro_por_amostra"] = r2

# --------------------------------------------------------------------------
# 3) Erro ao longo do fator tempo e da profundidade
# --------------------------------------------------------------------------
ESC = np.abs(Y).max((1, 2))                                  # (75, 3): amplitude de cada amostra
r3 = {"fator_tempo": TV, "profundidade_z_H": Z,
      "nota": "l2_rel: norma do erro / norma do MEF no corte (perde sentido onde o campo se anula); "
              "reqm_normalizada: raiz do erro quadrático médio dividida pela amplitude máxima de cada amostra",
      "por_modelo": {}}


def corte(num, den):
    """L2 relativo no corte; nulo (None) onde o MEF é identicamente zero."""
    return np.where(den > 1e-12 * den.max(), 100 * np.sqrt(num / np.where(den > 0, den, 1.0)), np.nan)


for m in MODELOS:
    e, r = P[m] - Y, {}
    en = e / ESC[:, None, None, :]
    for j, v in enumerate(VARS):
        e2, y2, n2 = e[..., j] ** 2, Y[..., j] ** 2, en[..., j] ** 2
        r[v] = {"tempo": {"l2_rel": corte(e2.sum((0, 2)), y2.sum((0, 2))),
                          "reqm_normalizada": 100 * np.sqrt(n2.mean((0, 2)))},
                "profundidade": {"l2_rel": corte(e2.sum((0, 1)), y2.sum((0, 1))),
                                 "reqm_normalizada": 100 * np.sqrt(n2.mean((0, 1)))}}
    r["resumo"] = {v: {"tv_do_maior_erro_normalizado": TV[np.argmax(r[v]["tempo"]["reqm_normalizada"])],
                       "z_do_maior_erro_normalizado": Z[np.argmax(r[v]["profundidade"]["reqm_normalizada"])],
                       "pct_erro_quadratico_ate_Tv_0,2": 100 * (e[:, :5, :, j]**2).sum() / (e[..., j]**2).sum(),
                       "pct_erro_quadratico_ate_z_0,125": 100 * (e[:, :, :5, j]**2).sum() / (e[..., j]**2).sum()}
                   for j, v in enumerate(VARS)}
    r3["por_modelo"][m] = r
out["3_tempo_profundidade"] = r3

# --------------------------------------------------------------------------
# 4) Verificações físicas das predições (e do próprio MEF)
# --------------------------------------------------------------------------


def verif(F, tol):
    """Percentual de violação acima de tol x amplitude do MEF na amostra."""
    p, u = F[..., 0] / ESC[:, None, None, 0], F[..., 1] / ESC[:, None, None, 1]
    rec = -u[:, :, 0]                                        # recalque da face carregada (z = 0), > 0
    casos = {"pressao_negativa": -p[:, :, 1:], "pressao_no_topo_drenado": np.abs(p[:, :, 0]),
             "deslocamento_na_base_fixa": np.abs(u[:, :, -1]), "recalque_nao_monotonico": -np.diff(rec, axis=1),
             "pressao_crescente_no_tempo": np.diff(p[:, :, 1:], axis=1),
             "pressao_decrescente_com_profundidade": -np.diff(p, axis=2),
             "deslocamento_de_sinal_invertido": u}
    r = {}
    for nome, x in casos.items():
        f = x.reshape(N, -1) > tol
        pos = np.unravel_index(x.argmax(), x.shape)
        r[nome] = {"pct_avaliacoes": 100 * f.mean(), "pct_amostras": 100 * f.any(1).mean(),
                   "pior_pct_da_escala": 100 * max(0.0, x.max()), "amostra_da_pior": int(IDX[pos[0]]),
                   "Tv_da_pior": TV[pos[1]]}
    return r


out["4_fisica"] = {
    "tolerancias": "0,1% e 1% da amplitude máxima do MEF na amostra; diferenças temporais entre passos vizinhos",
    "nota": "GP, MLP e RF reconstroem os campos por PCA linear: condições homogêneas lineares presentes em todo o treino "
            "(p = 0 em z = 0; u = 0 em z = H) são herdadas pela base e não são mérito do regressor",
    "tol_0,1pct": {k: verif(F, 1e-3) for k, F in {"mef": Y, **P}.items()},
    "tol_1pct": {k: verif(F, 1e-2) for k, F in {"mef": Y, **P}.items()}}
for m in ("pinn", "fno"):
    pz = np.abs(P[m][:, :, 0, 0]) / DER["p0"][:, None] * 100
    out["4_fisica"][f"{m}_pressao_no_topo_pct_p0_por_passo"] = {"media": pz.mean(0), "maximo": pz.max(0),
                                                                "media_geral": pz.mean()}

# --------------------------------------------------------------------------
# 5) MEF do teste contra a solução de Terzaghi/Biot e a questão do sinal
# --------------------------------------------------------------------------
MN = (2 * np.arange(500) + 1) * np.pi / 2
SZ, CZ = np.sin(np.outer(MN, Z / H)), np.cos(np.outer(MN, Z / H))


def solucao(fator):
    """Campos (75, 50, 33, 3) para o decaimento modal fator(t, n).

    Compressão positiva; u > 0 no sentido +z (para dentro do domínio). A
    solução do carregamento trativo é exatamente a oposta (problema linear)."""
    f, g = (fator * (2 / MN)) @ SZ, (fator * (2 / MN**2)) @ CZ
    f[:, 0] = 0.0
    p = DER["p0"][:, None, None] * f
    u = (P0 * (H - Z) - (DER["al"] * DER["p0"])[:, None, None] * H * g) / DER["Kv"][:, None, None]
    vm = (2 * DER["G"] / DER["Kv"])[:, None, None] * np.abs(P0 - DER["al"][:, None, None] * p)
    return np.stack([p, u, vm], -1)


EXATA = solucao(np.exp(-np.outer(TV, MN**2)))
EULER = solucao((1 + MN**2 * TV[0]) ** -np.arange(1.0, 51.0)[:, None])    # mesmos 50 passos de Euler implícito
SINAL = np.array([1.0, -1.0, 1.0])                                  # leva à convenção gravada no conjunto


def compara(A, ref):
    e = np.sqrt(((A - ref) ** 2).sum((1, 2)) / (ref**2).sum((1, 2))) * 100
    g = np.sqrt(((A - ref) ** 2).sum((0, 1, 2)) / (ref**2).sum((0, 1, 2))) * 100
    return {v: {"l2_global": g[j], "media_por_amostra": e[:, j].mean(), "min": e[:, j].min(), "max": e[:, j].max()}
            for j, v in enumerate(VARS)}


ip, iu = Y[:, :, 1:, 0], Y[:, :, :-1, 1]
razao = (Y[..., 1] * EXATA[..., 1]).sum((1, 2)) / (EXATA[..., 1] ** 2).sum((1, 2))


def amplitude(j):
    q = (Y[..., j] * EULER[..., j]).sum((1, 2)) / (EULER[..., j] ** 2).sum((1, 2))
    return [q.min(), q.max()]


out["5_mef_vs_analitico"] = {
    "convencao_gravada": "pressão positiva em compressão; uz bruto do MEF (negativo no recalque)",
    "mef_vs_serie_exata_com_convencao_gravada": compara(Y, EXATA * SINAL),
    "mef_vs_serie_com_mesmos_50_passos_de_euler": compara(Y, EULER * SINAL),
    "euler_vs_exata": compara(EULER, EXATA),
    "mef_vs_exata_sem_trocar_o_sinal_de_uz": compara(Y, EXATA),
    "substitutos_vs_serie_exata": {m: compara(P[m], EXATA * SINAL) for m in MODELOS},
    "sinais_nas_75_amostras": {
        "amostras_com_toda_pressao_interior_positiva": (ip > 0).all((1, 2)).sum(),
        "amostras_com_media_de_pressao_positiva": (ip.mean((1, 2)) > 0).sum(),
        "menor_pressao_interior_sobre_p0": (ip.min((1, 2)) / DER["p0"]).min(),
        "amostras_com_todo_uz_negativo_fora_da_base": (iu < 0).all((1, 2)).sum(),
        "amostras_com_uz_oposto_a_solucao_de_compressao": (razao < 0).sum()},
    "amplitude_mef_sobre_serie_euler_min_max": {"pressao": amplitude(0), "uz": amplitude(1), "von_mises": amplitude(2)},
    "commit_8a9aa9e": {
        "data": "2026-09-05",
        "mudanca": "BiotSolver._neumann_form: traction (0,0,-P0) passou a (0,0,+P0) em z=0 (normal exterior -e_z); "
                   "-P0 era tração mecânica, embora anunciada como compressão",
        "dataset_gerado_em": META["updated_at"],
        "gerador": "generate_fem_dataset.py: to_positive_pressure() troca o sinal só da pressão quando a média interior "
                   "é negativa; uz é gravado bruto",
        "nao_alterado_no_commit": "generate_fem_dataset.py, data/training/fem e data/models/fem",
        "ajustes_de_sinal_removidos_no_commit": "run_terzaghi.apply_sign_convention e trecho equivalente de validate_fem.py",
        "conclusao": "O conjunto foi gerado com a tração de sinal antigo (uz < 0 nas 75 amostras; com +P0 seria > 0 no eixo +z). "
                     "O problema é linear e parte do repouso: trocar o sinal da carga troca o sinal de (u, p) e preserva módulos. "
                     "A pressão já foi invertida pelo gerador, von Mises é invariante e uz difere do resolvedor atual só pelo sinal. "
                     "Métricas relativas, postos, UQ, Sobol e SHAP (que usam |uz|) não mudam."}}
t10 = {}
den = (EXATA[..., 0] ** 2).sum((0, 2))
for k, F in {"mef": Y, **P}.items():                       # pressão contra a série, por instante (Tabela 10)
    num = ((F[..., 0] - EXATA[..., 0]) ** 2).sum((0, 2))
    serie = 100 * np.sqrt(num / den)
    t10[k] = {"agregado": 100 * np.sqrt(num.sum() / den.sum()), "por_passo": serie,
              "minimo": serie.min(), "tv_do_minimo": TV[serie.argmin()]}
out["5_mef_vs_analitico"]["pressao_vs_serie_por_tempo"] = t10

# --------------------------------------------------------------------------
# 6) Sinal de incerteza
# --------------------------------------------------------------------------
hb, cal, ps = UQ["hypothesis_border"]["per_model"], UQ["calibration"], UQ["per_sample"]
r6 = {"razoes_sigma_fora_dentro": {g: {s: hb[g][s]["sigma_ratio_out_in"] for s in hb[g]} for g in hb},
      "spearman_sigma_vs_proximidade_borda": {
          g: {s: {c: hb[g][s][c] for c in ("test_neg_border", "all_neg_border")} for s in hb[g]} for g in hb},
      "cobertura_95": {g: {s: cal[g][s]["0.9500"] for s in cal[g]} for g in ("gp_fields", "gp_scalars", "fno_fields")},
      "veredito_faixas": "campos do GP: 4,59 a 9,73 (4,6-9,7 é a faixa dos CAMPOS); escalares do GP: 3,20 (t90) a 15,20 "
                         "(recalque); as seis saídas juntas: 3,20 a 15,20 (3,2-15,2 vale para TODAS as saídas); "
                         "4,6-15,2 não corresponde a nenhum conjunto: omite o t90"}
boot, r_s = {}, np.random.default_rng(SEED + 1)
for g in ("gp_fields", "fno_mc"):
    for s in VARS_REPO:
        a, b = np.array(ps["sigma_mean_per_sample"][g][s]), np.array(ps["sigma_mean_per_sample_extra"][g][s])
        ia, ib = r_s.integers(0, 75, (B, 75)), r_s.integers(0, 94, (B, 94))
        rho = np.array([stats.spearmanr(a[q], -D_BORDA[q]).statistic for q in ia[:2000]])
        boot[f"{g}.{s}"] = {"razao_medias": b.mean() / a.mean(), "razao_medias_ic95": ic95(b[ib].mean(1) / a[ia].mean(1)),
                            "razao_medianas": np.median(b) / np.median(a),
                            "pct_externos_acima_do_maximo_interno": 100 * np.mean(b > a.max()),
                            "auc_fora_vs_dentro": stats.mannwhitneyu(b, a).statistic / (75 * 94),
                            "rho_teste": stats.spearmanr(a, -D_BORDA).statistic, "rho_teste_ic95": ic95(rho)}
r6["bootstrap_campos"] = boot
NIV = [0.5, 0.6827, 0.8, 0.9, 0.95, 0.9545, 0.99]
QZ = stats.norm.ppf(0.5 + np.array(NIV) / 2)
gpc = {}
for j, (v, s) in enumerate(zip(VARS, VARS_REPO)):
    sg = D[f"gp_sigma_{s}"].astype(float)
    er = np.abs(D[f"gp_mu_{s}"].astype(float) - Y[..., j])
    fat = {"pressao": slice(1, None), "deslocamento": slice(None, -1), "von_mises": slice(None)}[v]
    cob = np.stack([(er <= k * sg).mean((1, 2)) for k in QZ], 1)                      # (75, níveis)
    cob_i = np.stack([(er[..., fat] <= k * sg[..., fat]).mean((1, 2)) for k in QZ], 1)
    gpc[v] = {str(n): {"empirica": cob[:, i].mean(), "ic95_bootstrap_por_amostra": ic95((CONT @ cob[:, i]) / N),
                       "publicada": cal["gp_fields"][s][f"{n:.4f}"], "sem_nos_de_contorno": cob_i[:, i].mean(),
                       "sem_nos_ic95": ic95((CONT @ cob_i[:, i]) / N)} for i, n in enumerate(NIV)}
    k95 = NIV.index(0.95)
    gpc[v]["amostras_com_cobertura_95_abaixo_de_80pct"] = (cob_i[:, k95] < 0.8).sum()
    gpc[v]["amostras_com_cobertura_95_abaixo_de_50pct"] = (cob_i[:, k95] < 0.5).sum()
    sm, ab = sg.mean((1, 2)), np.sqrt((er**2).mean((1, 2)))
    rz = stats.spearmanr(sm, ab)
    gpc[v]["spearman_sigma_vs_reqm"] = {"rho": rz.statistic, "p": rz.pvalue, "ic95": ic95(np.array(
        [stats.spearmanr(sm[i], ab[i]).statistic for i in np.random.default_rng(SEED + 2).integers(0, N, (2000, N))]))}
r6["gp_calibracao_campos"] = gpc
tr, mu, sd = np.log10(D["scalars_true"]), D["gp_sc_mu"], D["gp_sc_sigma"]
gs = {}
for j, (v, s) in enumerate((("recalque", "settlement"), ("pressao_maxima", "max_pressure"), ("t90", "t90"))):
    z = np.abs(tr[:, j] - mu[:, j]) / sd[:, j]
    gs[v] = {}
    for k, n in zip(QZ, NIV):
        c = int((z <= k).sum())
        ci = stats.binomtest(c, N).proportion_ci(0.95, "exact")
        gs[v][str(n)] = {"empirica": c / N, "ic95_clopper_pearson": [ci.low, ci.high],
                         "ic95_bootstrap": ic95((CONT @ (z <= k)) / N), "publicada": cal["gp_scalars"][s][f"{n:.4f}"]}
    rz = stats.spearmanr(sd[:, j], np.abs(tr[:, j] - mu[:, j]))
    gs[v]["spearman_sigma_vs_erro"] = {"rho": rz.statistic, "p": rz.pvalue}
r6["gp_calibracao_escalares"] = gs
r6["fno_mc_cobertura_publicada"] = cal["fno_fields"]
r6["spearman_erro_por_amostra_vs_proximidade_borda"] = {
    m: {v: dict(zip(("rho", "p"), stats.spearmanr(L2A[i, :, j], -D_BORDA))) for j, v in enumerate(VARS)}
    for i, m in enumerate(MODELOS)}
r6["extrapolacao_vs_serie"] = {g: UQ[g]["extrapolation_error_analytic_ref"] for g in ("gp", "fno_mc_dropout")}
out["6_incerteza"] = r6

# --------------------------------------------------------------------------
# 7) Ponto de equilíbrio
# --------------------------------------------------------------------------
# tempos por tentativa de HPO: evidência exportada do MLflow
txt = (REPO / "resultados/ml/mlops/evidencia-mlflow.txt").read_text(encoding="utf-8")
execs = re.findall(r"run_id=(\w+)\s+name='([^']*)'\s+status=(\w+)\s+start=(\S+)[^\n]*\n(.*?)(?=\n  run_id=|\nEXPERIMENTO|\Z)", txt, re.S)
hpo, atual = {}, None
for rid, nome, st, ini, corpo in execs:
    if nome.startswith("hpo_") and not nome.startswith("hpo_trial"):
        atual = rid
        hpo[atual] = []
    elif re.fullmatch(r"trial_\d+", nome) and atual:
        f, o = re.search(r"fit_seconds=([\d.e+-]+)", corpo), re.search(r"val_objective=([\d.e+-]+)", corpo)
        hpo[atual].append((float(f[1]) if f else np.nan, float(o[1]) if o else np.inf))
fno_hpo = {nome: float(re.search(r"train_time_s=([\d.e+-]+)", c)[1]) for _, nome, _, _, c in execs
           if nome.startswith("hpo_trial_") and "train_time_s" in c}
custos = {}
for m in ("gp", "mlp", "rf"):
    ml = SUM[m]["mlflow"]
    c, e = hpo[ml["hpo_fields_run_id"]], hpo[ml["hpo_scalars_run_id"]]
    custos[m] = {"treino_final_s": min(c, key=lambda x: x[1])[0], "hpo_s": sum(x[0] for x in c),
                 "hpo_escalares_s_nao_incluido": sum(x[0] for x in e), "n_tentativas": len(c),
                 "origem_treino": "NÃO registrado no *_summary.json; usa fit_seconds da tentativa vencedora do MLflow "
                                  "(mesma configuração e mesmos dados)",
                 "origem_hpo": "NÃO está no *_summary.json; soma de fit_seconds do estudo de campos (evidencia-mlflow.txt)"}
custos["pinn"] = {"treino_final_s": SUM["pinn"]["final_training"]["train_time_s"],
                  "hpo_s": sum(w["train_time_s"] for w in SUM["pinn"]["weight_search"]), "n_tentativas": 3,
                  "origem_treino": "registrado em pinn_fem_summary.json", "origem_hpo": "registrado em pinn_fem_summary.json (weight_search)"}
custos["fno"] = {"treino_final_s": SUM["fno"]["final_model"]["training"]["train_time_s"], "hpo_s": sum(fno_hpo.values()),
                 "n_tentativas": 16, "n_tentativas_com_tempo_registrado": len(fno_hpo), "hpo_tempos_registrados_s": fno_hpo,
                 "origem_treino": "registrado em fno_fem_summary.json",
                 "origem_hpo": "NÃO está no *_summary.json; soma das 5 tentativas completas (evidencia-mlflow.txt); as 11 podadas "
                               "não têm tempo registrado: LIMITE INFERIOR"}
TMEF = {"adotado_11,98": 11.98, "media_das_500": COMP["baseline_fem"]["media_sample_wall_time_s_h5"]}
r7 = {"formula": "N* = (500 t_MEF + treino + HPO) / (t_MEF - t_inferência)", "t_mef_s": TMEF,
      "conjunto_s": {k: 500 * v for k, v in TMEF.items()},
      "observacoes": ["custo do conjunto = soma dos tempos por simulação; a geração usou 2 processos, logo o tempo de relógio foi menor",
                      "os treinos de 9 jul. 2026 ocorreram em parte simultaneamente na mesma máquina: tempos possivelmente inflados por contenção",
                      "a variante MC Dropout do FNO (1.184,9 s) e os estudos de HPO dos escalares não entram na conta"], "por_modelo": {}}
for m in MODELOS:
    t, c = COMP["modelos"][m]["timing"]["t_per_sample_ms_mean"] / 1e3, custos[m]
    r = {"inferencia_ms": t * 1e3, **c}
    for rot, tf in TMEF.items():
        d = tf - t
        r[f"equilibrio_{rot}"] = {"so_dados": 500 * tf / d, "dados_treino": (500 * tf + c["treino_final_s"]) / d,
                                  "dados_treino_hpo": (500 * tf + c["treino_final_s"] + c["hpo_s"]) / d,
                                  "treino_hpo_se_dados_ja_existem": (c["treino_final_s"] + c["hpo_s"]) / d}
    r7["por_modelo"][m] = r
r7["tempos_inferencia_divergentes_ms"] = {m: {
    "comparacao_media": COMP["modelos"][m]["timing"]["t_per_sample_ms_mean"],
    "comparacao_mediana": COMP["modelos"][m]["timing"]["t_per_sample_ms_median"],
    "comparacao_dp": COMP["modelos"][m]["timing"]["t_per_sample_ms_std"],
    "resumo_do_modelo": (SUM[m]["timing"]["single_sample_ms"]["fields"] if m in ("gp", "mlp", "rf") else
                         SUM[m]["inference"]["t_inference_per_sample_ms_mean"] if m == "pinn" else
                         SUM[m]["final_model"]["inference"]["mean_ms"]),
    "lote_75": SUM[m]["timing"]["batch_per_sample_ms"]["fields"] if m in ("gp", "mlp", "rf") else None} for m in MODELOS}
a, b = (COMP["modelos"][m]["timing"] for m in ("gp", "mlp"))
w = stats.ttest_ind_from_stats(a["t_per_sample_ms_mean"], a["t_per_sample_ms_std"], 50,
                               b["t_per_sample_ms_mean"], b["t_per_sample_ms_std"], 50, equal_var=False)
r7["gp_vs_mlp_tempo_welch"] = {"diferenca_ms": b["t_per_sample_ms_mean"] - a["t_per_sample_ms_mean"], "t": w.statistic, "p": w.pvalue}
out["7_equilibrio"] = r7

# --------------------------------------------------------------------------
# 8) Eficiência de dados
# --------------------------------------------------------------------------
out["8_eficiencia_de_dados"] = {
    "existe_curva_de_aprendizado": False,
    "nota": "Nenhum arquivo do repositório traz erro por tamanho de treino no conjunto MEF; todos os treinos registrados usam "
            "350 amostras. Nada foi estimado."}

# --------------------------------------------------------------------------
# 9) Conferência das tabelas do TCC original contra os JSON
# --------------------------------------------------------------------------
T6 = {  # (R2 truncado, L2 %, MAE, RMSE) por variável, como impresso
    "gp": [("0.9999", 0.45, 227, 777), ("0.9999", 0.15, 6.8e-8, 2.2e-7), ("0.9999", 0.04, 79, 226)],
    "mlp": [("0.9996", 1.64, 1243, 2804), ("0.9996", 1.48, 1.4e-6, 2.2e-6), ("0.9995", 0.55, 2369, 3510)],
    "rf": [("0.9894", 9.04, 6210, 15446), ("0.9934", 6.67, 4.5e-6, 9.9e-6), ("0.9862", 2.93, 11112, 18726)],
    "pinn": [("0.9985", 3.34, 2030, 5706), ("0.9998", 0.99, 5.5e-7, 1.5e-6), ("0.9990", 0.75, 3009, 4817)],
    "fno": [("0.9943", 6.64, 6051, 11355), ("0.9922", 7.26, 5.8e-6, 1.1e-5), ("0.9839", 3.17, 15592, 20236)]}
T7 = {"gp": ("0.9999", 0.21, 2.6, 4559), "mlp": ("0.9996", 1.22, 2.7, 4494), "pinn": ("0.9991", 1.69, 9.5, 1260),
      "fno": ("0.9901", 5.69, 220.8, 54), "rf": ("0.9897", 6.21, 567.3, 21)}
T8 = {"gp": [(0.32, 3.73), (0.10, 0.43), (0.02, 0.17)], "mlp": [(3.08, 15.59), (5.43, 38.57), (0.56, 2.18)],
      "rf": [(9.86, 42.94), (6.35, 28.84), (2.47, 6.82)], "pinn": [(3.43, 3.81), (0.67, 2.14), (0.75, 1.70)],
      "fno": [(9.26, 26.95), (12.11, 64.22), (2.96, 12.72)]}
T9 = {"gp": [("0.9999", 0.01), ("0.9999", 0.45), ("0.9995", 1.89)],
      "mlp": [("0.9995", 1.61), ("0.9993", 1.53), ("0.9864", 10.81)],
      "rf": [("0.9378", 18.75), ("0.9078", 17.90), ("0.7826", 43.34)]}
T10 = {"mef": (5.19, 6.85, 2.80, 6.12, 12.08, 25.60), "gp": (5.28, 6.90, 2.93, 6.25, 12.22, 25.75),
       "mlp": (5.60, 7.06, 3.48, 6.65, 12.54, 26.03), "pinn": (5.38, 6.54, 1.98, 6.74, 14.02, 78.98),
       "fno": (7.67, 9.03, 5.80, 7.47, 11.73, 313.45), "rf": (9.47, 10.88, 8.65, 8.87, 11.95, 23.09)}
T11 = {"0.5000": (.666, .874, .853, .320, .217, .141), "0.8000": (.822, .938, .940, .582, .408, .273),
       "0.9000": (.865, .950, .962, .692, .500, .358), "0.9500": (.889, .957, .977, .764, .570, .432),
       "0.9900": (.929, .971, .991, .864, .695, .548)}
conf = []


def confere(local, tcc, real, casas=2):
    """casas = casas decimais impressas; None = dois algarismos significativos."""
    if isinstance(tcc, str):                                  # R2 truncado na quarta casa
        ok = np.floor(real * 1e4 + 1e-9) / 1e4 == float(tcc)
    elif casas is None:
        ok = float(f"{real:.1e}") == tcc
    else:
        ok = abs(tcc - real) <= 0.5 * 10**-casas * 1.001
    conf.append({"local": local, "tcc": tcc, "arquivo": real, "confere": bool(ok)})


for m in T6:
    for j, v in enumerate(VARS):
        q = COMP["modelos"][m]["fields_test"]["per_variable"][VARS_REPO[j]]
        c = None if j == 1 else 0
        for rot, x, y, k in zip(("R2", "L2", "MAE", "RMSE"), T6[m][j],
                                (q["r2"], 100 * q["rel_l2"], q["mae"], q["rmse"]), (4, 2, c, c)):
            confere(f"Tabela 6 {m} {v} {rot}", x, y, k)
        confere(f"Tabela 8 {m} {v} média", T8[m][j][0], 100 * q["rel_l2_mean"])
        confere(f"Tabela 8 {m} {v} máximo", T8[m][j][1], 100 * q["rel_l2_max"])
    a, t = COMP["modelos"][m]["fields_test"]["aggregate"], COMP["modelos"][m]["timing"]
    for rot, x, y, k in zip(("R2", "L2", "ms", "aceleração"), T7[m],
                            (a["r2"], 100 * a["rel_l2"], t["t_per_sample_ms_mean"], t["speedup_vs_fem"]), (4, 2, 1, 0)):
        confere(f"Tabela 7 {m} {rot}", x, y, k)
for m in T9:
    for j, s in enumerate(("settlement", "max_pressure", "t90")):
        q = COMP["modelos"][m]["scalars_test"][s]
        confere(f"Tabela 9 {m} {s} R2", T9[m][j][0], q["r2"])
        confere(f"Tabela 9 {m} {s} L2", T9[m][j][1], 100 * q["rel_l2"])
va = COMP["validacao_analitica"]
for m, lin in T10.items():
    q = va["fem_vs_analitico"] if m == "mef" else va["modelos"][m]
    confere(f"Tabela 10 {m} agregado", lin[0], 100 * q["rel_l2"])
    for x, tv in zip(lin[1:], (0.04, 0.20, 0.52, 1.00, 2.00)):
        confere(f"Tabela 10 {m} Tv={tv}", x, 100 * q["rel_l2_por_passo_tv"][int(round(tv / 0.04)) - 1])
for n, lin in T11.items():
    for x, (g, s) in zip(lin, [(g, s) for g in ("gp_fields", "fno_fields") for s in VARS_REPO]):
        confere(f"Tabela 11 {n} {g} {s}", x, cal[g][s][n], 3)
out["9_conferencia_tabelas"] = {"n_celulas": len(conf), "n_divergentes": sum(not c["confere"] for c in conf),
                                "divergentes": [c for c in conf if not c["confere"]]}

# verificações avulsas de afirmações em prosa
BX = np.load(REPO / "tcc-assets/renders/_data/ml_bands_extra.npz")
larg = {v: BX["fno_mc_std"][..., j].mean((1, 2))
        / np.stack([D[f"gp_sigma_{s}"][r] for r in BX["rows"]]).mean((1, 2))
        for j, (v, s) in enumerate(zip(VARS, VARS_REPO))}
hist = le_json("tcc-assets/renders/_data/mlflow_histories.json")["runs"]["fno_final"]
sv = {v: np.linalg.svd((Y[..., j] / ESC[:, None, None, j]).reshape(N, -1), compute_uv=False)[:4]
      for j, v in enumerate(VARS)}
fs = SUM["fno"]
out["10_prosa"] = {
    "mlp_vs_pinn_r2_agregado": [COMP["modelos"][m]["fields_test"]["aggregate"]["r2"] for m in ("mlp", "pinn")],
    "erro_mediano_pressao_gp_fno": [np.median(L2A[0, :, 0]), np.median(L2A[3, :, 0])],
    "distancia_borda_amostras_76_275": [D_BORDA[list(IDX).index(i)] for i in (76, 275)],
    "largura_banda_fno_sobre_gp_amostras_76_275": larg,
    "fno_final_dropout": hist["params"]["dropout_p"],
    "valores_singulares_relativos_so_teste": {v: s / s[0] for v, s in sv.items()},
    "criterio_no_resumo_do_fno": {"texto": fs["acceptance_criteria"]["source"],
                                  "all_variables_pass": fs["final_model"]["test_metrics"]["all_variables_pass"],
                                  "deslocamento_l2_medio": 100 * fs["final_model"]["test_metrics"]["per_variable"]["displacement"]["rel_l2"]},
    "n_execucoes_classical_fem": sum(1 for e in re.search(r"EXPERIMENTO: classical_fem .*?(?=\nEXPERIMENTO)", txt, re.S)[0].split("run_id=")[1:] if e),
    "acrescimo_do_substituto_em_quadratura_pct": {m: 100 * np.sqrt(max(0, va["modelos"][m]["rel_l2"]**2 - va["fem_vs_analitico"]["rel_l2"]**2))
                                                  for m in MODELOS}}

(AQUI / "analise_teste.json").write_text(json.dumps(limpa(out), ensure_ascii=False, indent=1), encoding="utf-8")
print("gravado", AQUI / "analise_teste.json")
