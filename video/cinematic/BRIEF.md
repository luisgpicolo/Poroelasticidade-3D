# Poro3D — vídeo cinematográfico (setembro/2026)

Peça de lançamento para o LinkedIn e abertura da defesa dos dois TCCs. Substitui o vídeo de
`video/` (agosto/2026) com direção mais cinematográfica; herda dele a **regra de honestidade** e a
tabela de procedência dos números (`video/legenda_linkedin.md`, seção 4).

## Entregáveis

| Arquivo | Formato | Uso |
|---|---|---|
| `out/poro3d_2026_16x9.mp4` | 1920×1080 · 30 fps · H.264 High · CRF 18 · yuv420p · AAC 192 kbps | Abertura da apresentação, YouTube, site |
| `out/poro3d_2026_1x1.mp4` | 1080×1080 · mesmas specs | Feed do LinkedIn (autoplay mudo: toda informação é visual) |
| `out/poro3d_2026_16x9_mudo.mp4` | idem, sem trilha | Reserva |
| `out/poster_16x9.png`, `out/poster_1x1.png` | quadro do clímax do gancho | Capa do post |
| `out/legenda_linkedin.md` | texto do post + procedência dos números | Publicação |

Duração alvo: **72 s** (2160 quadros a 30 fps). Nada acima de 80 s.

## Identidade (espelha `frontend/DESIGN.md`)

- Fundo **preto AMOLED `#000000`**. Teal `#2dd4bf` (fluido/dados, ações). Âmbar `#fbbf24` (carga,
  energia). Texto `#f4f4f5`; texto fraco `#a1a1aa`; grade `#18181b`; borda `#27272a`.
- Séries de gráfico (somente gráficos): 3ª série rosa `#f472b6`, 4ª zinco `#e4e4e7`.
- Tipografia: **Space Grotesk** (títulos, UI) e **JetBrains Mono** (todo número, unidade, rótulo
  técnico, código). Carregadas via `@remotion/google-fonts`.
- Colormap científico **Turbo** em qualquer campo. Proibido arco-íris/jet, índigo/violeta, gradientes
  "SaaS" roxos, glassmorphism genérico.
- Números em **pt-BR** (vírgula decimal, espaço fino antes de unidade, ponto de milhar `4 317`).
- Idioma dos textos: **português**. A interface capturada está em inglês — isso é esperado e não se
  traduz nem se esconde.

## Linguagem cinematográfica (o que faz este vídeo ser diferente do anterior)

1. **Câmera viva.** Nenhum plano estático: push-in lento (≤ 6 %), parallax de duas camadas
   (texto sobre captura), tilt sutil nas cartelas. Easing cúbico; nunca linear.
2. **Luz.** Bloom discreto no teal (glow de 8-16 px, opacidade ≤ 0,35), vinheta leve
   (≤ 12 %), grão de filme fino (opacidade ≤ 0,04) para unir cartela e captura de tela.
3. **Escrita progressiva.** Curvas se desenham; barras crescem com overshoot ≤ 4 %; números-herói
   fazem contagem **só no gancho**; nas demais cenas o valor aparece inteiro e **repousa ≥ 1,0 s**.
4. **Cortes no ritmo.** Cortes secos nos pontos de impacto; transições ≤ 400 ms (wipe teal de
   1 px que atravessa a tela, ou flash de 2 quadros a 8 % de branco — nunca dissolve longo).
5. **Profundidade de dados.** Fundo das cartelas com uma malha 3D de pontos/arestas (a grade do
   reservatório, derivada de `frontend/src/lib/reservoir-grids/*.json`, subamostrada) girando
   devagar a 6-10 % de opacidade — a marca é o dado, não um logotipo.
6. **Som.** Cama ambiente sintetizada (drone grave em Ré, harmônicos filtrados), sub-pulso a cada
   corte de impacto, whoosh curto nos wipes, "tick" suave nos números que repousam. Sem música
   com direitos de terceiros. Mix a −16 LUFS integrado, pico −1 dBTP. Versão muda também.

## Regra de honestidade (não negociável)

Todo número em tela vem de execução real e tem linha na tabela de procedência de
`video/legenda_linkedin.md` §4 ou em `resultados/**` / `data/**`. Base do MEF = **11,345 s**
(medida) → speedup GP **4 317×** (declarar as duas bases no rodapé do gancho e do Pareto, como
no vídeo anterior). Se um dado não existir, a cena não o menciona. Capturas de UI são do build
de produção local **após as correções de 22/09/2026** (nunca do site antigo, nunca em português).

## Roteiro (72 s)

| Cena | Tempo | Conteúdo | Origem |
|---|---|---|---|
| S1 Gancho | 0,0–7,0 | Preto. Uma curva teal de consolidação se desenha. Mono âmbar: `11,35 s` "cada simulação de elementos finitos". Corte seco: `2,63 ms` teal gigante "a mesma resposta, pelo modelo substituto". Contador até **4 317×**, parado de 5,9 a 7,0 s. Rodapé com as duas bases | `comparacao_modelos.json` |
| S2 Título | 7,0–12,0 | "Poro3D" em Space Grotesk 700 com push-in, malha do reservatório ao fundo; "Simulador web de poroelasticidade 3D · equações de Biot"; "2 TCCs · MBA USP/Esalq · Engenharia de Software + Data Science" | — |
| S3 Plataforma | 12,0–34,0 | Captura real: (a) herói 3D girando (Volve → Groningen via seta), (b) Enter the platform → dashboard, (c) solver: preset, propriedades, Run, (d) resultados: campo de pressão Turbo, timeline, troca de campo, perfis. Lower thirds: "Next.js 15 · React 19 · Three.js"; a geometria visível na tela; "FEniCSx no worker · Taylor-Hood P2-P1 · Euler implícito"; "campo de pressão · linha do tempo · perfis" | build local :3100 |
| S4 Física validada | 34,0–45,0 | Terzaghi · Mandel · Cryer: curvas MEF vs analítico se desenhando; `L2 = 0,48 %`, `0,39 %`, `0,98 %`; selo "3 de 3 abaixo de 2 %"; convergência de malha log-log | `resultados/{terzaghi,mandel,cryer}/summary.json` |
| S5 Dados | 45,0–52,0 | "500 simulações, zero falhas": nuvem LHS de 5 parâmetros se preenchendo; "HDF5 → Zarr · DVC + MinIO" | `data/training/fem/metadata.json` |
| S6 Modelos | 52,0–62,0 | Barras `GP 0,21 %` · `MLP 1,22 %` · `PINN 1,69 %` · `FNO 5,69 %` · `RF 6,21 %`; Pareto tempo × erro com `4 317×` e a conta `11 345 ms ÷ 2,63 ms`; Sobol "E domina o recalque (S1 = 0,94)" | `comparacao_modelos.csv`, `sobol_indices.json` |
| S7 Engenharia | 62,0–67,0 | Hexágono de portas e adaptadores montando (4 contextos); "313 testes · CI verde · MLflow + DVC + Dagster" | `cobertura-testes.txt`, ADR 001 |
| S8 Fecho | 67,0–72,0 | "Do solver ao artigo." → capas dos 2 TCCs (página 1 dos PDFs) → "Luís Gustavo Picolo" + mono `poroelasticidade-3d.vercel.app` + "MBA USP/Esalq · 2026", parado ≥ 3 s; fade 500 ms | `tcc/*.pdf` |

## Layout por formato

- **16:9**: tela cheia; texto em *lower third* (margem 96 px, faixa de 4 px teal como progresso no
  rodapé); capturas de UI em tela cheia com push-in.
- **1:1**: cartelas e gráficos sangram o quadro; capturas de UI entram **recortadas na região de
  interesse** em escala 1:1 de pixel (nunca encaixar 1920×1080 em 1080×608 — fica ilegível no
  celular). Título da cena numa faixa superior (Space Grotesk 44 px), legenda técnica numa faixa
  inferior (JetBrains Mono).

## Organização do projeto

```
video/cinematic/
  BRIEF.md            este documento
  src/theme.ts        tokens (cores, fontes, tamanhos) — fonte única
  src/timeline.ts     início/duração de cada cena em quadros — fonte única
  src/Root.tsx        registra as composições 16x9 e 1x1
  src/ui/             primitivos compartilhados (LowerThird, Progress, Grain, MeshBackdrop…)
  src/scenes/sN-*/    uma pasta por cena; exporta `Scene16x9` e `Scene1x1`
  src/data/           JSONs copiados de resultados/** com script `scripts/sync-data.mjs`
  footage/            PNG sequences e MP4 das capturas de UI (gerados; ignorados no git)
  scripts/            captura Playwright, geração de áudio, render, verificação ffprobe
  out/                entregáveis
```
