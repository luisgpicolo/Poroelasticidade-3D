# DESIGN.md — Identidade visual do Poroelasticidade-3D

## Simulation workspace update — 2026-09-05

The current user request supersedes the floating-panel and atmosphere rules
below: use a pure black AMOLED background, with no scanlines or grain. Keep a
single persistent WebGL canvas in a measured center slot. On desktop, pressure,
displacement and von Mises time histories live on the left; profiles, maps,
tables and inspection live on the right. On narrow screens, stack the panels
below the stage. Never cover geometry with instruments or boundary-condition text.

New-simulation selection uses searchable reservoir cards and a matching structural
preview. Explicitly distinguish open-data geometry from parametric examples;
regional atlas formations have illustrative material properties.
Selected FE type must survive API serialization, cache replay and rendering.
Quadratic display meshes include their actual additional interpolation nodes.

## Current local frontend direction — 2026-09-04

The user's current instructions supersede the historical language and opening
rules below: all product copy and number/date formatting are English. This
revision is developed and checked locally. The user subsequently authorized
commit and push to main after preserving the final cloud version in a verified
backup; see `../LOCAL-CHANGES.md` for the integration record.

Keep the AMOLED/teal/amber visual system and Space Grotesk/JetBrains Mono. The
header's rotating mark projects the exact opening solid into SVG without adding
a WebGL context. The reservoir interaction reveals triangular edges with a
movement-driven frost trail and waves following mesh connectivity. Stationary
raycasts during orbit do not emit. Reduced motion retains the static material.
The next-field control is circular, visible, and separated from the right edge.
The introduction credits Luís Gustavo Picolo and his ongoing USP/ESALQ MBA
studies; first-use guidance is three clear actions before advanced workbenches.

> **Leia este arquivo antes de criar ou alterar QUALQUER interface.**
> Ele existe para impedir a regressão ao "look default de IA" (indigo + Inter +
> cards cinza), e para que a arquitetura da Sala de Controle não seja desfeita
> por engano na primeira tela nova.
>
> **Especificação que originou esta versão:**
> `docs/superpowers/specs/2026-09-03-sala-de-controle-design.md`, materializada
> pelo plano `docs/superpowers/plans/2026-09-03-sala-de-controle.md`.
> `frontend/PREMIUM-REDESIGN-PLAN.md` é a auditoria anterior (commit base
> `b062a12`), mantida como registro histórico — **está superada** por esta
> versão em tudo que diz sobre arquitetura de páginas.

## 1. Conceito: "Sala de Controle"

O app **não tem páginas**. Tem um campo tridimensional permanente e um cromo que
flutua sobre ele.

A interface é um **instrumento de medição**, não um site. Referências: painel do
ParaView/Petrel, osciloscópios, cluster de instrumentos industriais, e o rigor
tipográfico do Blender. Fundo preto verdadeiro (AMOLED), dados em destaque,
cromo discreto, leituras numéricas em mono.

O que mudou em relação à versão anterior deste documento — que descrevia uma
"bancada" feita de páginas com cabeçalho, contêiner e cards:

| Antes | Agora |
|---|---|
| Cada rota desenhava seu fundo, título e contêiner | O `ModeSurface` desenha; a rota só entrega conteúdo |
| Cada rota montava o próprio `<Canvas>` | **Um** `<Canvas>` no layout raiz, que nunca desmonta |
| Navegar destruía e recriava a cena 3D | Navegar muda o que o palco mostra, não o palco |
| A rota mandava na tela | A rota **declara uma intenção**; o cromo decide |

### O palco é o chão

`components/stage/field-stage.tsx` monta o único `<Canvas>` do produto, dentro de
`components/layout/control-room.tsx`, no layout raiz. Ele sobrevive a toda
navegação. Isso é o que permite a câmera manter o enquadramento entre rotas e a
malha não recarregar a cada clique — e é o que impõe as regras da seção 6.

### A rota declara, não desenha

Toda rota chama, no topo do componente:

```tsx
useStageIntent({ specimen, hud, surface });
```

| Eixo | Valores | Significado |
|---|---|---|
| `specimen` | `none` · `current` | o que o palco mostra |
| `hud` | `none` · `minimal` · `full` | quanta leitura flutua sobre o campo |
| `surface` | `transparent` · `glass-dock` · `glass-full` | quanto do campo o conteúdo cobre |

Intenções em vigor:

| Rota | specimen | hud | surface |
|---|---|---|---|
| `/` | `none` | `none` | `transparent` |
| `/simulations/[id]` | `current` | `full` | `transparent` |
| `/dashboard` `/analytics` `/experiments` `/optimization` `/sensitivity` `/surrogate` `/timeseries` | `current` | `minimal` | `glass-dock` |
| `/simulations` | `none` | `minimal` | `glass-full` |
| `/solver` | `none` | `minimal` | `glass-full` |
| `/settings` | `none` | `none` | `glass-full` |
| `/info` | `none` | `none` | `glass-full` |

**`glass-full` e `specimen` não combinam.** Medido a 1440×900: o painel
`glass-full` cobre **84% da tela** com `rgba(6,6,8,0.62)` e `blur(24px)`.
Declarar um espécime por baixo carrega a malha inteira e a renderiza a 60 fps
para produzir um borrão nas tiras de borda. As duas rotas que faziam isso
(`/solver`, `/simulations`) passaram a `none`. Se uma rota precisa mesmo do
campo, ela quer `glass-dock` ou `transparent`, não `glass-full`.

`useStageIntent` usa **efeito de layout isomórfico**, não `useEffect`. Com
`useEffect` a intenção só se aplicaria depois da pintura, e a rota nova exibiria
por um quadro o HUD da rota anterior. Isso é semântica do React, não um acaso de
temporização: não troque de volta.

### A abertura (`overture`) e o herói

A store do palco tem um terceiro eixo, `overture: "opening" | "platform"`.
A rota `/` declara `opening`; todas as outras, `platform` (padrão). Em
`opening` o `ControlRoom` **vela o cromo** — espinha, telemetria e trilho saem
por `opacity`/`translate` e ficam `inert` + `aria-hidden`, para o teclado não
cair em botão invisível. Ao rolar além do limiar (com histerese, em
`hero/overture-scroll.ts`), vira `platform` e o cromo volta.

- **O primeiro HTML já sai velado.** A intenção é decidida no servidor a
  partir da rota, não só num efeito de layout — senão o cromo piscava entre
  o SSR e a hidratação. Provado por `curl` do HTML de `/` (com `/dashboard`
  como controle) e por `renderToStaticMarkup`.
- **O ícone da abertura é um sólido 3D dentro do canvas do herói**
  (`hero/mark-solid.ts`): a mesma silhueta de `MARK_POINTS` extrudada por
  `MARK_DEPTH`, com o **mesmo material e a mesma normalização** do campo. Ele
  gira, cresce e faz crossfade no campo — um objeto só, sem corte, sem canvas
  novo (`canvasMounts` continua 2). O `Mark` SVG é só para espinha,
  telemetria e favicon.
- **A câmera cresce, a malha não.** O campo passou de 33 % para 56 % da
  largura útil (medido por pixel e por projeção analítica em `framing.ts`)
  movendo a câmera de 4,09 para 2,62. Escalar a geometria quebraria o alcance
  do efeito de mouse, que mede distâncias em unidades de malha.
- **A roda sempre rola a página.** Não há zoom pela roda nem botões de zoom:
  zoom e rolagem no mesmo gesto foram rejeitados pelo dono.
- **Um controle só à direita:** `NextFieldArrow`, 44×44 no centro vertical da
  borda direita, Liquid Glass leve, `aria-label="Próximo campo"`, ciclo pelos
  **cinco campos com malha real** (Volve, Norne, Groningen, Namorado,
  Johansen). Os cinco presets paramétricos **não** entram na abertura: domo
  procedural com leituras em mono tabular ao lado seria geometria inventada
  com tipografia de medição.
- **Leituras, crédito e licença viajam com a grade** (`HeroGrid`): trocar de
  campo troca os números e a atribuição juntos.

### Ponteiro: o invólucro do cromo é transparente por padrão

`control-room.tsx` envolve o cromo num `absolute inset-0` com
`pointer-events-none`, e **cada peça recupera o ponteiro** com
`pointer-events-auto`. Sem isso o invólucro cobre a tela inteira e rouba todo
clique do `<canvas>` — inclusive nas áreas vazias onde nada é desenhado.

Consequência que já custou uma regressão: uma rota `surface: "transparent"` não
ganha invólucro nenhum e **herda o `pointer-events-none`**. Se você criar uma
rota transparente, garanta que o conteúdo dela recupera o ponteiro — e que as
áreas vazias continuam deixando o clique passar para o campo.

### A marca é o campo, não um símbolo

A marca do produto (`components/ui/mark.tsx`) é a **silhueta real do campo de
Volve**: o contorno do lobo principal da máscara de células ativas de
`lib/reservoir-grids/volve.json` — as mesmas 931 células (40,5%) que o herói
anuncia em tela. Ela é **gerada**, não desenhada: `scripts/gerar-marca.mjs` lê a
máscara, aplica abertura morfológica de raio 1 (que mata os apêndices de 1–2
células — a 18 px uma célula vale 0,36 px), pega o maior componente 4-conexo,
traça o contorno e simplifica por Ramer–Douglas–Peucker. A saída é
`lib/mark-silhouette.ts`, que **não se edita à mão**; `npm run marca:check`
acusa divergência.

Isso é a §5 aplicada à identidade: num produto onde nenhum número é inventado, o
logo também não pode ser. O hexágono de contorno que vivia na espinha era
desenho genérico e saiu.

**"3D" aqui é leitura de volume, não WebGL.** A marca lê como sólido por três
camadas de SVG — sombra, lateral extrudada e face de topo, todas o *mesmo* `d`
transladado por `MARK_DEPTH`. Um terceiro `<canvas>` para um ícone de 18 px
contrariaria a §7 (um só contexto WebGL) e a métrica `canvasMounts` por um
ganho que o SVG já entrega.

**A face de topo é Turbo**, gerada pelo mesmo `interpolateTurbo` da malha e da
chapa (§4), sobre a faixa `MARK_TURBO_RANGE` — raso em cima, profundo embaixo,
a mesma direção que `hero/volve-geometry.ts` dá à profundidade. As laterais são
token (`--accent-pressed`). O favicon (`app/icon.svg`) sai do mesmo gerador; ali
as cores são literais **porque o cromo do navegador não resolve `var(--...)`**,
mas os literais são lidos de `globals.css`, não digitados.

## 1b. A marca é dado, não ilustração

O ícone do projeto é a **silhueta real do campo de Volve** — o mesmo
reservatório que abre o site — extraída da máscara de células ativas de
`src/lib/reservoir-grids/volve.json` (46×50, 931 ativas = 40,5 %, os mesmos
40,5 % que o herói exibe). Nada nele é desenhado à mão: o contorno sai de
`scripts/gerar-marca.mjs`, é determinístico e tem teste fixando o número de
vértices (21) e alguns pontos, para que a marca não mude sozinha se alguém
mexer no gerador.

- **Componente:** `import { Mark } from "@/components/ui/mark"` —
  `<Mark />` (18 px) ou `<Mark size={200} />`. Quadrado, nunca distorce; o
  bloco pintado ocupa 87,5 % da largura e 79 % da altura. `aria-hidden` sempre:
  o nome acessível vem do contêiner. **Sem animação própria** — anime o
  contêiner por `opacity`/`transform`, nunca os `path`.
- **Constantes públicas** em `@/lib/mark-silhouette`: `MARK_PATH`,
  `MARK_POINTS`, `MARK_VIEW` (24), `MARK_DEPTH` (2,4), `MARK_BOUNDS`,
  `MARK_TURBO_RANGE`, `MARK_GRADIENT_STOPS`, `MARK_SOURCE`.
- **Leitura de sólido sem WebGL:** três camadas (topo em Turbo, lateral
  extrudada, sombra). Um `<canvas>` para um ícone de 18 px seria a decisão
  errada — `canvasMounts` é métrica rastreada e está em 2.
- **Por que a cauda não aparece:** ela é 4-conexa ao lobo, então "maior
  componente" não a remove. Uma abertura morfológica r=1 a descarta; mantê-la
  esticaria a caixa de 26×42 para 38×50 e encolheria o lobo em 32 % a 18 px.
- **Faixa Turbo 0,32–0,86, deliberada.** 0,30–0,62 vira "borrão verde" — a
  queixa que derrubou o hexágono. Se a marca grande parecer laranja demais,
  0,30–0,70 é o meio-termo medido; é uma constante no gerador.
- **Favicon** `src/app/icon.svg` vem da mesma silhueta e carrega três cores
  **literais** (o cromo do navegador não resolve `var()`); um teste as compara
  com `globals.css`, e o medidor de dívida agora varre `.svg`.

## 2. Paleta (tokens em `src/app/globals.css` — fonte única da verdade)

| Papel | Token | Valor | Uso |
|---|---|---|---|
| Base | `--bg-base` | `#000000` | Preto AMOLED verdadeiro (deliberado — não mudar) |
| **Acento primário** | `--accent-primary` | `#2dd4bf` (teal) | Ações, seleção, foco. *Identidade: fluido na rocha* |
| Acento quente | `--accent-warm` | `#fbbf24` (âmbar) | Cargas, destaques físicos (setas de compressão 3D) |
| Em execução | `--status-running` | `#22d3ee` (ciano) | Estados ativos |
| Sucesso / Aviso / Erro | tokens de status | verde / âmbar / vermelho | Semântica fixa |

**Proibido:** `#6366f1` `#5b5bd6` `#3e63dd` `#8b5cf6` `#8b8bf5` `#3b82f6`
(indigo/violeta/azul — o default de IA), gradientes arco-íris em dados, cores
fora dos tokens.

Proibido **em qualquer notação**: `rgba(59,130,246,0.15)` é o mesmo `#3b82f6`
escrito por extenso, e escapou do detector de dívida por meses porque ele só
olhava hex. O `scripts/debt-report.mjs` agora cobre as duas formas.

**Fallback de variável é código, e conta.** `var(--accent-primary, #3b82f6)`
carrega a cor proibida ainda que ela nunca pinte. Os tokens desta tabela estão
todos definidos no `:root`, então o fallback é inalcançável — **escreva
`var(--accent-primary)` e pronto**.

**Exceção de SÉRIE DE DADOS (segunda e última permitida fora dos tokens):**
gráficos estáticos e de vídeo que precisem de mais de duas séries usam, como
terceira e quarta cores, rosa `#f472b6` e zinco `#e4e4e7`. Motivo: três
benchmarks (Terzaghi/Mandel/Cryer) e quatro perfis de `Tv` não cabem em teal +
âmbar sem perder discriminabilidade, e dessaturar o teal produziria duas séries
quase idênticas. Vale **só para séries de gráfico** — nunca para cromo,
componentes ou destaque de marca. Fonte única: `SERIES` em
`video/scripts/estilo_video.py`; registro em `video/roteiro.md`.

## 3. Tipografia (via `next/font` em `layout.tsx`)

- **Space Grotesk** (`--font-sans`) — UI, títulos. Voz técnico-geométrica.
- **JetBrains Mono** (`--font-mono`) — TODA leitura numérica, logs, unidades,
  coordenadas, badges de BC. Números tabulares globais (`tabular-nums`).
- Nunca Inter/system como identidade. Hierarquia por peso e tamanho.

**Armadilha medida, e a única forma correta de usar os tamanhos.** Os tokens
`--text-*` moram no `:root`, **não** no `@theme`. Logo `text-base` do Tailwind
aplica o default dele (1rem = 16 px) para o tamanho, e só a **cor** vem do
token. Onze elementos já renderizaram 23% maiores que o pretendido com `tsc`,
`eslint` e testes todos verdes — nenhum gate pega isso.

```
❌ className="text-base"                         → 16px
✅ className="text-[length:var(--text-base)]"    → 13px
```

## 4. Visualização científica

- **Colormap: Turbo** (`d3-scale-chromatic`), e só ele. Rainbow/jet é proibido
  (não é perceptualmente uniforme). A legenda **tem de ser gerada do mesmo
  interpolador** do mesh ou da chapa — nunca de um gradiente CSS escrito à mão,
  que mentiria sobre o mapeamento.
- **Chapa espaço-tempo** (`components/analysis/space-time-plate.tsx`) é o painel
  de análise: colunas = passos de tempo, linhas = profundidade (topo em cima),
  cor = campo em Turbo. Cursor vertical no passo corrente, fatia lateral com o
  perfil do instante, barra de cor rotulada nos extremos **brutos** (unidade
  real, não normalizada).
- **Efeito de mouse do herói = igloo.inc, lido no bundle deles** (não de
  memória — as duas primeiras versões descritas de memória foram rejeitadas).
  São dois sistemas somados, e **nenhum pinta cor**:
  1. *mouseFrost*: um buffer ping-pong (2× 512², half-float — em RGBA8 o
     decaimento de 0,985/quadro cai abaixo de 1/255 e a mancha gruda) onde o
     cursor pinta um **segmento** prev→atual com raio ligado à **velocidade**;
     cada quadro o buffer se **propaga** (max dos 4 vizinhos + centro), é
     advectado por ruído e decai; o canal `g` guarda a **frente de onda**
     (valor − anterior). O material do campo lê esse buffer e **perturba a
     normal e o offset de refração** — a superfície ondula/refrata onde a onda
     passa. Referência em CPU e constantes em `lib/splat-field.ts`; GLSL em
     `lib/glsl/splat.glsl.ts`; paridade GLSL×CPU provada num caso plantado
     dentro da tolerância do half-float.
  2. *plexus*: a partir do vértice mais próximo do hit, uma frente avança pelo
     grafo da malha (0,35 s por salto) acendendo as **arestas baricêntricas**
     e decaindo atrás — é a "malha triangulada percorrida". `lib/plexus-front.ts`.
  Prova de matiz obrigatória a cada mudança: a única operação de cor é
  `c' = c + lift·(1−c)`, idêntica nos três canais (algébrica, 2048 amostras) e
  na GPU (desvio ≤ arredondamento float32). O efeito **escurece** parte do que
  toca — desloca luz, não a soma. Custo medido: +0,06 ms/quadro a 1080p.
  Com `prefers-reduced-motion`: sem propagação nem rastro, só o traço estático.
  **Limitação conhecida — a parede vertical do sólido:** as UVs planares
  vêm dos bounds em XZ, então na lateral 1 UV vale ~15.351 px (contra 861 na
  horizontal): arrastar sobre a parede não pinta, e nenhuma constante corrige
  — precisaria de UV por face. **Diferença deliberada do bundle:** o `max` do
  igloo exclui o texel central (é o decaimento espacial deles); aqui ele
  entra, porque na grade de CPU excluí-lo faz o rastro piscar em xadrez.
  **Calibração é o botão sensível:** o portão de velocidade do igloo foi
  ajustado para o objeto deles; aqui `SPLAT_RADIUS_EDGE_LOW`/
  `CURSOR_VELOCITY_GAIN` decidem se movimento humano normal já pinta.
- Viewer 3D: faces de BC em teal (drenado) e vermelho (engastado); setas de
  carga em âmbar. Exagero vertical sempre rotulado "(visual)".
- **Exceção cartesiana (única permitida fora dos tokens):** a tríade de eixos
  X/Y/Z usa vermelho/verde/azul (`#e5484d`/`#4ade80`/`#60a5fa`) — convenção
  universal (ParaView, Blender). São literais porque vão para materiais WebGL,
  que não resolvem `var(--...)`. Fonte única: `AXIS_TRIAD` em `vtk-viewer.tsx`.
  Não usar esses valores em cromo, dados ou UI.

## 5. Dado honesto — a restrição que não se negocia

Cor e tipografia de instrumento são convincentes por natureza: uma célula
pintada ou um número em mono tabular **parecem medição**. Por isso:

1. **Zero número, série ou sparkline inventado.** Sem `Math.random()` em caminho
   de dado, em lugar nenhum.
2. **Ausência de dado é travessão `—`, nunca zero.** `0` afirma "medi e deu
   zero", que é coisa diferente de "não sei". Um contador que cai para `0`
   quando a API falha está mentindo com a mesma tipografia de um número real.
3. **`--` (dois hifens) não é travessão.** Alinha diferente em fonte tabular e
   não lê como ausência para leitor de tela. Use `—`.
4. **Lista vazia é medição legítima** e continua desenhando `0`. Separe os dois
   casos: falha de rede → `—`; resposta dizendo "nenhum" → `0`.
5. **`NaN` na grade da chapa é ausência**, e a célula **não recebe cor do
   Turbo** — sai hachurada. `interpolateTurbo(NaN)` devolve lixo, e pintar lixo
   com cara de medição é o pior caso desta seção.
6. Toda tela de dados tem os três estados: carregando, vazio **desenhado**, e
   erro com `OfflineInstrument`.
7. **Rota de API nunca fabrica resultado.** `GET …/simulations/[id]/mesh` e
   `/probes` chegaram a inventar uma simulação de 1×1×1 m quando o registro não
   existia nesta instância e responder **200** com a malha dela — um cubo
   indistinguível de dado real, e foi o cubo que apareceu nos reservatórios
   reais. A motivação (na Vercel, `POST` e `GET` podem cair em lambdas
   diferentes) era legítima; a resposta certa é **404 com motivo**
   (`not_found_on_this_instance`) — o cliente já regenera pela receita antes
   de chegar à rota. Simulação registrada **sem geometria** é **422**, não cubo
   unitário. Há teste de contrato em `tests/app/api/mesh-routes-honesty.test.ts`.
7. **Quadro não é passo.** Uma execução de 50 passos costuma ter menos de 51
   quadros de animação: `terzaghi-solver` calcula os campos por nó só dentro de
   um orçamento de amostras, e uma malha de 46.965 nós (Volve) o esgota em 7
   instantes. Isso é legítimo — mentir sobre isso não é. O trilho mostrava
   `F 0/6 · 50 passos`: o número pedido em mono tabular ao lado da contagem
   real, sem dizer que eram grandezas diferentes. **Sempre que houver menos
   quadros que passos, a tela diz quantos foram pedidos, quantos existem e por
   quê** — `lib/frame-budget.ts` é a fonte única dessa frase, e a regeneração
   do `mesh-store` NÃO fecha essa lacuna (mesma função, mesma entrada, mesmos
   quadros).

## 6. Regras de implementação

1. **Tokens, sempre.** Nenhuma cor, raio ou espaçamento hardcoded em código
   novo.
2. **Sem `style={{}}` em código novo** quando houver alternativa — Tailwind
   (v4) e primitivos. Hover/focus/active em **CSS**
   (`:hover`/`:focus-visible`/`:active`), nunca `onMouseEnter` para estilo.
3. **Primitivos antes de páginas.** `components/ui/` tem `MicroLabel`,
   `HudText`, `ChannelReadout`, `GlassPanel`, `OfflineInstrument`,
   `AnimatedValue`, `Button`, `StatusDot`. Componha; não recrie.
4. **PT-BR com acentuação correta** em toda UI e em todo comentário e mensagem
   de commit. Termos consagrados em inglês são aceitos: solver, surrogate,
   speedup, benchmark, e os nomes de campo Displacement / Pressure / Von Mises.
5. **Movimento: só `opacity` e `transform`.** Uma exceção conhecida e
   deliberada: `.chart-reveal` (10 usos em 4 rotas) anima `clip-path: inset()`
   por 500 ms na entrada dos gráficos. Ela **não** foi convertida, e o motivo
   importa: converter exige trocar 10 call-sites e o efeito é identidade do
   desenho, então a troca só entra depois de medir que ela custa alguma coisa.
   A medição não foi feita porque exige um navegador **visível** — painel
   oculto estrangula o `requestAnimationFrame`, e o número que sai mede o
   estrangulamento, não a animação. Quem for medir: gravar os deltas de quadro
   durante o reveal em `/analytics` e `/optimization`, com controle sem
   animação na mesma sessão. Se p95 e pior caso empatarem com o controle,
   documentar como exceção definitiva; se destoarem, converter para `opacity`.
   A regra atrás disso é a mesma que já custou uma rodada aqui: **alterar sem
   medir é o mesmo erro que otimizar sem medir.** Não anime `clip-path`, `height`,
   `width`, nem atributo SVG bruto — inclusive por biblioteca: o Recharts anima
   `height`/`y` em atributo, então `isAnimationActive={false}` é obrigatório.
   Respeitar `prefers-reduced-motion`.
6. **Botão primário: preto sobre teal** (`bg-accent text-base`), nunca branco
   sobre teal. Alvo ≥ 44 px.
7. **O `@layer base` do reset é estrutural.** O reset `* { margin:0; padding:0 }`
   **tem** de ficar dentro de `@layer base`. Fora de camada ele vence todo
   utilitário de espaçamento do Tailwind na cascata, e `p-4` passa a valer
   `padding: 0px` em silêncio, com os testes verdes — porque eles verificam
   `className`, não estilo computado. Já aconteceu; há teste de regressão em
   `tests/lib/tokens.test.ts`.

## 7. Regras do palco permanente

O `<Canvas>` nunca desmonta. Isso troca uma classe de problema por outra, e as
novas são silenciosas:

1. **Descarte é sua responsabilidade.** Geometrias, materiais e atributos do
   three.js não são coletados pelo GC. Antes, desmontar o canvas a cada rota
   chamava `forceContextLoss()` e limpava tudo; agora **nada limpa sozinho**.
   Um vazamento aqui deixou de durar o tempo da rota e passa a durar o tempo da
   aba. Atenção especial a `<primitive>`: o React Three Fiber **nunca** o
   descarta.
2. **Uma falha no palco não pode derrubar o app.** O `FieldStage` mora no layout
   raiz: sem fronteira de erro própria, um `TypeError` dentro dele sobe até a
   fronteira da aplicação e leva junto a espinha e o trilho de tempo — a tela
   inteira vira fallback, sem como navegar para fora.
3. **Valide a malha antes de indexá-la.** Um `poro3d_mesh_<id>` truncado por
   cota do localStorage tem `vertices` e não tem `fields`.
4. **Falha de carga precisa aparecer.** Uma malha que responde 500 desenha uma
   grade vazia indistinguível de "nenhuma simulação selecionada". Consuma o
   `error` do `useStageMesh`, não só o `meshData`.

## 8. Dívidas conhecidas

Números medidos por `npm run debt` (o script é a fonte, não esta tabela).

- `style={{}}` inline herdados: **374**, contra ~1.250 no início. O grosso do
  que resta está em componentes compartilhados que nunca entraram no escopo de
  uma rota (`vtk-viewer`, `property-editor`, seletores de fluido e rocha).
- `hardcodedHex`: **284** — cores literais que ainda não viraram token. Nenhuma
  delas está na lista de proibidas (`forbiddenHex: 0`).
- `solver/page.tsx` continua grande; a poda de quota do localStorage mudou de
  arquivo mas não de forma.
- **Cache de malha: o carimbo `_schema` não é forçado por tipo.** O cache do
  `localStorage` versiona as entradas (`MESH_CACHE_SCHEMA`) e trata entrada
  sem versão como inválida no caminho regenerável — foi isso que impediu um
  cache podado pelo código antigo de vencer a regeneração. Mas só quem grava
  por `persistResultsToLocalStorage` carimba; `MeshPayload` não declara o
  campo. Um produtor futuro que esqueça o carimbo não exibe dado errado (o
  pior caso é regenerar de novo), mas paga a regeneração toda visita.
- **A11y — `role="button"` em `<tr>`** (`analytics`, `surrogate`,
  `optimization`): as linhas expansíveis têm `tabIndex`, `aria-expanded`,
  rótulo descritivo, `onKeyDown` com Enter e Espaço, e foco visível — não há
  armadilha de teclado. O defeito é semântico: `role="button"` **substitui** o
  `role="row"`, e o leitor de tela perde a linha no modo de navegação por
  tabela. Consertar direito é reestruturar as três tabelas (botão dentro da
  célula, linha preservada), não trocar um atributo.
- **A11y — o campo 3D é só-mouse.** O R3F não põe `tabIndex` no canvas e o
  `keyEvents` do `OrbitControls` é `false` por padrão. O conteúdo principal do
  produto não é alcançável por teclado, e o HUD não expõe valor em texto
  equivalente.
