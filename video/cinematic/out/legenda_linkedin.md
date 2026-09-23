# Legenda do post — Poro3D (vídeo cinematográfico, setembro/2026)

Acompanha `out/poro3d_2026_1x1.mp4` (feed) e `out/poro3d_2026_16x9.mp4` (site, YouTube,
abertura da defesa). Capa: `out/poster_1x1.png` / `out/poster_16x9.png`.

Todo número citado abaixo — e **todo número que aparece em tela** — sai de execução real.
A procedência está na seção 5, arquivo e campo, no mesmo molde de
`video/legenda_linkedin.md` §4. Se um dado não existe, a cena não o menciona.

---

## 1) Legenda principal (copiar e colar)

Terminei dois MBAs na USP/Esalq — e os dois nasceram do mesmo projeto. 🎓

O Poro3D é um simulador web de poroelasticidade 3D: resolve as equações acopladas de
Biot por elementos finitos (FEniCSx, elementos mistos Taylor-Hood P2/P1, Euler implícito)
e devolve o campo de pressão e o recalque de um reservatório direto no navegador.

Os números que mais me marcaram, todos de execução real:

⏱️ Uma simulação de elementos finitos leva 11,35 s (média medida nas 500 amostras do
dataset). O modelo substituto — um Processo Gaussiano sobre PCA — responde em 2,63 ms.
São 4 317× mais rápido, com R² = 0,99999.

🧪 A física foi validada contra as três soluções analíticas clássicas. Erro L2 relativo
na malha mais fina: Terzaghi 0,48 %, Mandel 0,39 %, Cryer 0,98 %. O critério que eu tinha
fixado era ficar abaixo de 2 %. Na curva de convergência, o erro de Cryer cai de 3,4 %
para 0,98 % conforme a malha refina; o de Terzaghi já fica abaixo de 0,7 % desde a malha
mais grossa.

📊 Foram 500 simulações amostradas por hipercubo latino, com zero falhas. Cinco modelos
treinados, cinco aprovados nos 75 casos de teste: GP 0,21 %, MLP 1,22 %, PINN 1,69 %,
FNO 5,69 % e RF 6,21 % de erro L2 agregado. A análise de Sobol mostrou que o módulo de
Young domina o recalque (S1 = 0,94).

⚙️ A engenharia pesou tanto quanto os dados: arquitetura hexagonal com 4 contextos
delimitados, troca de solver em tempo de execução, 313 testes passando na suíte do
backend e pipeline versionado com MLflow, DVC e Dagster.

Do mesmo sistema saíram os dois trabalhos de conclusão:
"Arquitetura Hexagonal para Simulador de Poroelasticidade 3D com FEniCSx", no MBA em
Engenharia de Software, sob orientação do professor Eduardo Mendes; e "Modelos Neurais
para Poroelasticidade 3D a partir de Simulações Geradas no FEniCSx", no MBA em Data
Science e Analytics, sob orientação do professor Thiago Gentil Ramires.

Obrigado aos dois pela orientação — e pela paciência com um engenheiro que queria colocar
elementos finitos dentro do navegador. 🙏

Deixo a demonstração, a stack e os dois PDFs nos comentários.

#Poroelasticidade #ElementosFinitos #MachineLearning #EngenhariaDeSoftware
#DataScience #FEniCSx #MBAUSPEsalq #SimulacaoNumerica

---

## 2) Versão curta (alternativa)

Concluí dois MBAs na USP/Esalq com um projeto só: o Poro3D, um simulador web de
poroelasticidade 3D que resolve as equações de Biot por elementos finitos. 🎓

Uma simulação de MEF leva 11,35 s (média medida no dataset). O modelo substituto
responde em 2,63 ms — 4 317× mais rápido, com R² = 0,99999.

A física foi validada contra Terzaghi, Mandel e Cryer, toda abaixo do critério de 2 %
que eu tinha fixado. São 500 simulações sem nenhuma falha, 5 modelos aprovados e
313 testes passando. ⚙️

Dois TCCs do mesmo sistema: Engenharia de Software, com orientação do professor
Eduardo Mendes, e Data Science e Analytics, com orientação do professor
Thiago Gentil Ramires.

Demonstração, stack e PDFs nos comentários.

#Poroelasticidade #ElementosFinitos #MachineLearning #DataScience
#EngenhariaDeSoftware #FEniCSx #MBAUSPEsalq

---

## 3) Comentários fixados (publicar na ordem, logo após o post)

**Comentário 1 — demonstração**

> Demonstração online: https://poroelasticidade-3d.vercel.app
> Aviso honesto: a versão publicada roda em modo nuvem, sem o worker FEniCSx — ela
> resolve a consolidação 1-D de Terzaghi no servidor da própria aplicação. É exatamente
> a rota que aparece no trecho de interface do vídeo, e a legenda em tela diz isso.
> O solver de elementos finitos (FEniCSx no worker) é o que gerou as 500 simulações do
> dataset e os três casos de validação, e sobe localmente com `make dev-core`.

**Comentário 2 — a stack**

> A stack, para quem for perguntar: backend FastAPI + Celery com o solver em FEniCSx,
> frontend Next.js 15 / React 19 / Three.js, observabilidade com Grafana, Tempo e Loki,
> e o pipeline de dados em DVC + MinIO + Dagster. São 4 contextos delimitados em
> arquitetura hexagonal (ADR 001), 313 testes passando e tudo sobe com um `make dev`.
> O código está no GitHub, num repositório meu — se você quiser olhar alguma parte
> específica, comente aqui que eu mostro.

**Comentário 3 — os dois TCCs**

> Os dois trabalhos que saíram deste mesmo sistema:
>
> 📄 "Arquitetura Hexagonal para Simulador de Poroelasticidade 3D com FEniCSx"
> — MBA em Engenharia de Software (USP/Esalq), sob orientação do professor
> Eduardo Mendes. 30 páginas.
>
> 📄 "Modelos Neurais para Poroelasticidade 3D a partir de Simulações Geradas no
> FEniCSx" — MBA em Data Science e Analytics (USP/Esalq), sob orientação do
> professor Thiago Gentil Ramires. 49 páginas.
>
> Os PDFs completos dos dois estão anexados aqui neste comentário — e qualquer dúvida
> sobre método, dado ou implementação eu respondo neste fio.

---

## 4) Nota de operação — **não faz parte do texto copiável**

> 🔒 **Estado verificado em 22/09/2026.**
>
> **Repositório.** `luisgpicolo/Poroelasticidade-3D` está **privado**
> (`gh repo view … --json visibility` → `PRIVATE`) e o branch padrão é **`main`** — não
> existe `master`. Por isso nenhum comentário acima traz link `blob`: com o repositório
> privado esses links devolvem 404 para quem não é colaborador, e um 404 num comentário
> fixado é pior do que a ausência do link. Se você publicar o repositório, troque
> "a stack" por "o código" no Comentário 2 e acrescente
> `https://github.com/luisgpicolo/Poroelasticidade-3D` (com `main` no caminho dos PDFs).
>
> **PDFs.** O LinkedIn aceita anexo no próprio comentário: escreva o Comentário 3 e anexe
> `tcc/TCC_Engenharia_de_Software.pdf` (30 páginas) e `tcc/TCC_Data_Science.pdf`
> (49 páginas). Os dois foram regerados em 22/09/2026 e a cena S8 mostra a **página 1 de
> cada um**, renderizada por `scripts/render-covers.py`. Se a sua conta não oferecer o
> anexo em comentário, publique cada TCC como documento (carrossel de PDF) em post
> separado e cite o post.
>
> **A rota de cálculo do trecho de interface.** O serviço FEM externo estava no ar durante
> a captura (o worker FEniCSx rodou um caso de bloco por chamada direta à API). Mesmo
> assim o plano do solver mostra a **rota analítica**, porque
> `backend/solver/consolidation.py :: validate_fem_payload` devolve HTTP 422
> "Structural reservoir FEM meshing is not implemented" para qualquer requisição com
> `structure` — e todo preset de reservatório real carrega `structure`. Preset real e rota
> FEM são, hoje, mutuamente exclusivos. O vídeo escolheu o preset real (Volve) e declara a
> rota em tela: *"rota analítica · Terzaghi 1D no servidor da aplicação"*. A legenda
> "FEniCSx no worker · Taylor-Hood P2-P1 · Euler implícito" **não aparece em lugar nenhum
> do vídeo** e não deve ser usada para descrever aquele trecho. O que é FEniCSx de verdade
> — e o post diz isso — são as 500 simulações do dataset e os três casos de validação.
>
> **Idioma da interface.** A interface capturada está em inglês. É esperado, está no BRIEF
> e não se traduz nem se esconde.

---

## 5) Procedência dos números — **todos os que aparecem no vídeo**

Base de tudo: `scripts/sync-data.mjs` copia os arquivos abaixo de `resultados/**` e
`data/**` para `video/cinematic/src/data/`. Nenhum número está digitado nas cenas: cada
um é lido do JSON em tempo de render (as exceções estão marcadas na coluna "origem").

### S1 — Gancho (0,0 → 7,0 s)

| Em tela | Valor bruto | Origem (arquivo · campo) |
|---|---|---|
| `11,35 s` | `11.345036459363994` | `resultados/ml/comparacao/comparacao_modelos.json` · `baseline_fem.media_sample_wall_time_s_h5` (= `wall_time_mean_s` de `data/training/fem/metadata.json`) |
| `2,63 ms` | `2.627724099729676` | idem · `modelos.gp.timing.t_per_sample_ms_mean` |
| `4 317×` | `11.345036 s × 1000 ÷ 2.627724 ms = 4317,44` | calculado na cena a partir dos dois campos acima |
| rodapé `11,345 s ÷ 2,6277 ms = 4 317× — base usada` | idem | idem |
| rodapé `progress.json 11,98 s → 4 559×` | `11.98` · `4559,08` | idem · `baseline_fem.s_por_amostra` |
| curva de adensamento e a assíntota `s∞` | `t`, `s_fem`, `s_inf` | `resultados/terzaghi/curves_settlement.json` |

### S2 — Título (7,0 → 11,5 s)

| Em tela | Valor bruto | Origem |
|---|---|---|
| malha de pontos ao fundo | 275 nós · 465 arestas (topo de Volve, subamostrado 2×) | `frontend/src/lib/reservoir-grids/volve.json` (Volve, Equinor Open Data Licence) |
| "2 TCCs · MBA USP/Esalq · Engenharia de Software + Data Science" | — | fato do projeto; os PDFs estão em `tcc/` |

### S3 — Plataforma (11,5 → 33,0 s) — captura da interface local de 22/09/2026

| Em tela | Valor bruto | Origem |
|---|---|---|
| `Volve · 5,4 km × 5,0 km × 108 m` | Length 5 400 m · Width 5 000 m · Height 108 m | **lido do readout do preset na própria tela** (`/solver`, preset "Volve (real geometry) · Norway"); registrado em `D:/Temp/video/footage/_run.json` |
| "Next.js 15 · React 19 · Three.js" | — | `frontend/package.json` |
| "rota analítica · Terzaghi 1D no servidor da aplicação" | — | rota realmente executada (ver §4); constante `ROTA_FEM = false` em `src/scenes/s3-platform/index.tsx` |
| tudo o mais que aparece (malha, passos, tolerância, log do solver, campo de pressão, perfis) | — | é a interface se comportando; nenhum número foi sobreposto pelo vídeo |

### S4 — Física validada (33,0 → 44,0 s)

| Em tela | Valor bruto | Origem |
|---|---|---|
| `0,48 %` (Terzaghi) | `0.004764` (último de `l2_aggregate`) | `resultados/terzaghi/summary.json` · `convergence.l2_aggregate` |
| `malha nz = 32 · h = 0,031 m` | `32` · `0.03125` | idem · `convergence.nz` / `convergence.h` |
| isócronas `p/p₀` MEF × analítico | perfis nos 4 tempos adimensionais | `resultados/terzaghi/curves_profiles.json` |
| `0,39 %` (Mandel) | `0.0039012…` | `resultados/mandel/summary.json` · `finest_l2_aggregate` |
| `malha 48×1×8 · 15 723 gdl` | `[48,1,8]` · `15723` | idem · `meshes[2].n_elements` / `meshes[2].ndofs` |
| perfis `p/p₀ em x/a`, analítico com 400 raízes | — | `resultados/mandel/curvas_perfis.json` |
| `0,98 %` (Cryer) | `0.0097922…` | `resultados/cryer/summary.json` · `finest_l2_center` |
| `h = 0,0625 · 8 463 gdl` | `0.0625` · `8463` | idem · `meshes[2].h` / `meshes[2].ndofs` |
| `pico 1,134 · analítico 1,122` | `1.1340784…` · `1.1218722…` | idem · `mandel_cryer_peak.fem_pc_over_p0_finest` / `.analytical_pc_over_p0` |
| `perfis radiais: 1,13 %` | `0.0112957…` | idem · `finest_l2_radial_aggregate` |
| convergência log-log (Terzaghi e Cryer) | Terzaghi `0.00669 / 0.00404 / 0.00432 / 0.00476` em h = 0,25 / 0,125 / 0,0625 / 0,03125 (platô, não monotônico — é o que a curva mostra); Cryer `0.0344 / 0.0208 / 0.00979` em h = 0,125 / 0,0833 / 0,0625 | `resultados/terzaghi/curves_convergence.json` · `resultados/cryer/summary.json` (`meshes[].h`, `.l2_center`) |
| selo `3 de 3 abaixo de 2 %` e a lista 0,48 / 0,39 / 0,98 % | — | os três campos acima; o critério de 2 % é o do projeto |
| `Mandel refina de 0,43 % a 0,39 %` · `2 843 → 15 723 gdl` | `0.0043236…` → `0.0039012…` · `2843` → `15723` | `resultados/mandel/summary.json` · `meshes[0]` e `meshes[2]` |

### S5 — Dados (44,0 → 50,5 s)

| Em tela | Valor bruto | Origem |
|---|---|---|
| contador `0 / 500 → 500 / 500` | `500` | `data/training/fem/metadata.json` · `n_samples`; nuvem = `data/training/fem/features.npy` (500 × 5) |
| `zero falhas` | `0` | idem · `failed_samples` |
| `11,345 s por simulação` / "tempo médio medido nas 500 amostras" | `11.345` | idem · `wall_time_mean_s` |
| `500 simulações FEniCSx · 50 passos · 33 pontos na linha de sonda · seed 42` | `500` · `50` · `33` · `42` | idem · `n_samples`, `n_timesteps`, `n_z`, `seed` |
| eixos da nuvem (k, E, ν, α, φ) e os limites | `param_bounds` | idem · `param_bounds` (k e E em escala log, como `log_scale_params` declara) |
| `divisão 70/15/15` | `0.70 / 0.15 / 0.15` | idem · `split_ratios` |
| `HDF5 → Zarr · DVC + MinIO` | — | pipeline do projeto: `dvc.yaml`, `backend/solver/zarr_converter.py`, `backend/src/shared/minio_client.py` e ADR 009 (`docs/architecture/adr/009-data-pipeline.md`) |

### S6 — Modelos (50,5 → 60,5 s)

| Em tela | Valor bruto | Origem |
|---|---|---|
| `GP 0,21 %` | `0.0021…` | `resultados/ml/comparacao/comparacao_modelos.json` · `modelos.gp.fields_test.aggregate.rel_l2` |
| `MLP 1,22 %` · `PINN 1,69 %` · `FNO 5,69 %` · `RF 6,21 %` | idem para cada modelo | idem · `modelos.<k>.fields_test.aggregate.rel_l2` |
| `75 amostras de teste` | `75` | `data/training/fem/metadata.json` · `splits.test` (75 índices); também declarado em `comparacao_modelos.json` · `dataset.split` = "70/15/15 (350/75/75)" |
| `5 de 5 aprovados` | `5` / `5` | `comparacao_modelos.json` · `aprovacao.n_aprovados` / `.n_modelos_avaliados` |
| `R² = 0,99999` | `0.9999893708459453` | idem · `modelos.gp.fields_test.aggregate.r2` |
| `critério do projeto: R² ≥ 0,90 e L2 ≤ 10 %` | `0.90` · `0.10` | idem · `aprovacao.criterios.r2_min` / `.rel_l2_max` |
| Pareto: `GP 2,63 ms`, `MLP 2,67 ms`, `PINN 9,51 ms`, `FNO 220,83 ms`, `RF 567,35 ms` | `2.6277`, `2.6655`, `9.5115`, `220.8348`, `567.3456` | idem · `modelos.<k>.timing.t_per_sample_ms_mean` |
| linha `MEF 11 345 ms` | `11345.04` | idem · `baseline_fem.media_sample_wall_time_s_h5 × 1000` |
| `4 317×` e a conta `11 345 ms ÷ 2,63 ms` | `4317,44` | calculado na cena a partir dos dois campos acima |
| rodapé com as duas bases (`11,345 s → 4 317×` e `11,98 s → 4 559×`) | `11.345` · `11.98` | idem · `baseline_fem` |
| `S1 = 0,94` (módulo de Young) | `0.9376295010258479` | `resultados/ml/sobol/sobol_indices.json` · `sobol_surrogate.settlement.S1.young_modulus` |
| `ST = 0,96` · `soma dos S1 = 0,96` | `0.9584931…` · `0.9596886…` | idem · `.ST.young_modulus` / `.sum_S1` |
| barras S1/ST dos 5 parâmetros | `S1` e `ST` de cada parâmetro | idem |
| `Saltelli · 512 amostras base · 6 144 avaliações do substituto` | `sobol_saltelli` · `512` · `6144` | idem · `method`, `n_base_samples`, `n_evaluations` |

### S7 — Engenharia (60,5 → 65,0 s)

| Em tela | Valor bruto | Origem |
|---|---|---|
| `313 testes` | `313 passed, 59 skipped, 6 xfailed, 2 xpassed` | `resultados/arquitetura/cobertura-testes.txt` (contêiner `python:3.12-slim`, sem FEniCSx e sem infraestrutura externa — é o que o critério arquitetural exige) |
| `59 pulados sem infraestrutura` | `59` | idem |
| 4 contextos: Simulation, Visualization, Analytics, User Management | — | `docs/architecture/adr/001-hexagonal-architecture.md` |
| adaptadores: FastAPI, Celery + Redis, PostgreSQL, MinIO, FEniCSx | — | idem |
| `MLflow + DVC + Dagster` | — | pipeline do projeto |

### S8 — Fecho (65,0 → 72,0 s)

| Em tela | Valor bruto | Origem |
|---|---|---|
| capa do TCC de Engenharia de Software | página 1 (30 páginas) | `tcc/TCC_Engenharia_de_Software.pdf` → `src/data/capa_es.png` por `scripts/render-covers.py` |
| capa do TCC de Data Science | página 1 (49 páginas) | `tcc/TCC_Data_Science.pdf` → `src/data/capa_ds.png` |
| `poroelasticidade-3d.vercel.app` · `MBA USP/Esalq · 2026` | — | endereço da demonstração publicada |

### Por que 11,35 s e 4 317×, e não 11,98 s e 4 559×

`comparacao_modelos.json` guarda **duas** linhas de base do MEF por amostra:

- `s_por_amostra = 11,98 s` — do `progress.json` de uma geração anterior. É o divisor do
  campo `speedup_vs_fem = 4 559,078` e o parâmetro `fem_baseline_s` registrado no MLflow.
- `media_sample_wall_time_s_h5 = 11,345 s` — a média **medida** nas 500 amostras do dataset
  atual, idêntica a `wall_time_mean_s` de `data/training/fem/metadata.json`.

`resultados/ml/uq/uq_summary.json` declara em texto que "o valor medido no H5 atual é
11.345 s — os speedups usam o valor medido (conservador)". Publicar 4 559× enquanto o
próprio relatório de UQ usa a base conservadora seria uma contradição pública, e a
diferença só existe a favor do projeto. O vídeo e esta legenda usam a **base medida**
(11,345 s) → **4 317×**. As duas bases aparecem declaradas no rodapé do gancho (S1) e no
rodapé do Pareto (S6), justamente para quem quiser conferir. Pela base do `progress.json`
o número é 4 559× — maior, não menor.
