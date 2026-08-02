# Legenda do post — lançamento do Poro3D

Acompanha `poro3d_linkedin_1x1.mp4` (capa: `poro3d_poster.png`).
Todo número citado abaixo sai de execução real — a procedência está na última
seção, para conferência antes de publicar.

---

## 1) Legenda principal (copiar e colar)

Terminei dois MBAs na USP/Esalq — e os dois nasceram do mesmo projeto. 🎓

O Poro3D é um simulador web de poroelasticidade 3D: resolve as equações
acopladas de Biot por elementos finitos (FEniCSx, Taylor-Hood P2-P1, Euler
implícito) e devolve o campo de pressão e o recalque de um reservatório
direto no navegador.

Os números que mais me marcaram, todos de execução real:

⏱️ Uma simulação de elementos finitos leva 11,35 s (média medida nas 500
amostras do dataset). O modelo substituto — um Processo Gaussiano sobre PCA —
responde em 2,63 ms. São 4 317× mais rápido, com R² = 0,99999.

🧪 A física foi validada contra as três soluções analíticas clássicas.
Erro L2 relativo na malha mais fina: Terzaghi 0,48 %, Mandel 0,39 %,
Cryer 0,98 %. O critério que eu tinha fixado era ficar abaixo de 2 %.

📊 Foram 500 simulações amostradas por hipercubo latino, com zero falhas.
Cinco modelos treinados, cinco aprovados: GP 0,21 %, MLP 1,22 %, PINN 1,69 %,
FNO 5,69 % e RF 6,21 % de erro L2 agregado no conjunto de teste.
A análise de Sobol mostrou que o módulo de Young domina o recalque (S1 = 0,94).

A engenharia pesou tanto quanto os dados: arquitetura hexagonal com 4 contextos
delimitados, troca de solver em tempo de execução, rastreamento ponta a ponta
da API até o worker, 313 testes passando e pipeline versionado com MLflow,
DVC e Dagster.

Do mesmo sistema saíram os dois trabalhos de conclusão:
"Arquitetura Hexagonal para Simulador de Poroelasticidade 3D com FEniCSx",
no MBA em Engenharia de Software, sob orientação do professor Eduardo Mendes;
e "Modelos Neurais para Poroelasticidade 3D a partir de Simulações Geradas no
FEniCSx", no MBA em Data Science e Analytics, sob orientação do professor
Thiago Gentil Ramires.

Obrigado aos dois pela orientação — e pela paciência com um engenheiro que
queria colocar elementos finitos dentro do navegador. 🙏

Deixo a demonstração, a stack e os dois PDFs nos comentários.

#Poroelasticidade #ElementosFinitos #MachineLearning #EngenhariaDeSoftware
#DataScience #FEniCSx #MBAUSPEsalq #SimulacaoNumerica

---

## 2) Versão curta (alternativa)

Concluí dois MBAs na USP/Esalq com um projeto só: o Poro3D, um simulador web
de poroelasticidade 3D que resolve as equações de Biot por elementos finitos. 🎓

Uma simulação de MEF leva 11,35 s (média medida no dataset).
O modelo substituto responde em 2,63 ms — 4 317× mais rápido, com R² = 0,99999.

A física foi validada contra Terzaghi, Mandel e Cryer, toda abaixo do critério
de 2 % que eu tinha fixado. São 500 simulações sem nenhuma falha, 5 modelos
aprovados e 313 testes passando. ⚙️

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
> Aviso honesto: a versão publicada roda sem backend, então ela calcula a
> solução analítica de consolidação 1-D no próprio navegador. O solver FEM de
> verdade (FEniCSx no worker) é o que aparece no vídeo e sobe localmente com
> `make dev-core`.

**Comentário 2 — código**

> A stack, para quem for perguntar: backend FastAPI + Celery com o solver em
> FEniCSx, frontend Next.js 15 / React 19 / Three.js, observabilidade com
> Grafana, Tempo e Loki, e o pipeline de dados em DVC + MinIO + Dagster.
> São 4 contextos delimitados em arquitetura hexagonal, 313 testes passando e
> tudo sobe com um `make dev`. O código está no GitHub, num repositório meu —
> se você quiser olhar alguma parte específica, comente aqui que eu mostro.

**Comentário 3 — os dois TCCs**

> Os dois trabalhos que saíram deste mesmo sistema:
>
> 📄 "Arquitetura Hexagonal para Simulador de Poroelasticidade 3D com FEniCSx"
> — MBA em Engenharia de Software (USP/Esalq), sob orientação do professor
> Eduardo Mendes. 29 páginas.
>
> 📄 "Modelos Neurais para Poroelasticidade 3D a partir de Simulações Geradas no
> FEniCSx" — MBA em Data Science e Analytics (USP/Esalq), sob orientação do
> professor Thiago Gentil Ramires. 49 páginas.
>
> Os PDFs completos dos dois estão anexados aqui neste comentário — e qualquer
> dúvida sobre método, dado ou implementação eu respondo neste fio.

---

> 🔒 **NOTA DE OPERAÇÃO — não faz parte do texto copiável.**
>
> **Estado verificado hoje:** `luisgpicolo/Poroelasticidade-3D` está **privado**
> (`gh repo view … --json visibility` → `PRIVATE`) e o branch padrão é **`main`**
> — **não existe branch `master`** no remoto. Por isso os dois comentários acima
> não trazem nenhum link `blob`: enquanto o repositório for privado, esses links
> devolvem 404 para quem não é colaborador, e um 404 num comentário fixado é pior
> do que a ausência do link.
>
> **Como entregar os PDFs sem link (é o que os comentários acima assumem):** o
> LinkedIn aceita anexo no próprio comentário — clique no ícone de mídia ao
> escrever o Comentário 3 e anexe `tcc/TCC_Engenharia_de_Software.pdf` e
> `tcc/TCC_Data_Science.pdf`. Se a sua conta não oferecer o anexo em comentário,
> a alternativa equivalente é publicar cada TCC como **documento** (carrossel de
> PDF) em post separado e citar o post no comentário — nesse caso troque a última
> frase do Comentário 3 por "Publiquei os dois na íntegra, como documento, aqui no
> perfil." Os arquivos já estão com o nome final, sem sufixo de rascunho.
>
> **Por que a legenda diz "a stack", e não "o código".** As seções 1 e 2 prometiam
> "o código … nos comentários"; sem link público isso seria uma promessa que o
> Comentário 2 não cumpre. Com o repositório público, volte as duas frases para
> "o código" e acrescente a linha de link abaixo.
>
> **SE você tornar o repositório público**, aí sim vale acrescentar os links
> diretos — com `main` no caminho, que é o branch que existe:
>
> - Comentário 2, primeira linha:
>   `Código completo: https://github.com/luisgpicolo/Poroelasticidade-3D`
> - Comentário 3, sob cada título:
>   `https://github.com/luisgpicolo/Poroelasticidade-3D/blob/main/tcc/TCC_Engenharia_de_Software.pdf`
>   `https://github.com/luisgpicolo/Poroelasticidade-3D/blob/main/tcc/TCC_Data_Science.pdf`
>
>   (Os endereços `blob/master/...` de rascunhos anteriores **não** funcionam:
>   esse branch não existe neste repositório.)

---

## 4) Procedência dos números citados

| Número na legenda | Valor bruto | Fonte |
|---|---|---|
| 11,35 s por simulação de MEF | `baseline_fem.media_sample_wall_time_s_h5 = 11.345036` (= `wall_time_mean_s` de `data/training/fem/metadata.json`) | `resultados/ml/comparacao/comparacao_modelos.json` |
| 2,63 ms por amostra (GP) | `2.6277` ms | idem, `modelos.gp.timing.t_per_sample_ms_mean` |
| 4 317× | `11.345036 s ÷ 2.6277 ms` (recalculado a partir dos dois tempos MEDIDOS) | idem, `baseline_fem` + `modelos.gp.timing` |
| R² = 0,99999 | `0.9999894` | idem, `modelos.gp.fields_test.aggregate.r2` |
| Terzaghi 0,48 % | `l2_aggregate = 0.00476` (malha mais fina) | `resultados/terzaghi/summary.json` |
| Mandel 0,39 % | `l2_aggregate = 0.00389` (malha mais fina) | `resultados/mandel/summary.json` |
| Cryer 0,98 % | `l2_center = 0.00979` (malha mais fina; o L2 agregado dos perfis radiais é 1,13 %, também < 2 %) | `resultados/cryer/summary.json` |
| 500 simulações, zero falhas | 500 amostras concluídas | `data/training/fem/metadata.json` + `features.npy` |
| GP 0,21 % · MLP 1,22 % · PINN 1,69 % · FNO 5,69 % · RF 6,21 % | `rel_l2` da linha `agregado` de cada modelo | `resultados/ml/comparacao/comparacao_modelos.csv` |
| Sobol S1 = 0,94 | `sobol_surrogate.settlement.S1.young_modulus = 0.9376` | `resultados/ml/sobol/sobol_indices.json` |
| 313 testes passando | `313 passed, 59 skipped, 6 xfailed, 2 xpassed` | `resultados/arquitetura/cobertura-testes.txt` (contêiner `python:3.12-slim`, sem FEniCSx e sem infraestrutura externa — é justamente o que o critério arquitetural exigia) |
| 4 contextos delimitados | Simulation, Visualization, Analytics, User Management | `docs/architecture/adr/001-hexagonal-architecture.md` |
| Rastreamento API → worker | trace `1cdebe9b9fe6dcf75a233419fcbe0a76`, `durationMs = 11514` (11,51 s) | Tempo, capturado ao vivo na cena S7b |

### Por que 11,35 s e 4 317×, e não 11,98 s e 4 559×

`comparacao_modelos.json` guarda DUAS linhas de base do MEF por amostra:

- `s_por_amostra = 11,98 s` — do `progress.json` de uma geração anterior. É o divisor
  do campo `speedup_vs_fem = 4 559,078` e o parâmetro `fem_baseline_s` registrado no
  MLflow (visível na cena S7c do vídeo).
- `media_sample_wall_time_s_h5 = 11,345 s` — a média MEDIDA nas 500 amostras do
  dataset atual, idêntica a `wall_time_mean_s` de `data/training/fem/metadata.json`.

`resultados/ml/uq/uq_summary.json` declara em texto: "o valor medido no H5 atual é
11.345 s -- os speedups usam o valor medido (conservador)". Publicar 4 559× enquanto
o próprio relatório de UQ usa a base conservadora seria uma contradição pública — e a
diferença só existe a favor do projeto. O vídeo e esta legenda usam a **base medida**
(11,345 s), o que dá **4 317×**. As duas bases aparecem declaradas no rodapé da cartela
de abertura (S1) e no rodapé do gráfico de Pareto (S6b), justamente para que quem
enxergar `fem_baseline_s 11.98` na tomada do MLflow saiba de onde vem cada número.
Se alguém preferir a base do `progress.json`, o número é 4 559× — maior, não menor.

Observação: o roteiro rascunhava "2,5 ms" e um trace de "3,84 s". Os dois foram
substituídos pelos valores medidos (2,63 ms e 11,51 s) — o trace antigo já tinha
expirado no Tempo, e o clipe abre um trace real da execução filmada na cena S3c.
