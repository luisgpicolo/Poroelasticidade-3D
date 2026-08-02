# Roteiro — vídeo de lançamento Poro3D (LinkedIn)

**Duração alvo:** 82 s · **FPS:** 30 · **Formatos:** `poro3d_linkedin_1x1.mp4` (1080×1080, principal)
e `poro3d_master_16x9.mp4` (1920×1080) · **Áudio:** nenhum (LinkedIn reproduz mudo; toda a
informação é visual/textual).

## Identidade visual (obrigatória — espelha `frontend/DESIGN.md`)

- Fundo **AMOLED puro `#000000`**. Acento primário **teal `#2dd4bf`** (fluido/dados),
  secundário **âmbar `#fbbf24`** (carga/energia), texto `#f4f4f5`, texto fraco `#a1a1aa`,
  linhas de grade `#18181b`.
- **Paleta estendida de SÉRIE DE DADOS** (registrada aqui e em `frontend/DESIGN.md`):
  terceira série **rosa `#f472b6`**, quarta série **zinco `#e4e4e7`**. Existe porque três
  benchmarks (Terzaghi · Mandel · Cryer) e quatro perfis de `Tv` não cabem em dois acentos
  sem perder discriminabilidade. **Só vale para séries de gráfico** — nunca para cromo,
  interface ou destaque de marca, que continuam restritos a teal e âmbar.
- Tipografia: **Space Grotesk** (títulos/UI) e **JetBrains Mono** (TODO número, rótulo técnico,
  código). Fallback: DejaVu Sans / DejaVu Sans Mono.
- Colormap científico **Turbo** em qualquer campo 3D/2D. Proibido arco-íris/jet, indigo/violeta.
- **Vírgula decimal** em todo número renderizado (pt-BR). Unidades com espaço fino.
- Movimento: nada de "fade genérico" em tudo — usar **escrita progressiva de curvas**,
  **contagem de números**, **corte seco no ritmo** e **zoom lento (Ken Burns ≤ 6 %)**.
  Microtransições ≤ 400 ms; cortes secos nos pontos de impacto.
- **Repouso do número-herói (regra dura).** Todo valor medido exibido em corpo grande fica
  **parado no valor real por ≥ 1,0 s** antes do corte. A contagem crescente é permitida
  **só no gancho (S1)**, onde ela é o efeito — e mesmo lá termina 1,07 s antes do fim.
  Nas cenas de gráfico o valor é revelado inteiro, com opacidade de 0,33 s. Uma contagem
  que só chega ao valor medido nos últimos quadros mostra, na maior parte do tempo, um
  erro **menor** que o real: em autoplay de LinkedIn é isso que o espectador lê, e uma
  miniatura tirada do meio do clipe congela um número falso.

## Regra de honestidade

Todo número exibido vem de execução real (fontes em `resultados/**` e `data/models/fem/**`).
Nenhum valor "de efeito". Se um dado não existir, a cartela não o menciona.

**Linha de base do MEF — escolha conservadora, registrada.** `comparacao_modelos.json` traz
dois tempos de MEF por amostra: `s_por_amostra = 11,98 s` (progress.json de uma geração
anterior, divisor do campo `speedup_vs_fem = 4 559`) e
`media_sample_wall_time_s_h5 = 11,345 s` (média medida nas 500 amostras do dataset atual,
igual a `wall_time_mean_s` de `data/training/fem/metadata.json`). `resultados/ml/uq/uq_summary.json`
declara em texto que usa o valor medido "(conservador)". O vídeo usa a **base medida** e
recalcula: **11,345 s ÷ 2,6277 ms = 4 317×**. Publicar 4 559× enquanto o próprio relatório de
UQ usa a base conservadora seria uma contradição pública, e a diferença só existe a favor do
projeto. As DUAS bases ficam declaradas no rodapé de S1 e no rodapé de S6b.

## Layout dos formatos

- **1:1, cenas de UI** — moldura: faixa superior (título da cena, Space Grotesk 44 px),
  captura na janela de 1080×608 com cantos retos, borda `#18181b` 2 px e marcas de canto,
  faixa inferior (legenda técnica em JetBrains Mono + barra de progresso teal de 4 px).
  As capturas de texto denso (S3b, S3c, S7b, S7c) entram **RECORTADAS** na região de
  interesse, em escala 1:1 de pixel — e não encaixadas por inteiro. Encaixar 1920×1080 em
  1080×608 é um fator de 0,5625 e, somado à redução do celular, deixava a interface em
  ~0,21× do tamanho original: 28 % do vídeo sem uma única cadeia de texto legível. Os
  recortes estão em `video/scripts/montar.sh` (`recorte_1x1`). S3a (dashboard) e S3d
  (viewer 3D) continuam encaixados: são tomadas gráficas, e o enquadramento é a informação.
- **1:1, cenas de cartela e gráfico (S1, S2, S4, S5, S6, S7a, S8) — desvio aceito e
  registrado:** elas **sangram o quadro inteiro** e não recebem a moldura de montagem;
  título, subtítulo e fonte do dado já são desenhados pela própria cartela. O **texto de
  faixa da cena** exigido na shot list ("A física, validada", "500 simulações, zero
  falhas", "5 modelos, 5 aprovados") aparece como **tag em mono `#52525b` caixa alta no
  canto superior direito** da cartela — o mesmo idioma da tag das cenas de UI
  (`PLATAFORMA`, `ENGENHARIA`). Ver `estilo_video.cromo(..., tag=...)`.
- **16:9** — vídeo em tela cheia; textos como *lower third* no canto inferior esquerdo.
  As cartelas 1080×1080 entram em **pillarbox preto puro, sem fios de enquadramento**:
  dois fios `#18181b` acendiam e apagavam conforme o vídeo alternava cartela e captura, e
  num painel OLED ficavam visíveis contra o preto absoluto.

---

## Shot list

| # | Cena | Início–Fim (s) | Ativo (arquivo) | Texto na tela | Transição de saída |
|---|------|----------------|-----------------|---------------|--------------------|
| S1 | Gancho | 0,0–7,0 | `cards/s1_gancho.mp4` | Linha 1 (0,4 s): `11,35 s` grande, mono, âmbar → sublinha "cada simulação de elementos finitos". Aos 3,0 s corte seco: `2,63 ms` teal gigante + "a mesma resposta, pelo modelo substituto". Aos 5,2 s: contador subindo até **4 317×**, que fica PARADO de 5,90 s a 7,00 s (1,10 s). O rodapé declara as duas linhas de base do MEF | corte seco |
| S2 | Título | 7,0–12,0 | `cards/s2_titulo.mp4` | "Poro3D" (Space Grotesk 700 a **200 px**, teal — a 120 px o logotipo media 414 px contra 910 px do subtítulo e a hierarquia invertia no quadro sangrado de 1080; desvio registrado em `gerar_s2.py`) entrando já no quadro 2 → subtítulo "Simulador web de poroelasticidade 3D · equações de Biot" → rodapé mono "2 TCCs · MBA USP/Esalq · Engenharia de Software + Data Science" | wipe teal 300 ms |
| S3 | Plataforma | 12,0–28,0 | `ui/s3a_home_dashboard.mp4`, `ui/s3b_solver_config.mp4`, `ui/s3c_run.mp4`, `ui/s3d_viewer3d.mp4` | Faixa: "A plataforma" · legendas em sequência: "Next.js 15 · React 19 · Three.js"; "Groningen · caixa de 35,8 × 46,3 km × 219 m · preset TNO/Zenodo" (a legenda declara a geometria que está VISÍVEL nos campos da tela, em vez da frase genérica anterior); "FEniCSx no worker · Taylor-Hood P2-P1 · Euler implícito"; "campo de pressão · plano de corte · linha do tempo" | corte seco |
| S4 | Física validada | 28,0–41,0 | `data/s4a_terzaghi.mp4`, `data/s4b_mandel.mp4`, `data/s4c_cryer.mp4`, `data/s4d_convergencia.mp4` | Tag: "A FÍSICA, VALIDADA" · "Terzaghi · Mandel · Cryer" · números revelados INTEIROS em mono, com 1,0 s de repouso cada: `L2 = 0,48 %`, `0,39 %`, `0,98 %` · selo final "3 de 3 abaixo de 2 %" | corte seco |
| S5 | Dados | 41,0–50,0 | `data/s5a_lhs.mp4`, `data/s5b_amostra.mp4`, `data/s5c_svd.mp4` | Tag: "500 SIMULAÇÕES, ZERO FALHAS" · "hipercubo latino sobre 5 parâmetros" · "HDF5 → Zarr · versionado com DVC + MinIO" · "posto efetivo 1–2: a física colapsa a grade adimensional" | corte seco |
| S6 | Modelos | 50,0–64,0 | `data/s6a_barras.mp4`, `data/s6b_pareto.mp4`, `data/s6c_sobol.mp4`, `data/s6d_uq.mp4` | Tag: "5 MODELOS, 5 APROVADOS" · título em tela "5 modelos substitutos, 5 aprovados" (sem o anglicismo *surrogate*, para casar com S1 e com a legenda) · barras com rótulos `GP 0,21 %`, `MLP 1,22 %`, `PINN 1,69 %`, `FNO 5,69 %`, `RF 6,21 %` · Pareto com `4 317 ×` e a conta explícita `11 345 ms ÷ 2,63 ms` · "Sobol: E domina o recalque (S1 = 0,94)" · "incerteza cresce na borda do espaço paramétrico" | corte seco |
| S7 | Engenharia | 64,0–74,0 | `cards/s7a_hexagonal.mp4`, `ui/s7b_trace.mp4`, `ui/s7c_mlflow_dagster.mp4` | Faixa **por sub-tomada** (S7a "Arquitetura Hexagonal", S7b "Observabilidade", S7c "Pipeline e testes" — a faixa única da cena rotulava de "Arquitetura Hexagonal" 7 s de trace e de MLflow/Dagster) · "4 bounded contexts · portas e adaptadores" · "troca de solver em tempo de execução" · "rastreamento ponta a ponta: API → worker (11,51 s)" · "313 testes · CI verde · MLflow + DVC + Dagster" | corte seco |
| S8 | Fecho | 74,0–82,0 | `cards/s8_fecho.mp4` | "Do solver ao artigo." (74,1–77,0) → miniaturas dos 2 TCCs a 70 % de luminância, com borda `#27272a` e marcas de canto (75,1–77,0) → cartela final montando de 77,1 a 78,4 e **PARADA de 78,4 a 81,5 s (3,1 s)**: "Luís Gustavo Picolo" + mono "poroelasticidade-3d.vercel.app" + "MBA USP/Esalq · 2026". O endereço é a única chamada para ação do post: tem de ser o texto com MAIS tempo de tela, não com menos | fade to black 500 ms |

## Contrato de entrega dos ativos

Todos em **1080×1080, 30 fps, H.264 yuv420p** (cartelas e gráficos) — exceto capturas de UI, que
são entregues em **1920×1080** e enquadradas pelo montador. Nomes exatos conforme a tabela.
Diretórios: `video/assets/{ui,data,cards}/`. Quadros intermediários ficam fora do repositório
(`D:\Temp\poro3d-video\frames`).

Entregáveis finais: `video/poro3d_linkedin_1x1.mp4` (1080×1080),
`video/poro3d_master_16x9.mp4` (1920×1080) e `video/poro3d_poster.png` (quadro de 6,93 s
do 1:1). Como regenerar tudo do zero, quais dados alimentam cada cena e as especificações
de publicação no LinkedIn: **`video/README.md`**.
