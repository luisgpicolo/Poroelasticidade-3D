# PREMIUM-REDESIGN-PLAN.md — Plano executável de redesign premium do frontend

> **STATUS (2026-07-04):** Fases **1–6 IMPLEMENTADAS** (commits `0436dbd` = F1-3, `e286d1c` = F4-6).
> F1-3: identidade/cores/PT-BR/científica; tokens v2 + `@theme` + primitivos `ui/` + chart kit;
> transições de rota, status bar, sidebar seccionada, ⌘K, hero spec-readout. F4-6: galeria de
> reservatórios com minimapa Turbo, log-console, readout STANDBY, osciloscópio, BC-diagram
> (solver); gizmo/screenshot/fullscreen, viewfinder, legenda com marcador de frame, câmera com
> damping, timeline LCD (viewer); tornado Sobol, Pareto ligado, tabelas numéricas,
> OfflineInstrument (analytics). Tudo verificado sem compilador (3 agentes adversariais:
> TS/design/testes) e validado por CI/Vercel. **PENDENTE:** Fase 7 (responsividade — 33+ grids
> `1fr 1fr` fixos → breakpoints, sidebar drawer <lg; split do `solver/page.tsx`; a11y; migração
> dos ~1.2k `style={{}}` residuais→classes) e **Fase 0 (ESLint)** — exige Node local. Notas:
> `settings/page.tsx` ficou fora do rollout de analytics (ainda em inglês, hover via JS); o
> grid de dispersão Sobol teve só o essencial (não virou matriz de canais completa).

> **Para o modelo executor:** este plano foi escrito após uma auditoria profunda de design
> (6 auditores paralelos sobre todo o `frontend/src`, commit base `b062a12`). Ele contém
> TUDO o que você precisa: arquivos, linhas, valores exatos e critérios de aceite.
> **Não improvise fora do plano.** Leia `DESIGN.md` antes. Execute fase por fase, na ordem,
> com um commit por etapa (mensagens sugeridas em cada uma). Em caso de conflito entre este
> plano e o código atual (linhas podem ter drifted), o **espírito da especificação vence** —
> localize o trecho por conteúdo (grep) e aplique.

---

## 0. Diagnóstico — por que o frontend parece "comum"

A identidade descrita no `DESIGN.md` (bancada de instrumentação, AMOLED, teal/âmbar,
Space Grotesk + JetBrains Mono, Turbo) é boa — **o problema é que ela não foi executada**:

1. **O pipeline de design está morto.** `tailwind.config.ts` mapeia todos os tokens para
   classes, mas no Tailwind v4 ele nunca é carregado (não há `@config` nem `@theme` no
   `globals.css`). Resultado medido: **1.293 `style={{}}` vs 74 `className`** — cada página
   reinventa superfícies na mão.
2. **Existe uma paleta fantasma.** ~470 hex hardcoded, e o pior: fallbacks de `var()` com
   valores de uma paleta antiga (`var(--accent-primary, #3b82f6)` ← azul default de IA,
   `var(--bg-elevated, #1a1a24)`, `var(--status-success, #00e68a)`…). Cores **proibidas**
   pelo brief continuam vivas: `#3e63dd` (toast), `#8b5cf6` (status running), `#8b8bf5`
   (globals.css), `#60a5fa` (experiments/simulations), `#f472b6`/`#fb923c` (guia/sensitivity/
   optimization).
3. **Não há escala tipográfica.** 87% do texto vive entre 10–13px sem tokens; títulos de
   página oscilam 20/22/24px sem critério; pesos quase só 500/600. Grandezas científicas em
   ASCII (`mu`, `alpha`, `m2`, `Pa.s`) em vez de μ, α, m², Pa·s.
4. **Só existem 2 primitivos** (`ui/button.tsx`, `ui/drilldown.tsx`) — e o Button viola as
   próprias regras (hover via `onMouseEnter`+`Object.assign`, sem `:active`, texto `#fff`
   sobre teal = contraste 2,2:1). **48 `onMouseEnter` de estilo em 29 arquivos; zero `:active`
   no app inteiro.**
5. **Movimento inexistente como sistema.** framer-motion instalado com **0 imports**;
   10 redeclarações locais de `@keyframes spin`; entrances "slide-up 400/500ms" com delays
   mágicos; gráficos com `isAnimationActive={false}`; nenhuma transição de rota.
6. **Gráficos com cara de documentação do Recharts.** `CartesianGrid strokeDasharray="3 3"`
   em ~15 gráficos, Legend default, 5 cópias de `Card`, 4 de `DarkTooltip`, tooltips sem
   alinhamento numérico, tabelas de métricas sem `tabular-nums` nem alinhamento à direita.
7. **Zero responsividade.** Nenhum `@media` (além de reduced-motion), nenhum `sm:/md:/lg:`;
   33+ grids inline `1fr 1fr` fixos; sidebar fixa; abaixo de ~1024px o app quebra.
8. **Bugs visuais reais** (detalhe na Fase 1): CSS inválido `var(--accent-primary)15` que
   quebra silenciosamente o hero do surrogate; `<div>` dentro de `<tbody>` em experiments;
   palette do ⌘K navegando "Dashboard" para a rota errada; keyframe `pulse` inexistente;
   scrubber de 48px num container de 44px; texto EN misturado com PT-BR em 6 páginas.

**A tese do redesign:** não inventar uma identidade nova — **executar a que existe** com
disciplina de design engineer. Premium aqui = leitura numérica viva (mono, tabular, unidades
reais), materialidade AMOLED (elevação por borda+glow, não cinza), movimento de instrumento
(≤200ms, curvas nomeadas, entrance por camadas) e **honestidade como estética** (o estado
"requer backend" vira um canal desligado do instrumento, não um pedido de desculpas).

---

## 1. Guard-rails globais (valem para TODAS as fases)

1. **Leia `frontend/DESIGN.md` antes de qualquer edição.** Este plano o complementa, não o substitui.
2. **No-fake-data é inegociável:** nenhum número/série/sparkline inventado. Dado real
   (localStorage, useDeploymentMode, JSONs assados, relógio) ou estado honesto vazio/503.
3. **Não tocar em lógica de física/persistência:** `terzaghi-solver.ts` (só leitura),
   `persistResultsToLocalStorage` + poda/evicção em `solver/page.tsx` (l.315-467 — mover
   junto se extrair componente, nunca remover), `_api-helpers.ts`, rotas `/api/v1/**`.
4. **Cores: só tokens.** Proibido: indigo/violeta (`#6366f1 #5b5bd6 #3e63dd #8b5cf6 #8b8bf5`),
   azul default (`#3b82f6 #60a5fa`), rosa/laranja crus (`#f472b6 #fb923c`), qualquer hex novo.
   Fallback inline de `var()` DEVE ser o valor exato do token (regra 1 do DESIGN.md).
5. **Hover/focus/active em CSS** (`:hover/:focus-visible/:active`), nunca `onMouseEnter`.
6. **PT-BR acentuado** em todo texto de UI. Termos consagrados (solver, surrogate, speedup) ok.
7. **Turbo é o único colormap** (via `interpolateTurbo` de `d3-scale-chromatic`, mesma LUT
   do viewer). Viridis hand-rolled deve morrer. Rainbow/jet proibido.
8. **Sem dependências novas** sem atualizar `package-lock.json` via `npm install` (rodar
   local). Preferir o que já está instalado: framer-motion, drei, Radix Tooltip, lucide,
   d3-scale-chromatic, Recharts.
9. **Git:** antes do primeiro commit da empreitada, criar e dar push de
   `backup/main-pre-premium-frontend`. Commits pequenos (1 por etapa), conventional commits
   em pt, `Co-Authored-By` do modelo.
10. **Verificação por etapa:** `npm run test` (vitest) + `npx tsc --noEmit` locais se houver
    Node; senão push → CI (`Frontend Test`, `TypeScript type check`) + preview da Vercel.
    Nunca empilhar 2 fases sem um deploy verde no meio.

---

## 2. FASE 0 — Preparação (meio dia)

### 0.1 Branch de segurança
`git branch backup/main-pre-premium-frontend && git push origin backup/main-pre-premium-frontend`

### 0.2 ESLint flat config (o repo nunca teve lint de frontend)
- Criar `frontend/eslint.config.mjs` padrão Next 15 (usa `FlatCompat` de `@eslint/eslintrc`,
  que já vem com o eslint 9 instalado):
  extends `next/core-web-vitals` + `next/typescript`.
- Rodar `npx eslint . --max-warnings=0`, corrigir/waivar o backlog inaugural (regras
  `@typescript-eslint/no-unused-vars` e `react-hooks/exhaustive-deps` são as prováveis).
  Se o backlog for grande, é aceitável desligar regras específicas no config **com uma linha
  de justificativa**, nunca `eslint-disable` espalhado.
- Reativar o step ESLint no job `frontend-lint` de `.github/workflows/ci.yml` (hoje há um
  comentário no lugar; restaurar `npx eslint . --max-warnings=0`).
- ✅ Aceite: CI `Frontend Lint` verde com ESLint ligado.
- Commit: `ci(frontend): habilita ESLint flat config e zera o backlog inaugural`

---

## 3. FASE 1 — Cirurgia de identidade (bugs + paleta + idioma) (1–2 dias)

> Alto impacto, zero risco estrutural. Cada etapa é um find/replace disciplinado.
> Aceite geral da fase: os greps de verificação retornam **zero** ocorrências.

### 1.1 Matar as cores proibidas vivas
| Onde | De | Para |
|---|---|---|
| `components/notification-toast.tsx:25,30` | `#3e63dd` | `var(--status-running)` |
| `components/status-badge/index.tsx:15` | `#8b5cf6` | `var(--status-running)` (usar o campo `cssVar` que já existe ao lado e é ignorado) |
| `app/globals.css:315-320` | classe `.text-gradient` inteira (contém `#8b8bf5`, 0 usos) | deletar |
| `app/page.tsx:97,106,133,141,732,785,786` | `#f472b6` / `#fb923c` | `var(--accent-warm)` / `var(--status-warning)` |
| `sensitivity/page.tsx:814,816,871` | `#f472b6` | `var(--accent-warm)` |
| `optimization/page.tsx:1120,1178,1227-1231` | `#fb923c` | `var(--accent-warm)` |
| `experiments/page.tsx:66-71,249,262,895-919` | `#60a5fa #c084fc #4ade80 #fb923c` (TAG_COLORS etc.) | teal/ciano/âmbar/success dos tokens (spec exata no §Fase 5.4) |
| `timeseries/page.tsx:79-87` | `#f59e0b #10b981 #f472b6 #ef4444` | paleta de séries do chart kit (§Fase 5.1) |
| `vtk-viewer.tsx:376,381` | `#f5a623` | `var(--accent-warm)` |
| `connection-status.tsx:16-40` | `#30a46c #f5a623 #e5484d` | `var(--status-success/warning/error)` + labels PT-BR |
- Verificação: `grep -rniE "#3e63dd|#8b5cf6|#8b8bf5|#60a5fa|#c084fc|#f472b6|#fb923c|#f5a623|#3b82f6" frontend/src` → 0.

### 1.2 Consertar a paleta fantasma dos fallbacks (mecânico, ~40+ locais)
Todo `var(--X, fallback)` deve ter fallback = valor real do token. Mapa de substituição:
`#1e1e2e→#0e0e12` · `#1e1e2a→#0e0e12` · `#1a1a24→#0a0a0c` · `#24243a→#0a1a17` ·
`#111118→#050506` · `#0a0a0f→#000000` · `#0a0a0e→#000000` · `#00d4ff→#2dd4bf` ·
`#00e68a→#34d399` · `#ff4060→#f87171` · `#f0c040→#fbbf24` · `#555→#707088` · `#666→#707088` ·
`#3b82f6→#2dd4bf`. Arquivos mais afetados: `vtk-viewer.tsx`, `simulations/[id]/page.tsx`,
`simulations/page.tsx` (`#60a5fa→#22d3ee` no running), `property-editor/index.tsx`,
`viewport-3d/index.tsx`, `timeline-scrubber`, `probe-chart`.
- Verificação: grep por cada hex antigo → 0.

### 1.3 Bugs visuais reais
1. **`surrogate/page.tsx:697,753,874,1070-1071,1101-1102`** — `"var(--accent-primary)15"` é
   CSS inválido (gradiente do hero de speedup e highlights de best-model NÃO renderizam).
   Trocar por `var(--accent-subtle)` ou `rgba(45,212,191,0.08)` conforme a intensidade.
2. **`experiments/page.tsx:428-567`** — `<div>` (Drilldown) envolvendo `<tr>` dentro de
   `<tbody>` = DOM inválido. Refazer expansão como `<tr><td colSpan={9}>` com
   `DrilldownSection` dentro (padrão correto já existe em `optimization/page.tsx:1165-1257`).
3. **`command-palette/index.tsx:147`** — "Dashboard" navega para `/` (que é a Guia);
   corrigir para `/dashboard`. Unificar "Nova Simulação" → `/solver` (hoje palette manda
   `/simulations/new`, sidebar manda `/solver`).
4. **`sidebar.tsx:392`** — keyframe `pulse` não existe em globals.css (funciona por acidente).
   Usar `breathing-dot` (existe em `globals.css:286`, com glow, nunca usado).
5. **`simulations/[id]/page.tsx:805`** — TimelineScrubber tem 48px dentro de container de
   44px (clipe de 4px). Corrigir alturas.
6. **`notification-toast.tsx:91`** — pausa de hover RESETA o timer de 5s inteiro; guardar
   tempo restante.
7. **`probe-chart/index.tsx:736-745`** — threshold desenhado como série falsa
   `<Line dataKey={() => 5}>`; trocar por `<ReferenceLine y={5}>` com label.

### 1.4 Varredura de idioma e tipografia científica
1. **PT-BR:** traduzir integralmente `simulations/page.tsx` (página inteira em EN),
   `dashboard/*` (headers + data `en-US`→`pt-BR`), `analytics/page.tsx`,
   `timeseries/page.tsx` (headers), `settings/page.tsx` (inteira), `command-palette`
   (labels/categorias/placeholder), `ModuleSkeleton` ("Loading..."→"Carregando…"),
   `vtk-viewer` ("Loading mesh…"→"Carregando malha…", "Failed to load…"→"Falha ao carregar
   a visualização", BCLabels "compressão/drenado/engastada (u = 0)"), TopBar
   ("Simulations"→"Simulações").
2. **Acentos:** `sidebar.tsx:42` "Séries Temporais"; solver ("compressão", "impermeável",
   "direções", "Expansão", "Fração"); `page.tsx` (~15 strings: "Arquitetura Técnica",
   "Glossário Rápido", "calcário", "variância", "Fenômeno", "Equações", "gás");
   sensitivity ("Influência", "Índices").
3. **Grandezas científicas:** criar `src/components/ui/sci-value.tsx` —
   `<SciValue symbol="ν" value={0.25} unit="—"/>`: símbolo em itálico, valor mono
   `tabular-nums`, unidade 10px `--text-tertiary` com sobrescritos reais. Substituir todas as
   strings `mu/alpha/nu/phi/sigma_zz/m2/Pa.s/kg/m3/m2/s` por `μ α ν φ σ_zz m² Pa·s kg/m³ m²/s`
   (solver l.1311-1380, 1544, 2279-2316; drilldown de simulations l.439-482).
4. **Emojis → lucide:** `simulations/[id]/page.tsx:734-778` (🔒↔️↕️💧🚫⏱📐🔢👁📏 → `Lock,
   MoveHorizontal, MoveVertical, Droplets, Ban, Timer, Ruler, Hash, Eye` 10-12px na cor do
   badge); `probe-chart:581,764` (📉✅ → `TrendingDown`, `CheckCircle2`).
5. **Avatar fake "LP" no TopBar** (não há auth — viola no-fake-data): remover; no lugar,
   leitura útil (tempo decorrido mono ou LED do solver).
- Verificação: `grep -rn "🔒\|📉\|✅\|Loading\|Simulations\b" frontend/src` → 0 em UI.
- Commits sugeridos (1 por subitem): `fix(frontend): erradica cores fora da paleta`,
  `fix(frontend): fallbacks de var() iguais aos tokens`, `fix(frontend): bugs visuais reais
  (CSS inválido, DOM da tabela, rota do palette)`, `fix(frontend): PT-BR integral +
  tipografia científica (μ, m², Pa·s) + ícones no lugar de emojis`.

---

## 4. FASE 2 — Fundação: tokens v2, pipeline Tailwind e kit de primitivos (2–3 dias)

### 2.1 Tokens v2 em `globals.css`
Adicionar (sem remover os existentes):
```css
/* Tipografia — escala única (usar SEMPRE via classes/vars, nunca fontSize solto) */
--text-2xs: 10px;  --text-xs: 11px;  --text-sm: 12px;  --text-base: 13px;
--text-md: 14px;   --text-lg: 16px;  --text-xl: 20px;  --text-2xl: 24px;  --text-3xl: 30px;
--leading-tight: 1.25; --leading-normal: 1.5;
--tracking-label: 0.08em;  /* microlabels uppercase mono */

/* Movimento — assinatura do instrumento */
--ease-out-instrument: cubic-bezier(0.22, 1, 0.36, 1);
--ease-standard: cubic-bezier(0.4, 0, 0.2, 1);      /* já usado ad-hoc em sidebar.tsx:82 */
--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);   /* já usado ad-hoc em status-badge:43 */
--duration-instant: 80ms; --duration-fast: 140ms; --duration-base: 200ms;
--duration-entrance: 320ms; --stagger-step: 30ms;

/* Materialidade AMOLED (elevação = borda + luz interna, nunca cinza) */
--surface-inset-light: inset 0 1px 0 rgba(255, 255, 255, 0.03);
--glow-warm: rgba(251, 191, 36, 0.22);
--z-dropdown: 50; --z-overlay: 100; --z-toast: 200;
```
E corrigir contraste: `--text-tertiary: #707088 → #8a8aa3` (4,3:1 → 6,1:1, passa AA nos
metadados de 10-11px); `--text-disabled: #404054 → #55556b`. Remover `'cv01'` do
`font-feature-settings` (feature do Inter; Space Grotesk não a tem).

**Regras do sistema de motion** (documentar no topo do bloco):
anima só `opacity/transform`; hover/active/focus = 80–140ms; entrance = 320ms, 1× por
navegação, por camadas (cromo → dados → detalhe) com `calc(var(--stagger-step) * N)`;
leituras numéricas nunca fazem slide (fade 80ms ou count-up); animação infinita só em
dots/LEDs ≤8px.

### 2.2 Reviver o pipeline Tailwind
- Adicionar bloco `@theme` no `globals.css` mapeando os tokens para o Tailwind v4 (cores,
  radius, spacing, fontFamily) — OU adicionar `@config "../tailwind.config.ts"`. Preferir
  `@theme` (idiomático no v4) e **deletar** `tailwind.config.ts` morto.
- ✅ Aceite: `bg-surface`, `text-tertiary`, `border-subtle`, `rounded-md` etc. funcionam em
  um componente de teste; a partir daqui, **código novo usa classes, não `style={{}}`**.

### 2.3 Kit de primitivos (`src/components/ui/`)
Criar/reescrever, todos com hover/focus/active em CSS, tokens v2 e PT-BR:
| Primitivo | Especificação essencial |
|---|---|
| `button.tsx` (reescrever) | Variantes por classes; **primary = bg teal com texto `#000` weight 600** (contraste ~10:1 — nunca `#fff` sobre teal); hover `--accent-hover`; `:active { transform: translateY(1px) }` + `--accent-pressed`; `:focus-visible` com `box-shadow 0 0 0 3px var(--accent-glow)`; disabled = `--bg-elevated` + `--text-disabled` (não opacity). Matar `variantStyles`/`Object.assign` (l.14-94). |
| `card.tsx` | 3 variantes de superfície: `panel` (cromo: `--bg-surface` + `--border-subtle`), `readout` (dados: `--bg-viewport` #000 + `--border-default` — "vidro do instrumento"), `elevated` (destaque: `--bg-elevated` + `--surface-inset-light` + shadow-md). Classe `.card-interactive` (hover: borda strong + translateY(-1px) + glow sutil; active volta). É a QUEBRA da uniformidade "tudo cinza igual". |
| `stat.tsx` | Substitui `MiniStat`/`MetricCard`×2/`SummaryCard`: label mono 10px uppercase tracking-label tertiary; valor mono 22px 600 `tabular-nums`; **unidade separada** 12px tertiary. Variante `ribbon` (linha única com separadores `·`) para topo de página. |
| `status-dot.tsx` | Unifica `STATUS_DOT_COLORS`/`STATUS_COLORS` duplicados; dot + rótulo mono 11px uppercase PT-BR (Concluída/Executando/Pendente/Falhou); running usa `breathing-dot`. |
| `loading.tsx` | `<Spinner size>` (keyframe global spin, cor `--status-running`, track `--border-subtle`) + `<Skeleton>` (shimmer JÁ definido em globals.css:277, 0 usos hoje — formato do conteúdo real como em `dashboard-cards.tsx:57-95`). **Deletar as 10 redeclarações locais de `@keyframes spin`** (experiments:251,574; sensitivity:1149; surrogate:1233; solver:2371; optimization:1309; simulations/[id]:414,513; vtk-viewer:1092; ModuleSkeleton:51). |
| `sci-value.tsx` | (da Fase 1.4) |
| `animated-value.tsx` | Count-up ≤300ms via `animate()` do framer-motion, `useReducedMotion` → set direto. tabular-nums global garante zero jitter. |
| `offline-instrument.tsx` | O estado 503 como design: borda 1px **dashed** `--border-default`, bg transparente (slot desenergizado), LED 8px `--status-queued` estático, label mono 10px uppercase "CANAL INDISPONÍVEL — 503", nome do recurso 13px, mensagem PT da rota, rodapé mono "→ disponível: <alternativa>". |
| `kbd.tsx` | tecla mono 10px, borda, usado em palette/atalhos. |
- Commit: `feat(frontend): tokens v2 (tipografia/motion/materialidade) + pipeline @theme +
  kit de primitivos ui/`

### 2.4 Chart kit (`src/components/charts/`)
`theme.ts` + `instrument-tooltip.tsx` + `chart-frame.tsx`:
- `SERIES = ['#2dd4bf'(teal), '#fbbf24'(âmbar), '#22d3ee'(ciano), '#5eead4', '#f87171'(neg)]`
  — máx. 5 séries, sempre nesta ordem.
- `gridProps = { stroke: 'rgba(255,255,255,0.05)', vertical: false }` (SÓLIDO — mata o
  `strokeDasharray="3 3"` de documentação).
- Ticks: `{ fill: 'var(--text-tertiary)', fontSize: 10, fontFamily: 'var(--font-mono)' }`,
  `axisLine={false} tickLine={false}`, unidades no `tickFormatter` (Pa → notação científica).
- `<InstrumentTooltip/>`: bg `--bg-elevated`, borda `--border-default`, radius 4, mono 11px,
  label uppercase tertiary, valores à direita `tabular-nums` na cor da série;
  `cursor={{ stroke: 'var(--accent-primary)', strokeDasharray: '2 3' }}` (crosshair).
- `<ChartFrame title unit>`: header padronizado (13px Space Grotesk 600 + unidade mono
  tertiary à direita).
- Classe `.chart-reveal`: `clip-path: inset(0 100% 0 0) → inset(0 0 0 0)` em 500ms
  `--ease-out-instrument` — gráfico "plota" da esquerda para a direita na 1ª montagem
  (respeitando reduced-motion). Aplicável a qualquer gráfico sem tocar no Recharts.

---

## 5. FASE 3 — Shell e assinatura de instrumento (2–3 dias)

### 3.1 Transição de rota + MotionConfig (primeira vitória do framer-motion)
- `src/app/template.tsx` (Next remonta a cada navegação): `<motion.div initial={{opacity:0,
  y:6}} animate={{opacity:1, y:0}} transition={{duration:0.24, ease:[0.22,1,0.36,1]}}>`.
- `<MotionConfig reducedMotion="user">` em `providers.tsx`.
- Remover os slide-ups de topo de página que ficariam duplicados (dashboard:55, solver:1111).

### 3.2 Status bar de instrumento (o gesto que mais grita "premium")
Novo `src/components/layout/status-bar.tsx`, faixa de 26px na base do shell (`app-shell.tsx`):
bg `--bg-surface`, border-top `--border-subtle`, 100% mono 10-11px `tabular-nums`, segmentos
com divisores 1px: `[LED breathing + "FENICSX · DOCKER" ou "ANALÍTICO · VERCEL"]`
`[latência do health-check em ms — fetch já existe em deployment-mode.tsx:42]`
`[N simulações locais (localStorage)]` `[hora UTC ao vivo]` `[⌘K abre palette]`.
Absorve o DeploymentModeIndicator da sidebar (que sai de lá).

### 3.3 Sidebar seccionada + LED de deployment
- Agrupar os 11 itens: `OPERAÇÃO` (Guia, Dashboard, Simulações, Nova Simulação), `ANÁLISE`
  (Analytics, Séries Temporais, Sensibilidade), `ML & OTIMIZAÇÃO` (Experimentos, Otimização,
  Surrogate), `SISTEMA` (Settings). Labels 9px mono uppercase tracking-label tertiary
  (viram divisor quando colapsada). NavLink → classes CSS (`:hover/:focus-visible`); item
  ativo com glow sutil `--accent-glow`.
- Indicador de deployment → clique abre popover (Radix, já no projeto) com a rota renderizada
  em chips mono ("Browser → Vercel → Terzaghi TS") + 3 radios para forçar modo usando o
  `setMode` órfão de `deployment-mode.tsx:77`.

### 3.4 Command palette digno de ⌘K
Incluir os 11 destinos (compartilhar array com a sidebar); PT-BR completo; implementar chords
`G+D/G+S/G+A` de verdade (buffer 800ms) OU remover os badges fake; `role="dialog"
aria-modal`, focus trap, exit animation 120ms; `<mark>` teal nos caracteres casados;
ações extras: "Alternar solver", "Copiar rota do backend".

### 3.5 Hero da Guia como painel de leitura
`app/page.tsx:433-560`: layout 2 colunas — título/parágrafo à esquerda; à direita um
**spec readout** mono com dados REAIS (versão, solver ativo via useDeploymentMode, nº de
simulações no localStorage, elementos Tet4/Tet10/Hex8/Hex27). Badges MBA → rodapé. Hexágono
com draw-on de stroke 600ms. CTA teal com **texto preto**. FLOW_STEPS: matar rosa/laranja,
UMA linha SVG contínua com dot teal em `animateMotion` no lugar das 5 setinhas; nó expandido
usa `--shadow-glow`.
- Commits: um por subitem (`feat(frontend): transição de rota + MotionConfig`, `feat(frontend):
  status bar de instrumento`, etc.)

---

## 6. FASE 4 — Páginas centrais (3–4 dias)

### 4.1 Solver — a página mais importante
1. **Galeria de presets com minimapa da geometria real** (substitui o `<select>` de
   l.1176-1187): grade horizontal de cards ~148×108px, um por `RESERVOIR_EXAMPLES`;
   minimapa SVG/canvas do topo estrutural gerado do JSON assado
   (`lib/reservoir-grids/*.json`, heightmap → células com `interpolateTurbo` — MESMO
   interpolador do viewer); nome 12px + linha mono 10px "2.900 m · gás"; selecionado =
   borda teal + `--shadow-glow`; card "Personalizado" tracejado. Extrair
   `ui/reservoir-gallery.tsx`; seleção continua chamando `selectReservoir()` (l.650-666).
   **É o momento-assinatura do produto: o dado mais rico deixa de ser um dropdown.**
2. **Log como console de instrumento** (l.2146-2181): gutter de nº de linha mono 10px,
   chip de nível ([STEP] teal, [AVISO] âmbar, [ERROR] vermelho com fundo `color-mix` 12%),
   fundo `--bg-viewport` #000, radius-sm, fade-out no topo, cursor de bloco ▮ piscando
   (`steps(2)`) na última linha enquanto `running`.
3. **Status como readout**: progress → gauge segmentado (40 segmentos 4px, gap 2px, marcas a
   25%, % em mono 20px à direita; completed = segmentos success); as 3 caixinhas Step/Tempo/
   Solver → régua única com hairlines verticais, valores mono 22px `tabular-nums`, tempo
   `mm:ss.d`; **idle = readout STANDBY** (valores "——", gauge vazio, dot âmbar pulsando) —
   instrumento desligado ainda mostra o mostrador.
4. **Convergência estilo osciloscópio**: `ReferenceLine` da tolerância (âmbar tracejada,
   label "tol"), `Area` com gradiente teal (0.25→0), grid só horizontal sólido, tooltip do
   chart kit, dot ciano pulsando no título enquanto roda.
5. **Diagrama de BCs** (`ui/bc-diagram.tsx`): SVG ~120×160px da coluna em corte — topo
   hachurado + engaste em vermelho, rollers teal nas laterais, setas âmbar de carga na base
   (escalam com `loadMagnitude`), rótulos mono 9px ("z = H", "p = 0"). Mesma semântica de
   cores do viewer (DESIGN.md §4).
6. **Viewer no solver**: moldura viewfinder (§Fase 6.4) + substituir o `<input range>` nativo
   (l.2221-2236) pelo `TimelineScrubber`; altura `clamp(400px, 55vh, 640px)`.
7. Placeholder de resultados: wireframe SVG isométrico do bloco + legenda mono
   "sem dados · execute uma simulação".

### 4.2 Simulações (lista) — "registro de ensaios"
PT-BR total; coluna status com dot+rótulo mono; geometria como chip mono "1×1×10 m" (× real);
timestamps mono tabular; hover da linha = rail esquerdo 2px na cor do status via CSS;
modal de delete nomeando a simulação, "Excluir" vermelho, Esc fecha.

### 4.3 Detalhe [id]
Fallbacks já corrigidos na Fase 1; botão de variante ativa → `--accent-subtle` + texto teal
(não teal sólido + #fff); loading = skeleton do layout real (painéis + viewport preta);
PT-BR ("Árvore da Simulação", "Propriedades").

### 4.4 Dashboard
KPIs com `<AnimatedValue>` (count-up ≤300ms); sparkline 60×16px por card APENAS com dados
reais de `created_at` (se não houver, omitir — no-fake-data); hover via `.card-interactive`;
data do header como carimbo de instrumento: mono "2026-07-02 · quarta-feira".
- Commits: `feat(frontend): galeria de reservatórios com minimapa Turbo`, `feat(frontend):
  solver como instrumento (console, readout, osciloscópio, BCs)`, `feat(frontend): lista de
  ensaios e dashboard vivos`, …

---

## 7. FASE 5 — Analytics premium (2–3 dias)

### 5.1 Rollout do chart kit
Substituir nos ~15 gráficos: grid "3 3" → sólido horizontal; tooltips duplicados (4×
`DarkTooltip` + default do surrogate) → `<InstrumentTooltip/>`; Legend default → header do
`<ChartFrame/>`; aplicar `.chart-reveal` na 1ª montagem.

### 5.2 Sobol como tornado chart real (`sensitivity/page.tsx:723-790`)
Componente SVG custom (substituir o hack de 2 `<Bar>` com `barGap=-8`): por parâmetro
(ordenado por S1 desc), trilha ST em `rgba(45,212,191,0.12)` com barra S1 teal sólida por
cima NA MESMA LINHA; whiskers de IC 1px com terminais 4px; valor S1 mono 11px no fim; régua
0–1 no topo (ticks 0.25 mono 9px); linha de 28px; hover acende para `--accent-hover` +
tooltip com S1/ST/IC.

### 5.3 Pareto com Turbo (`optimization/page.tsx`)
Deletar `viridis()` caseiro (l.102-119) → `interpolateTurbo` colorindo trials por recência;
frente ligada com `Line type="stepAfter"` teal tracejada; pontos Pareto = losango âmbar com
`drop-shadow` leve; legenda-gradiente 120×6px gerada DO MESMO interpolador; `ReferenceDot`
nos dois ótimos.

### 5.4 Tabelas com disciplina numérica + experiments na paleta
Colunas numéricas: right-align + `tabular-nums` + casas fixas por coluna (R² `.4f`, MAE/RMSE
`.3e`); micro-barra 24×3px atrás do R²; "Best" = border-left 2px teal (não badge verde);
linhas 32px, hover via classe. `TAG_COLORS` de experiments → tokens (simulation=teal,
surrogate_training=ciano, sensitivity=âmbar, optimization=success). Reconstruir a linha de
analytics como `<td>` reais (hoje grid dentro de `colSpan=5`).

### 5.5 OfflineInstrument rollout
Usar o primitivo da Fase 2.3 em: optimization (bayesiana/NSGA-II), timeseries (LSTM/SARIMAX —
e REMOVER do explainer l.721 a descrição deles como se rodassem), erro ARIMA (l.892-894),
experiments (MLflow ausente). As rotas 503 já retornam mensagens PT prontas.

### 5.6 Unificação
`Stat` substitui MiniStat/MetricCard×2/SummaryCard; `ProgressBar` único fino (2px, ciano
running, % mono à direita, LED pulsante) substitui as 3 cópias; Card local ×6 → `ui/card.tsx`.
- Commits por página/subitem.

---

## 8. FASE 6 — Viewer 3D: de canvas a instrumento (3–4 dias)

> O viewer é o coração visual. Ordem interna = maior ganho por hora primeiro.

1. **Portar do viewer órfão** (`components/viewport-3d/index.tsx` — código pronto):
   `GizmoHelper/GizmoViewport` (l.471-476; alignment bottom-right; remove o `axesHelper` cru)
   e **screenshot** (l.428-435; `gl={{preserveDrawingBuffer:true}}`, PNG nomeado
   `${simId}-${campo}-f${frame}.png`) + botão fullscreen. Depois **deletar
   `components/viewport-3d/` inteiro** (órfão, contém indigo) — cuidado: `viewport-3d.test.tsx`
   testa esse componente; mover/adaptar o teste para o vtk-viewer ANTES de deletar.
2. **Moldura viewfinder** (~30 linhas, overlay `pointer-events:none`): vinheta
   `inset 0 0 120px rgba(0,0,0,0.55)`, 4 corner brackets 12×12px teal 40%, readout mono
   canto inferior "PERSP 45° · Z-UP · Z×20".
3. **Legenda instrumental** (extrair `ColormapLegend`): 5 ticks intermediários
   (`toExponential(2)` mono 9px), título "PRESSÃO [Pa]" 10px uppercase, **marcador ▶ do
   min/max do frame atual** deslizando dentro do range global (mostrador vivo durante a
   animação). Barra 10px, radius 2, border `--border-strong`. NÃO regredir: a legenda deve
   continuar gerada do MESMO interpolador (l.67-70).
4. **Câmera com damping**: `maath easing.damp3` (vem com drei) no `useFrame` para "Enquadrar"
   e troca de simulação (~600ms; reduced-motion → snap). Diferença sensorial nº 1.
5. **HUD de sonda**: raycast no `onPointerMove`, painel mono bottom-left (blur 12px, borda
   `--border-default`): `p = 2.34e+06 Pa`, coords x/y/z FÍSICAS (dividir z por zScale),
   min/max do frame. Sem hit → "— — —" (instrumento sempre mostra o mostrador).
6. **Toolbar como cluster**: primitivo `ViewerToggle` (mono 10px uppercase, 26px, LED 5px
   teal com glow quando ativo) numa barra segmentada única com divisores (um chassi, não 5
   pills); "Z ×n" vira stepper `[−] ×10 [+]`; painel de corte mostra posição REAL
   ("y = 2.450 m") além do %.
7. **Timeline premium** (`timeline-scrubber/`): track 16px com tick marks por frame
   (`repeating-linear-gradient`), playhead retangular 4×16px teal com glow, readouts em
   caixas LCD (`F 012/060`, `t = 1.2340 s` — bg `--bg-viewport`, mono tabular), velocidade
   em 4 botões segmentados (mata o `<select>` nativo), atalhos espaço/←/→, hovers em CSS.
8. **Grade com cotas + scale bar**: `<Grid>` do drei com fade (portar de viewport-3d:479-491),
   rótulos de extensão nas bordas ("ΔX = 4,80 km", "ΔZ = 150 m (×20)") via `Html` mono 10px;
   scale bar 2D no canto (m/pixel arredondado 1-2-5×10ⁿ).
9. **Pins de extremos** (toggle "Extremos"): argmin/argmax do frame (já se percorre o
   fieldData em l.228-235), chips mono com valor (min frio, max âmbar).
10. **Materialidade**: hemisphereLight (#202028/#000, 0.6) + key 1.1 + rim 0.25;
    `roughness 0.65, metalness 0.05` (rocha, não plástico); `<ContactShadows>` opcional;
    toggle "Facetado" (flatShading).
11. **Probe chart**: `viridisColor()` hand-rolled → `interpolateTurbo`; `ReferenceLine`
    vertical no tempo atual do scrubber (liga gráfico ↔ animação 3D).
12. Ao final, tratar `modules/visualization-3d/` (3ª cópia) conforme dívida do DESIGN.md §6.
- Commits: 1 por item (12 commits pequenos e verificáveis na Vercel).

---

## 9. FASE 7 — Estrutura: responsividade, split e a11y (3–5 dias, pode ser paralela por página)

1. **Responsividade** (hoje: zero): converter os 33+ grids inline para classes
   (`grid grid-cols-1 xl:grid-cols-2`; o 5-col de analytics:526 →
   `grid-cols-2 md:grid-cols-3 xl:grid-cols-5`; formulários do solver →
   `grid-cols-1 sm:grid-cols-2 xl:grid-cols-3`); sidebar: <lg auto-colapsa para 52px, <md
   vira drawer overlay (translateX 200ms `--ease-standard`) com header mobile 48px;
   `main` padding `p-4 lg:p-6`; painéis do viewer ([id]:832,903) viram tabs/bottom-sheet <lg.
   Prioridade: faixa 1024–1366px (laptop corporativo) → tablet; mobile "gracioso" basta.
2. **Split do `solver/page.tsx`** (2.254 linhas): extrair `ConfigPanel`, `BcPanel`,
   `StatusReadout`, `RunControls`, `ResultsSection` — **movendo intacta** a lógica de
   localStorage/poda; nenhuma mudança de comportamento, só decomposição. Idem para as
   7 páginas de analytics conforme forem tocadas (Card/estado local → primitivos).
3. **A11y**: aria em controles custom (scrubber: `aria-label` + `aria-valuetext`; palette:
   dialog semântico — já na Fase 3.4); alvos ≥36px (TransportButton, select de velocidade,
   thumb 14px com hit-area 20px); revalidar contrastes pós-tokens v2.
4. **Higiene final**: deletar `layout/header.tsx`/`footer.tsx` mortos + re-exports;
   consolidar `dashboard-cards.tsx`/`recent-simulations.tsx` duplicados (existem em
   `app/` E `app/dashboard/` — mudar nos dois ou unificar antes);
   `grep -c "style={{" frontend/src` deve cair de 1.293 para < 300 ao fim da fase.

---

## 10. Definição de pronto (QA por página)

Para CADA página, antes de considerar done:
- [ ] Zero hex fora de tokens (grep); zero `onMouseEnter` de estilo; zero EN em UI
- [ ] Estados loading (Skeleton/Spinner do kit), vazio (desenhado) e erro/503
      (OfflineInstrument) presentes e coerentes
- [ ] Números: mono + `tabular-nums` + unidade separada; tabelas right-aligned
- [ ] Hover/active/focus-visible visíveis por teclado; motion respeitando reduced-motion
- [ ] Usável a 1280×800 e a 1024px de largura
- [ ] `npm run test` + `tsc --noEmit` verdes; preview Vercel inspecionado visualmente
- [ ] Screenshot antes/depois arquivado no PR/commit (evidência para o TCC-A)

## 11. Ordem de execução recomendada e estimativa

| Fase | Conteúdo | Estimativa | Ganho visível |
|---|---|---|---|
| 0 | ESLint + branch | 0,5 d | — |
| 1 | Cirurgia de identidade | 1–2 d | alto (paleta 100% na marca) |
| 2 | Tokens v2 + primitivos + chart kit | 2–3 d | médio (habilita tudo) |
| 3 | Shell (status bar, sidebar, palette, hero, rotas) | 2–3 d | **altíssimo** |
| 4 | Solver + páginas centrais | 3–4 d | **altíssimo** |
| 5 | Analytics | 2–3 d | alto |
| 6 | Viewer 3D | 3–4 d | **altíssimo** |
| 7 | Responsivo + split + a11y | 3–5 d | alto (robustez) |

Total: ~3 semanas de execução disciplinada. Fases 1→3 já transformam a primeira impressão;
se houver restrição de tempo, a ordem de corte é: 7.2 (split) → 6.8-6.10 → 5.2-5.3.
