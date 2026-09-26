# Brag Plan: Poro3D

Run: `/brag --full` (fluxo completo, motor Hyperframes 0.8.78), 26/09/2026.
Skill: `D:\Temp\brag-skill` (latent-spaces/brag). Formatos: **square 1080×1080 (principal,
feed do LinkedIn)** e landscape 1920×1080. Textos em pt-BR; a interface capturada está em
inglês (esperado — não se traduz nem se esconde).

## What is this app?
Poro3D é um simulador web de poroelasticidade 3D (equações de Biot): você escolhe um
reservatório com geometria real, roda, e vê a pressão de poros evoluir quadro a quadro no
navegador — e o mesmo sistema virou dois TCCs do MBA USP/Esalq.

## The angle
Anúncio de resultado acadêmico com cara de trailer contido: não "olha meu app", e sim
"este número é real e a plataforma está no ar". O gancho é a corrida medida entre o MEF
(11,35 s por simulação) e o modelo substituto (2,63 ms): **4 317×**. Depois a prova de que
não é slide — a plataforma em uso, com reservatório real (Volve, Norne) e os 101 quadros da
pressão —, a física validada e, no fecho, as duas monografias. Tudo que é número tem fonte
(tabela no fim).

## Hook (first 2-3 seconds)
Preto AMOLED, a malha real do Volve girando a ~15 % ao fundo. Duas linhas disputam uma
corrida: "Elementos finitos" (âmbar) e "Modelo substituto" (teal). O teal termina
instantaneamente em **2,63 ms**; o âmbar ainda está contando e só chega a **11,35 s** em
1,7 s. Em 1,9 s **4 317×** bate no centro com "mais rápido · R² = 0,99999". O que prende:
dois números lado a lado, um terminando antes do outro começar de verdade.

## Key moments (the middle)
- O herói 3D do Volve (grade real, Equinor Open Data) e a troca para Norne pela própria seta
  da página — "geometria real de reservatórios públicos".
- Cursor escolhe o card Volve e clica **Run Simulation**; o botão vira "Simulation running…".
- O visualizador redesenhado: a pressão de poros no Volve passando pelos **101 quadros**
  (F 000 → F 100), com a rota declarada em tela: "rota analítica · Terzaghi 1D".
- Física validada: Terzaghi 0,48 % · Mandel 0,39 % · Cryer 0,98 % contra o critério de 2 %,
  selo "3 de 3 abaixo de 2 %"; rodapé "500 simulações · 5 modelos substitutos · 313 testes".

## Outro / punchline
"Dois TCCs. Um sistema." → capas reais (página 1) de Engenharia de Software e Data Science e
Analytics → "Luís Gustavo Picolo" · `poroelasticidade-3d.vercel.app` · "MBA USP/Esalq · 2026",
parado ≥ 3 s. Música desce sob o fecho.

## User flow worth showing
Entrada (landing com o reservatório real girando) → ação-chave (escolher Volve, **Run
Simulation**) → resultado (visualizador com a pressão evoluindo nos 101 quadros). Capturado do
build de produção do HEAD (`dc8fcbc`) servido em distDir isolado (`.next-brag`,
http://127.0.0.1:4330), via Playwright. Nenhum dado pessoal ou segredo aparece; o id da
simulação e o relógio da barra superior ficam fora dos recortes.

## Tone
- Preset: `cinematic` no gancho, com o ritmo de `polished` no restante.
- Creative direction: "sala de controle científica — trailer contido".
- Interpretation: é o anúncio sério de um resultado acadêmico, mas precisa parar o scroll:
  o gancho usa escala de trailer (número gigante, impacto grave, glow teal), e o resto usa
  a restrição do `polished` — uma ideia por cena, holds longos, transições curtas (≤ 0,4 s,
  wipe teal de 1 px / corte seco), sem humor forçado, sem linguagem de SaaS.

## Format: square — 1080x1080 (principal) · landscape — 1920x1080 (segunda entrega)
## Duration: 23,6 s

## Visual identity (from the project)
- Background: `#000000` (preto AMOLED, `--bg-base`)
- Accent: `#2dd4bf` (teal, `--accent-primary`); quente `#fbbf24` (âmbar, `--accent-warm`)
- Text: `#f4f4f5`; fraco `#a1a1aa`; grade `#18181b`; borda `#27272a`
- Display font: Space Grotesk (woff2 do próprio build do frontend, next/font)
- Body/data font: JetBrains Mono (todo número, unidade, rótulo técnico)
- Strongest visual element: a malha real do reservatório em colormap Turbo e o campo de
  pressão no visualizador. Rainbow/jet, índigo/violeta e gradiente "SaaS" proibidos.

## Share copy (draft)
Dois TCCs do MBA USP/Esalq, um sistema: o Poro3D resolve poroelasticidade 3D no navegador,
com geometria real de reservatórios, e o modelo substituto responde em 2,63 ms contra 11,35 s
do MEF — 4 317× mais rápido, com R² = 0,99999.

## Audio direction
- Role: cinematic support contido — cama musical baixa + 4-5 SFX grave/limpos.
- Music: `happy-beats-business-moves-vol-12-by-ende-dot-app.mp3` (ende.app / Sascha Ende),
  licença **CC BY 4.0** verificada em https://ende.app/en/standard-license em 26/09/2026
  (uso em vídeo de rede social permitido, comercial inclusive; crédito "nice but no longer
  required" — crédito incluído na share-copy por ser CC BY). É a faixa que a skill indica
  para `polished`/`cinematic` ("steady and clean").
- Music treatment: começa em 0 s com fade-in de 0,6 s, volume de cama ~0,30; a introdução
  da faixa é baixa (≈ −19 LUFS) e sobe em 8,74 s — exatamente no clique de Run. Fade-out
  nos últimos 1,6 s sob o fecho.
- Music cue guidance: preset lido
  (`assets/music/cues/happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.md`),
  tempo ≈ 110 BPM (batida ≈ 0,545 s). Strong cues usados: **8,74 s** (clique em Run Simulation),
  16,93 s na grade (selo "3 de 3 abaixo de 2 %"; o strong cue de 17,47 s foi descartado por
  legibilidade); grade de batidas 14,73 / 15,29 / 15,84 para as
  três linhas de validação (texto curto; o conjunto fica parado depois ≥ 2,6 s) e 20,19 s
  para o fecho com nome/URL.
- Audio-reactive treatment: sutil — o RMS/graves da música fazem a malha de pontos do
  reservatório ao fundo e o glow teal respirarem (±3-6 %). Sem barras, sem waveform.
- SFX posture: esparso, com peso (cinematic 2-3 grandes + cliques de UI reais).
- Audio-coupled moments: contador do MEF correndo (sem tick — já há música); impacto grave
  no 4 317×; cliques de mouse no card Volve e no Run (clique + impacto suave no Run); impacto suave na entrada do
  visualizador; sino grave no selo 3/3; sino baixo no fecho.
- Restraint rule: nada agudo repetido; nenhum SFX por linha de texto; nada mais alto que a
  voz do número-herói; nada de whoosh em toda transição.

## Storyboard

### Scene 1 — Gancho: a corrida — 4,2 s (0,0 → 4,2)
Malha de pontos do Volve (nós reais de `frontend/src/lib/reservoir-grids/volve.json`) girando
devagar ao fundo. Linha âmbar "Elementos finitos (FEniCSx)" com contador 0,00 s → **11,35 s**
e barra enchendo; linha teal "Modelo substituto (Processo Gaussiano)" que já entra pronta em
**2,63 ms**. Em 1,9 s **4 317×** bate grande no centro, "mais rápido · R² = 0,99999" em 2,3 s.
Rodapé mono desde 1,2 s, em duas linhas: "11,345 s ÷ 2,628 ms" / "MEF: média de 500 simulações · GP: média de 50 consultas" (revisão do crítico: o tempo do GP é a média de 50 consultas, `timing.n_runs = 50`, não das 500 simulações).
Sequential/interaction: yes — as duas linhas entram uma após a outra (0,15 / 0,35 s), o
contador corre, o número-herói bate; tudo fica parado até 4,2 s (4 317× lido por 2,3 s).
Audio intent: tensão mínima, depois peso.
Audio-coupled idea: impacto grave + sino baixo quando 4 317× bate.
Music: introdução da faixa, baixa.
Transition mood: hard → Scene 2 (wipe teal de 1 px).

### Scene 2 — Revelação: Poro3D, geometria real — 3,0 s (4,2 → 7,2)
Captura real do herói da landing: a grade do Volve em Turbo (recorte do canvas 3D). Título
"Poro3D" (Space Grotesk 700) + "Simulador web de poroelasticidade 3D" + chip mono
"geometria real · reservatórios públicos" (parado 2,4 s) e etiqueta com o nome do campo. Em 5,9 s
a captura passa para o campo seguinte da própria landing, **Norne** (etiqueta "Volve" → "Norne",
cada uma ≥ 1,1 s, com a atribuição exigida pelas licenças logo abaixo: "Equinor Open Data Licence" / "Equinor · OPM · ODbL 1.0"), capturado depois de um clique real
na seta "Next reservoir field". Sem cursor aqui: a seta fica fora do recorte 1:1, e desenhar
uma seta falsa seria redesenhar a UI.
Sequential/interaction: yes — troca Volve → Norne (dissolve curto, 0,35 s).
Audio intent: abrir o espaço, sensação de produto.
Audio-coupled idea: nenhum SFX (a música carrega).
Transition mood: clean → Scene 3.

### Scene 3 — Fluxo: escolher e rodar — 3,0 s (7,2 → 10,2)
Captura real de `/solver`: grade de reservatórios; o cursor clica o card **Volve** (7,75 s) e
o card fica selecionado. Corte para o rodapé do formulário: aviso "Analytical mode selected"
e o botão **Run Simulation**; clique em **8,74 s** (beat-locked) → "Simulation running…".
Legenda: "Escolha um reservatório real" → "Rode".
Sequential/interaction: yes — dois cliques simulados (card, botão).
Audio intent: tátil, preciso.
Audio-coupled idea: clique de mouse em cada ação; a música sobe no clique de Run.
Transition mood: hard → Scene 4.

### Scene 4 — Resultado: 101 quadros de pressão — 4,4 s (10,2 → 14,6)
O visualizador redesenhado com o Volve: pressão de poros passando por **todos os 101
quadros** (F 000 → F 100; 0,4 s parado no primeiro, 3,37 s a 30 fps, 0,63 s parado no
último). Rótulo "Pressão de poros · 101 quadros", contador mono de quadro, chip de
honestidade "rota analítica · Terzaghi 1D" e "Volve · geometria real".
Sequential/interaction: não (o próprio campo é a animação).
Audio intent: revelação.
Audio-coupled idea: impacto suave na entrada.
Transition mood: clean → Scene 5.

### Scene 5 — Prova: física validada — 4,2 s (14,6 → 18,8)
Título "Física validada · erro L2". Três linhas: Terzaghi **0,48 %**, Mandel **0,39 %**,
Cryer **0,98 %**, cada uma com barra proporcional contra a linha do critério de 2 %.
Selo **3 de 3 abaixo de 2 %** em 16,93 s (grade de batidas; o strong cue de 17,47 s deixaria o
selo só 1,3 s parado — a legibilidade venceu). Rodapé em duas linhas: "500 simulações
FEniCSx · 5 modelos substitutos" / "313 testes na suíte do backend" desde 16,3 s.
Sequential/interaction: yes — linhas na grade de batidas (14,73 / 15,29 / 15,84), depois
o conjunto inteiro parado ≥ 2,9 s.
Audio intent: confirmação.
Audio-coupled idea: sino grave no selo.
Transition mood: clean → Scene 6.

### Scene 6 — Fecho: dois TCCs, um sistema — 4,8 s (18,8 → 23,6)
"Dois TCCs. Um sistema." → capas reais (página 1) de `tcc/TCC_Engenharia_de_Software.pdf` e
`tcc/TCC_Data_Science.pdf` entram lado a lado com rótulos "Engenharia de Software" e
"Data Science e Analytics" → em 20,19 s o lockup: "Luís Gustavo Picolo",
`poroelasticidade-3d.vercel.app`, "MBA USP/Esalq · 2026" — parado até o fim (3,4 s).
Sequential/interaction: yes — capas uma a uma; lockup.
Audio intent: resolução, calma.
Audio-coupled idea: sino baixo no lockup; música em fade-out.
Transition mood: termina no lockup (sem preto).

**Music mood for this video:** cinematic contido (cama limpa, ~110 BPM)
**Audio summary:** introdução baixa sob a corrida, impacto no 4 317×, a música sobe no clique
de Run, sino no selo 3/3, fade-out sob o lockup.

## Duração (conferida)
4,2 + 3,0 + 3,0 + 4,4 + 4,2 + 4,8 = **23,6 s** (dentro de 18–25 s).

## Procedência dos números em tela
| Em tela | Valor bruto | Fonte |
|---|---|---|
| 11,35 s · 11,345 s | 11.345036459 | `resultados/ml/comparacao/comparacao_modelos.json` · `baseline_fem.media_sample_wall_time_s_h5` (= `data/training/fem/metadata.json` · `wall_time_mean_s`) |
| 2,63 ms · 2,628 ms | 2.627724100 | idem · `modelos.gp.timing.t_per_sample_ms_mean` (média de `n_runs = 50` consultas, batch 1, após 10 de aquecimento) |
| "média de 50 consultas" | 50 | idem · `modelos.gp.timing.n_runs` |
| 4 317× | 4317,44 | calculado dos dois campos acima (base medida, conservadora — ver `video/cinematic/out/legenda_linkedin.md` §5) |
| R² = 0,99999 | 0.99998937 | idem · `modelos.gp.fields_test.aggregate.r2` |
| 500 simulações | 500 (0 falhas) | `data/training/fem/metadata.json` · `n_samples` / `failed_samples` |
| Terzaghi 0,48 % | 0.004764 | `resultados/terzaghi/summary.json` · último de `convergence.l2_aggregate` |
| Mandel 0,39 % | 0.0038949 | `resultados/mandel/summary.json` · `finest_l2_aggregate` |
| Cryer 0,98 % | 0.0097922 | `resultados/cryer/summary.json` · `finest_l2_center` |
| critério 2 % · "3 de 3" | — | critério fixado pelo projeto (legenda §5, S4) |
| 5 modelos substitutos | gp, mlp, rf, pinn, fno (5 aprovados) | `comparacao_modelos.json` · `modelos` / `aprovacao.n_aprovados` |
| 313 testes | "313 passed" (09/07/2026) | `resultados/arquitetura/cobertura-testes.txt` |
| 101 quadros · F 000 → F 100 | "Completed · 101/101 frames" | lido na tela do visualizador capturado (HEAD `dc8fcbc`) |
| Volve / Norne, "Equinor Open Data" / "OPM" | — | atribuição exibida pela própria landing (hero) |

## Entrega (26/09/2026)
- `brag.mp4` — square 1080×1080 (principal) · `brag-landscape.mp4` — 1920×1080. Ambos 708 quadros
  a 30 fps (23,6 s de vídeo), H.264 yuv420p + AAC 48 kHz, −16,1 LUFS integrado, true peak −1,5 / −1,4 dBTP
  (`scripts/finish.sh`: loudnorm em duas passadas com TP −1,5 + limitador a −2 dBFS, folga para o AAC, depois o pôster como quadro 0).
- Pôster: `brag.jpg` / `brag-landscape.jpg`, quadro de 3,3 s (4 317× assentado, as duas linhas
  completas), gravado como quadro 0 dos dois MP4.
- Gate: `npx hyperframes check` sem erros nos dois projetos (8 avisos de lint, todos
  estruturais — arquivo monolítico/sem sub-composições —, 0 achados de layout, 8/8 textos
  WCAG AA). Renderizado com `hyperframes render --quality delivery` (Hyperframes 0.8.78).
- Capas renderizadas por último, depois da regeneração dos PDFs às 15:44/15:53 (página 1
  conferida pixel a pixel antes da entrega). A linha de rodapé com e-mail foi apagada só na
  imagem (redação em memória; o PDF não é tocado).
- Reprodução: `python scripts/prep_assets.py` (precisa das capturas em `D:/Temp/brag/cap/final`)
  → `node composition/build.mjs` → `npx hyperframes check` / `render` em `composition/square` e
  `composition/landscape` → `bash scripts/finish.sh brag.mp4 brag.jpg 3.3`.

## Revisão do crítico (26/09/2026)
- Todos os números em tela reconferidos contra as fontes (tabela acima): batem.
- Rodapé de S1 corrigido: o texto antigo dizia "tempo médio medido nas 500 simulações", mas só o
  tempo do MEF vem das 500 simulações; o do GP é a média de 50 consultas (`timing.n_runs`). Agora
  são duas linhas: "11,345 s ÷ 2,628 ms" / "MEF: média de 500 simulações · GP: média de 50 consultas".
- Áudio: o landscape saía com true peak −0,9 dBTP (acima do teto de −1). `finish.sh` passou a
  mirar −1,5 dBTP com limitador a −2 dBFS; resultado −16,1 LUFS, −1,5 / −1,4 dBTP. Transientes
  conferidos contra a trilha pura: não há estalos vindos dos SFX.
- `share-copy.txt` reescrita para um leitor de fora ("simulação por elementos finitos" em vez de "MEF").
- `hyperframes check` depois da mudança: 0 erros, layout 0, contraste 9/9 AA, nos dois formatos.
