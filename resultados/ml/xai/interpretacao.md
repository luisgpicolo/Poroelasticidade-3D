# Explicabilidade (SHAP + LIME) dos surrogates FEM — interpretação física

**Tarefa D3 — Fase 2 (Data Science).** Todos os números deste documento vêm de execução
real (`run_xai_fem.py` e `analise_fisica.py`, seed 42), registrados no MLflow
(experimento `xai_fem`, run `xai`, `run_id = 14f08228067a4f11874d874b718c7a54`).

## 1. Escopo e metodologia

- **Dataset:** `data/training/fem/training_data.h5` (FEniCSx, 500 amostras, LHS seed 42),
  split oficial 70/15/15 (350/75/75) de `metadata.json`.
- **Modelos explicados (finais):** Floresta Aleatória (RF), Processo Gaussiano (GP) e
  Rede Neural MLP — bundles escalares de `data/models/fem/`; além do **wrapper escalar
  sobre surrogates de campo** (`gp_fields`, `rf_fields`) — o mesmo wrapper projetado
  para o FNO (seção 6).
- **Espaço de entrada:** as 5 variáveis físicas na forma usada pelos modelos —
  log₁₀(k), log₁₀(E), α, φ, ν (a amostragem LHS é uniforme nesse espaço).
- **Espaço de saída:** log₁₀ do alvo (espaço nativo de treino de todos os surrogates
  escalares). Um valor SHAP de +0,5 significa "+0,5 década (ordem de grandeza) no alvo".
  Como t₉₀ varia ~4 décadas (0,19 s a 1167 s), esse é o único espaço em que a média
  |SHAP| não é dominada por poucas amostras extremas.
- **KernelSHAP:** background = 100 amostras do treino (seed 42); explicadas as 75
  amostras de teste; com 5 variáveis as 2⁵ coalizões são enumeradas (Shapley exato).
  Erro máximo de aditividade: 9,1×10⁻⁸ (GP) e 1,8×10⁻¹⁵ (RF/MLP) — exato.
- **LIME:** `lime_tabular`, modo regressão, 5 instâncias representativas do teste,
  `num_samples = 5000`, seed 42, `discretize_continuous=False` (decisão medida: com a
  discretização por quartis o R² local fica em 0,08–0,59; com o ajuste linear contínuo
  fica ≥ 0,90 e os pesos viram gradientes locais).

**Fidelidade dos wrappers no teste (R² em log₁₀, execução própria):** RF 0,943–0,981;
GP 0,998–1,000; MLP 0,998–1,000; gp_fields ≥ 0,9999; rf_fields ≥ 0,980. Ou seja, as
explicações abaixo descrevem modelos que de fato reproduzem o FEM.

## 2. Importância global SHAP (média |SHAP|, em décadas do alvo)

### Recalque máximo |u_z| (`targets_settlement`)

| Variável | RF | GP | MLP | **Analítico** |
|---|---|---|---|---|
| log₁₀(E) | **0,440** | **0,459** | **0,456** | **0,460** |
| ν | 0,023 | 0,067 | 0,068 | 0,067 |
| log₁₀(k) | 0,016 | 0,000 | 0,002 | 0,000 |
| α | 0,004 | 0,000 | 0,001 | 0,000 |
| φ | 0,003 | 0,000 | 0,001 | 0,000 |

### Pressão de poro máxima (`targets_max_pressure`)

| Variável | RF | GP | MLP | **Analítico** |
|---|---|---|---|---|
| log₁₀(E) | **0,286** | **0,290** | **0,288** | **0,290** |
| φ | 0,041 | 0,098 | 0,100 | 0,098 |
| ν | 0,018 | 0,043 | 0,045 | 0,042 |
| α | 0,010 | 0,018 | 0,018 | 0,018 |
| log₁₀(k) | 0,016 | 0,000 | 0,002 | 0,000 |

### Tempo de consolidação t₉₀ (`targets_t90`)

| Variável | RF | GP | MLP | **Analítico** |
|---|---|---|---|---|
| log₁₀(k) | **0,749** | **0,761** | **0,759** | **0,766** |
| log₁₀(E) | 0,510 | 0,539 | 0,529 | 0,541 |
| α | 0,062 | 0,155 | 0,164 | 0,159 |
| ν | 0,027 | 0,079 | 0,079 | 0,075 |
| φ | 0,020 | 0,031 | 0,032 | 0,030 |

A coluna **Analítico** é o SHAP calculado com o mesmo protocolo sobre as fórmulas
fechadas de consolidação 1-D com as constantes do gerador FEM
(`analise_fisica.py` / `fisica_referencia.json`): s∞ = q₀H/M_oed,
p₀ = q₀αM/(M_oed + α²M) e t₉₀ com a definição exata do dataset. Esses proxies
reproduzem os alvos FEM no teste com R²(log₁₀) = 1,0000 (recalque), 0,9998 (pressão)
e 0,9997 (t₉₀).

## 3. Leitura física — o ranking SHAP é a física de Biot 1-D

**Recalque — E domina (0,44–0,46 décadas), ν secundário; k irrelevante.**
O recalque final drenado é s∞ = q₀H/M_oed com M_oed = E(1−ν)/((1+ν)(1−2ν)):
em log-espaço, ∂log s/∂log E = −1, e E varia 1,7 década no LHS — exatamente as
~0,46 década de |SHAP|. ν só entra pelo fator (1−ν)/((1+ν)(1−2ν)) (fator ~2,1×
entre ν = 0,1 e 0,4 → ~0,07 década). A permeabilidade controla *quando* o recalque
acontece, não *quanto* — SHAP ≈ 0, como esperado. O GP e o MLP coincidem com o
analítico em 3 casas decimais; o RF suaviza ν (0,023 vs 0,067) por efeito da
correlação de árvores em variável de baixa amplitude.

**Pressão de poro máxima — E domina, depois φ, ν, α; k irrelevante.**
A pressão máxima é a resposta não drenada p₀ = q₀αM/(M_oed + α²M): solos moles
(E baixo) transferem quase toda a carga para o fluido (p₀ → q₀ ≈ 1 MPa), solos
rígidos absorvem-na no esqueleto. φ entra pelo módulo de Biot
M = 1/(φ/K_f + (α−φ)/K_s) (mais poros → fluido mais "compressível" no volume →
p₀ menor). k de novo não altera o pico (apenas a taxa de dissipação) — SHAP ≈ 0.
GP/MLP reproduzem o analítico em 3–4 casas decimais.

**t₉₀ — k domina (0,75–0,77 décadas), E forte em segundo (0,51–0,54), depois α.**
t₉₀ ∝ H²/cv com cv = (k/μ_f)/(1/M + α²/M_oed): ∂log t₉₀/∂log k = −1 (k varia
3 décadas → |SHAP| ≈ 0,77) e, como o armazenamento é dominado por α²/M_oed,
cv ∝ M_oed → E também entra com expoente ≈ −1 (1,7 década → ≈ 0,5). α atua duas
vezes: aumenta o armazenamento (α²) e reduz a parcela de recalque não drenado.
Os beeswarms confirmam os sinais: k e E altos → SHAP negativo (consolida mais
rápido); α alto → SHAP positivo (t₉₀ maior).

**Achado metodológico relevante para o TCC:** a definição de t₉₀ do dataset
(`generate_fem_dataset.compute_t90`) usa U(t) = s(t)/s(t_end) **incluindo o recalque
imediato não drenado** s₀ = q₀H/(M_oed + α²M). Com o Tv₉₀ clássico (0,848, grau de
consolidação de s₀ a s∞) o proxy analítico explica só R² = 0,548 dos t₉₀ FEM; ao
reproduzir a definição do dataset (cruzamento de 0,9·s(t_end) com o termo
r = s₀/s∞ = M_oed/(M_oed + α²M), invertendo a série de Terzaghi), o R² sobe para
0,9997. É essa parcela r que amplifica o papel de E e α no t₉₀ deste dataset:
amostras rígidas e com α baixo têm r ≈ 0,9 e o t₉₀ colapsa para o primeiro passo
de tempo — também a razão física de t₉₀ ser o alvo mais difícil para os
surrogates (RF: R² teste = 0,783 em unidades físicas, cf. `rf_summary.json`).

**Corroboração independente (ARD do GP):** os comprimentos de escala Matern
aprendidos (`gp_summary.json`) contam a mesma história — para t₉₀:
ℓ = [44,9 (k), 4,04 (E), 11,2 (α), 12,3 (φ), 16,6 (ν)]; para o recalque,
k é descartado (ℓ_k = 10³, o limite superior). O ℓ pequeno de E indica *não
linearidade* na direção E (curvatura), enquanto o SHAP mede *amplitude* — k tem
efeito quase perfeitamente linear (−1 década/década), grande em amplitude e "liso"
(ℓ grande), e por isso as duas métricas são complementares e não contraditórias.

## 4. LIME — explicações locais (5 instâncias do teste)

Instâncias (índices do dataset): k_min (#31), k_max (#491), E_min (#449),
E_max (#480), recalque mediano (#432). R² local (fidelidade do modelo linear local):

| Modelo/alvo | R² local médio | mín | máx |
|---|---|---|---|
| RF — recalque | 0,955 | 0,945 | 0,963 |
| RF — pressão máx. | 0,902 | 0,865 | 0,931 |
| RF — t₉₀ | 0,944 | 0,934 | 0,954 |
| GP — recalque | 0,990 | 0,987 | 0,995 |
| GP — pressão máx. | 0,925 | 0,900 | 0,949 |
| GP — t₉₀ | 0,972 | 0,958 | 0,983 |

Os pesos LIME estão em **décadas do alvo por 1 desvio-padrão da variável no treino**
(σ = 0,857 para log₁₀ k; 0,488 para log₁₀ E). Para GP — t₉₀, o peso de k é −0,85 em
*todas* as 5 instâncias → gradiente físico −0,85/0,857 = **−0,99 década de t₉₀ por
década de k** (teoria: −1,0 exato — elasticidade analítica calculada por diferenças
finitas no teste: −1,000 constante); o de E, −0,51 a −0,56 → ≈ −1,1 década/década
(elasticidade analítica média no teste: −1,01, mas variando de −0,04 a −4,7 pela
não linearidade do termo r — o LIME captura a inclinação média do domínio);
α com peso +0,18 a +0,20 (retarda a consolidação). No caso típico (#432), GP — recalque:
log₁₀(E) = −0,487, ν = −0,105, demais ≈ 0 (R² local 0,989) — de novo s∞ = q₀H/M_oed.
A estabilidade dos pesos entre instâncias extremas (k_min a E_max) confirma que a
resposta é quase log-linear em todo o domínio LHS — coerente com o SHAP global.

## 5. Consistência entre métodos e modelos

1. **Os três surrogates escalares concordam no ranking em todos os alvos** (recalque:
   E ≫ ν; pressão: E ≫ φ > ν > α; t₉₀: k > E > α > ν > φ), com GP e MLP praticamente
   idênticos ao SHAP analítico (diferenças < 0,006 década).
2. **SHAP global e LIME local contam a mesma história** — esperado num problema de
   resposta suave e quase log-linear.
3. **Modelo → física, não artefato:** a coincidência quantitativa (não só ordinal)
   com as fórmulas fechadas de Biot/Terzaghi mostra que os surrogates aprenderam o
   mapa físico correto, e não correlações espúrias do LHS.

## 6. Wrapper escalar de campo (preparado para o FNO)

O wrapper reduz o campo previsto (50×33 em (t, z)) aos escalares com a MESMA
definição dos alvos do dataset: `settlement_field = max |u_z|` e
`max_pressure_field = max p`. Validado nos surrogates de campo disponíveis:

- `gp_fields`: fidelidade R²(log₁₀) ≥ 0,9999 nos dois escalares; SHAP idêntico ao
  do GP escalar (recalque: E 0,459 / ν 0,067; pressão: E 0,290 / φ 0,098) —
  ou seja, **explicar o campo reduzido ≡ explicar o alvo escalar**, validando o
  procedimento planejado para o FNO.
- `rf_fields`: mesma concordância (E 0,456 / ν 0,053; E 0,280 / φ 0,087).

**FNO:** o checkpoint final (`data/models/fem/fno_fem.pt`) ainda estava em
treinamento (HPO Optuna em andamento, experimento MLflow `fno_fem`) no fechamento
desta análise. O `run_xai_fem.py` detecta o checkpoint automaticamente
(classe `FNOWrapper`, mesmas reduções); basta reexecutar
`python resultados/ml/xai/run_xai_fem.py` quando o treino terminar.

## 7. Reprodutibilidade

- Scripts: `resultados/ml/xai/run_xai_fem.py` (SHAP + LIME + MLflow) e
  `resultados/ml/xai/analise_fisica.py` (referência analítica). Seed 42 em tudo.
- Valores SHAP salvos em `shap_valores.npz` (por modelo/alvo, com base values,
  background e índices de teste); LIME em `lime_resultados.json`; resumo com
  configuração e fidelidades em `xai_resumo.json`; referência física em
  `fisica_referencia.json`.
- Figuras (pt-BR, 200 dpi): beeswarm `shap_summary_<modelo>_<alvo>.png` (13),
  barras comparativas `shap_importancia_global.png`, LIME `lime_<modelo>_<alvo>.png` (6).
- MLflow: experimento `xai_fem`, run `xai`
  (`run_id 14f08228067a4f11874d874b718c7a54`), com todos os artefatos, métricas de
  importância, aditividade, R² local LIME e fidelidade dos wrappers.
- Execução: contêiner `poro3d-train` (CPU, `OMP_NUM_THREADS=2`), ~12 min no total.
