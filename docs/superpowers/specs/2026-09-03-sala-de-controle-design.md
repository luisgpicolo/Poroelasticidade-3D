# Sala de Controle — reestruturação do frontend do Poroelasticidade-3D

**Data:** 2026-09-03
**Estado:** aprovado (direção e painel de análise escolhidos pelo usuário)
**Canvas de design:** https://claude.ai/code/artifact/543600e7-d05d-47d3-ad22-cfaaa9e7d5d8
**Backup do ponto de partida:** `origin/backup/main-pre-frontend-premium-v2` @ `f777483`
(+ bundle completo em `D:\Backups\Poro3D\20260903-1959\poro3d-full.bundle`)

---

## 1. Por que este documento existe

O `PREMIUM-REDESIGN-PLAN.md` (fases 1–6, executadas) elevou a *execução* da
identidade existente: tokens, primitivos, chart kit, status bar. O que ele não fez
— e não se propunha a fazer — foi mexer na **estrutura**. O app continuou sendo
doze telas independentes, cada uma uma pilha de cards dentro de um shell com
sidebar. A fase 7 (responsividade, decomposição, a11y) nunca aconteceu.

Auditoria no clone sincronizado com `origin/main` em 2026-09-03:

| Métrica | Valor | Meta da fase 7 |
|---|---|---|
| `style={{ }}` inline | 1.303 | < 300 |
| `className=` | 184 | — |
| Breakpoints (`sm:`/`md:`/`lg:`/`xl:`) | 6 em todo o app | responsivo 1024–1440 |
| `@media` em CSS | 2 (ambos `prefers-reduced-motion`) | — |
| Grids fixos `1fr 1fr` | 30 | 0 |
| `onMouseEnter` para estilo | 37 | 0 |
| Hex hardcoded | 379 (6 em cores proibidas) | 0 |
| Arquivos importando `framer-motion` | 4 | sistema de movimento |
| `solver/page.tsx` | 2.701 linhas | decomposto |
| `<Canvas>` R3F montados | **2** (duplicados) | 1 |

Inspeção ao vivo (dev server em `localhost:3100`, 2026-09-03) revelou defeitos que
as métricas não mostram:

1. **O canvas 3D desaparece abaixo de ~1280 px.** Em 1024 px o card de informação
   toma a coluna inteira do viewer e o WebGL é espremido a zero; em 375 px o 3D
   não existe. É um simulador poroelástico **3D**.
2. **O card de info flutua por cima do modelo** mesmo a 1512 px, cobrindo o topo da
   coluna de Terzaghi — exatamente onde estão as setas âmbar de compressão.
3. **A home não tem 3D nenhum.** A porta de entrada de um simulador 3D é uma pilha
   de cards de texto.
4. **Dashboard oco:** três stat cards e uma lista; ~60% da tela é preto morto.
5. **Analytics:** o gráfico "Desempenho" renderiza eixos e **zero barras**; o botão
   "Treinar Novo Modelo" colide com a tabela.
6. **Status bar colide** abaixo de 1280 px (`LATÊNCIA —SIMULAÇÕES`).
7. **Painel de sondas ilegível:** oito curvas quase idênticas sobrepostas, legenda
   de oito itens comendo metade da altura, dois gráficos espremidos em 196 px, e o
   eixo de profundidade **deitado** — perpendicular ao corpo de prova que está de
   pé logo acima.

A decisão do usuário, depois de ver uma primeira proposta conservadora e recusá-la
("basicamente não mudou nada"), foi **reestruturação completa**, com duas escolhas
explícitas:

- **Direção:** `A · Sala de Controle`.
- **Painel de análise:** `3 · Chapa espaço-tempo`.

---

## 2. O conceito

> O app deixa de ter páginas. Passa a ter **um espaço de trabalho** onde o corpo de
> prova está sempre em cena, e as análises se acoplam a ele.

O campo 3D não é um widget dentro de uma página: é o **chão permanente** da
interface. Navegação deixa de ser uma lista de links numa sidebar e vira uma
espinha de ícones de 46 px mais uma barra de comando flutuante. As leituras são
HUD sobre o campo — sem cards, sem caixas —, com filetes, etiquetas soltas e
retículo com linha-guia. Vinheta, granulado e scanline dão atmosfera sem sujar
o preto AMOLED.

### O que NÃO muda

- **Física e persistência.** `terzaghi-solver.ts`, `persistResultsToLocalStorage`
  e a poda/evicção de quota em `solver/page.tsx`, `_api-helpers.ts` e todas as
  rotas `/api/v1/**` são intocáveis. Se um componente for extraído, a lógica vai
  junto, intacta.
- **A regra do dado honesto.** Nenhum número, série ou sparkline inventado. Dado
  real (localStorage, `useDeploymentMode`, JSONs assados, relógio) ou estado
  honesto de vazio/503.
- **Turbo como único colormap**, via `interpolateTurbo` do `d3-scale-chromatic`,
  mesma LUT do viewer. Rainbow/jet continua proibido.
- **PT-BR acentuado** em toda a UI. Termos consagrados (solver, surrogate,
  speedup, benchmark) podem ficar em inglês.
- **As rotas do App Router.** Deep links, os testes e os screenshots do TCC
  dependem delas. As rotas continuam existindo — o que muda é *como* elas
  renderizam (§4.3).

### O que muda, e custa

- **`DESIGN.md` vira v2.** O brief atual descreve uma bancada de painéis; passa a
  descrever uma sala de controle. As proibições de cor e as regras de dado honesto
  sobrevivem sem alteração.
- **Os 23 screenshots em `tcc-assets/` (3840×2160) precisam ser reassados.** O
  usuário foi avisado disso antes de escolher a direção e aceitou.

---

## 3. Fundamentos

### 3.1 Paleta — inalterada

Os tokens de cor do `globals.css` permanecem exatamente como estão. A identidade
teal/âmbar sobre `#000000` é o que torna a Sala de Controle possível: um HUD só
funciona sobre preto real.

Continuam **proibidos**: `#6366f1`, `#5b5bd6`, `#3e63dd`, `#8b5cf6`, `#8b8bf5`,
`#3b82f6`, `#60a5fa` (exceto na tríade de eixos), rosa/laranja crus, e qualquer
hex novo. Fallback inline de `var()` DEVE repetir o valor exato do token.

### 3.2 Escala tipográfica v2

Hoje 87% do texto vive entre 10 e 13 px, sem hierarquia. A escala nova adiciona
os degraus de cima sem inflar o corpo:

| Token | px / line-height / tracking | Uso |
|---|---|---|
| `--text-display` | 76 / 0.90 / −0.045em | título da entrada, peso 300 |
| `--text-data-hero` | 34 / 1.0 / −0.03em | leitura numérica de destaque, mono |
| `--text-title` | 20 / 1.2 / −0.02em | título de modo |
| `--text-section` | 16 / 1.3 / −0.01em | cabeçalho de seção |
| `--text-lead` | 15 / 1.68 | parágrafo de abertura |
| `--text-body` | 13 / 1.5 | corpo |
| `--text-data` | 12 / 1.4 tabular | leitura numérica, mono |
| `--text-micro` | 10 / 0.16em caixa alta | rótulo HUD, mono |

`--tracking-label` sobe de `0.08em` para `0.16em` nos micro-rótulos: no HUD, sobre
o campo, o rótulo precisa se ler como legenda de instrumento, não como texto.

### 3.3 Materialidade — cinco níveis

Elevação nunca vira cinza. O preto é `#000000` de verdade.

| Nível | Definição | Onde |
|---|---|---|
| Plano | `#000000` | o campo, o fundo |
| Superfície | `#050506` + borda `#0e0e12` + `inset 0 1px 0 rgba(255,255,255,.03)` | trilhos ancorados |
| Elevada | `#0a0a0c` + borda `#161620` + sombra | popover, menu |
| **Vidro** | `rgba(6,6,8,.62)` + `backdrop-filter: blur(24px) saturate(1.4)` + borda `rgba(45,212,191,.20)` + `inset 0 1px 0 rgba(255,255,255,.07)` + `0 20px 64px rgba(0,0,0,.9)` | **tudo que flutua sobre o campo** |
| Ativa | `rgba(45,212,191,.10)` + borda `rgba(45,212,191,.35)` + `0 0 24px rgba(45,212,191,.22)` | seleção |

Mais três recursos de atmosfera, todos no palco e nenhum deles em componente:

- **Vinheta** — `radialGradient` que escurece as bordas a partir de 42% do raio.
- **Granulado** — `feTurbulence fractalNoise baseFrequency=.85` dessaturado, 5,5%
  de opacidade, aplicado uma vez na camada do palco.
- **Scanline** — `repeating-linear-gradient` de 1 px a cada 3 px, 2% de branco.
- **Scrims** — gradientes de preto no topo e à esquerda, para o texto HUD ter
  contraste garantido sem caixa. Contraste mínimo verificado: 4,5:1 no texto
  secundário sobre a região mais clara do campo.

Texto HUD leva `text-shadow: 0 2px 16px rgba(0,0,0,.95), 0 0 4px rgba(0,0,0,.9)`.

### 3.4 Movimento

| Token | Duração | Uso |
|---|---|---|
| `--duration-instant` | 80 ms | leitura numérica troca de valor (fade ou count-up, **nunca** slide) |
| `--duration-fast` | 140 ms | hover, active, focus |
| `--duration-base` | 200 ms | trilho colapsa, sheet abre |
| `--duration-entrance` | 320 ms | entrada por camadas: cromo → dados → detalhe |
| `--stagger-step` | 30 ms | atraso entre camadas, 1× por navegação |
| View Transition | 220 ms | troca de modo |

**View Transitions — decisão e plano B.** A tentativa primária é
`experimental.viewTransition` do Next (o repo está em 15.5.14). Se ela
desestabilizar o build — o `next.config.ts` já usa uma função `webpack`
customizada, então há risco real de interação —, cai para um wrapper próprio sobre
`router.push` com `document.startViewTransition`, protegido por
`if (!document.startViewTransition) return fn()`. Nas duas variantes, o palco 3D
é o elemento compartilhado da transição, e tudo respeita `prefers-reduced-motion`.

Anima-se **apenas** `opacity` e `transform`. Nunca `width`, `height` ou `color`
em lista. Animação infinita só em LED/dot ≤ 8 px.

### 3.5 Correção de contraste

O botão primário usa hoje `#ffffff` sobre teal `#2dd4bf` — **2,2:1, reprova AA**.
Passa a `#000000` sobre teal — **11,2:1, passa AAA**. Vale para todo botão de
ação primária do app.

---

## 4. Arquitetura

### 4.1 As camadas

Do fundo para a frente, dentro de um único stacking context:

```
z 0   FieldStage      canvas WebGL persistente, ocupa 100% da janela
z 1   Atmosfera       vinheta + granulado + scanline (pointer-events: none)
z 10  ModeSurface     conteúdo da rota (transparente por padrão)
z 20  HUD             leituras, barra de cor, etiquetas de BC, retículo
z 30  Chrome          espinha (46 px), telemetria do topo, trilho de tempo
z 40  CommandBar      pílula de vidro, âncora da navegação
z 50  Overlays        sheets, popovers, ⌘K expandido
```

### 4.2 O palco 3D persistente

Hoje existem **dois** `<Canvas>` do React Three Fiber:
`components/viewer/vtk-viewer.tsx:932` (1.575 linhas) e
`components/viewport-3d/index.tsx:419` (648 linhas). São implementações paralelas
do mesmo problema, e a segunda pertence à duplicação de `src/modules/*`.

A Sala de Controle exige **um** palco, montado no layout raiz — não na árvore de
rotas —, para que ele **não desmonte** ao navegar. No App Router isso é direto:
um layout não remonta quando as rotas filhas trocam.

- `components/stage/field-stage.tsx` — client component, dono do único `<Canvas>`.
  Nasce da fusão de `vtk-viewer.tsx` (que é o mais completo: LUT Turbo, planos de
  corte, exagero em Z, gizmo, setas de carga) com o que `viewport-3d` tiver de
  útil. `viewport-3d/index.tsx` é então **removido**, junto com o alias
  `@modules` do `next.config.ts` e todo `src/modules/*`.
- `lib/stores/stage.ts` — store zustand com
  `{ simulationId, field, timestep, camera, zExaggeration, cutPlanes, intensity }`.
  As rotas **escrevem**; o palco **lê**. Nenhuma rota toca no `<Canvas>`.
- Rotas sem corpo de prova (`/settings`, `/experiments`) não desmontam o palco:
  baixam `intensity` para um estado ocioso de baixa luminosidade. O chão nunca
  some.
- Desempenho: um contexto WebGL em vez de dois; `frameloop="demand"` quando não há
  animação de timeline correndo; `dpr={[1, 2]}` limitado.

### 4.3 Modos e rotas

São 13 arquivos `page.tsx`: **12 telas** mais `/simulations/new`, que é um redirect
de 23 linhas para `/solver` e nunca pinta nada. As rotas continuam existindo e continuam sendo deep-linkáveis. O que muda é
que elas param de desenhar o próprio cromo e passam a renderizar dentro de
`ModeSurface`, que é transparente. Cada rota declara sua intenção de palco:

```ts
// toda page.tsx declara sua intenção por hook, no topo do componente
useStageIntent({ specimen: "current", hud: "full", surface: "transparent" });
```

No App Router, o layout não consegue ler exports do módulo da página filha (eles são
compilados separadamente), então a intenção é declarada por hook e não por
`export const stageIntent`.

| Rota | specimen | hud | surface |
|---|---|---|---|
| `/` | current | full | transparent |
| `/dashboard` | current | minimal | glass-dock |
| `/simulations` | gallery | minimal | glass-full |
| `/simulations/[id]` | current | full | transparent |
| `/solver` | current | minimal | glass-full |
| `/analytics`, `/surrogate`, `/sensitivity`, `/timeseries`, `/optimization`, `/experiments` | current | minimal | glass-dock |
| `/settings` | none | none | glass-full |
| `/simulations/new` | — | — | redirect para `/solver`, sem palco |

### 4.4 Navegação

- **Espinha (46 px).** Coluna à esquerda, fundo transparente com filete
  `rgba(30,30,44,.7)` à direita. Logo no topo, sete ícones de modo, engrenagem no
  rodapé. Item ativo: barra teal de 2 px com glow na borda esquerda + ícone teal.
  Tooltip via Radix (já instalado) com atraso de 300 ms. Alvo de toque: 46×44.
- **Barra de comando.** Pílula de vidro de 720×52, centrada, a 46 px do rodapé.
  Contém busca, chips de modo (Campo · Sondas · Surrogate · Sobol) e o atalho ⌘K.
  Absorve o `command-palette/index.tsx` que já existe (724 linhas) — ele deixa de
  ser um overlay que aparece e vira o objeto permanente de navegação.
- **Telemetria do topo (42 px).** Sem caixa: wordmark, trilha
  (`bancada › terzaghi-1d › tet10`), e à direita solver/latência/relógio. Substitui
  a `status-bar.tsx` do rodapé, cuja função de LED sobe para cá.
- **Trilho de tempo (26 px, rodapé).** Barra de 2 px com preenchimento teal e
  polegar de 10 px, mais `50 / 100` e `Δt`. Alvo de toque do polegar: 20×20 mínimo,
  `aria-label` + `aria-valuetext` obrigatórios.

---

## 5. O painel de análise: chapa espaço-tempo

Substitui o `probe-chart/index.tsx` (754 linhas) e o dock de sondas.

**Diagnóstico.** Oito séries sobrepostas de perfis quase paralelos são
indistinguíveis; a legenda de oito itens custa mais altura do que o gráfico; e o
eixo de profundidade deitado briga com o corpo de prova, que está de pé.

**Solução.** Uma imagem no lugar das oito curvas:

- **Eixo X = tempo** (0 → 10 s), **eixo Y = profundidade** (10 m no topo → 0 m na
  base), **cor = pressão de poros** normalizada, em Turbo.
- Renderização: 56 colunas × 34 linhas. Em produção sai do próprio `results`
  carregado (mesma fonte do viewer), reamostrado para a grade da chapa —
  **não** de uma solução analítica embutida. Quando não há resultado, o painel
  mostra o estado honesto de vazio, igual ao resto do app.
- **Cursor vertical** no passo de tempo corrente, com marcador triangular no topo,
  ligado ao mesmo `timestep` do trilho de tempo e do palco 3D. Arrastar o cursor
  move os três.
- **Fatia lateral** (118 px) à direita: o perfil vertical no instante do cursor,
  em teal, com área preenchida — a leitura clássica sem a sopa de linhas.
- **Barra de cor** própria, gerada do mesmo interpolador Turbo do mesh (regra do
  `DESIGN.md` §4).
- **Rodapé de leitura** (84 px): sonda em z, percentual dissipado e t₉₀.

Como a Sala de Controle não tem "painéis de página", este painel é o **modo
Sondas**: um overlay de vidro que a barra de comando abre sobre o campo, com o
palco reenquadrando a câmera para que o corpo de prova não fique atrás do
overlay.

Os mockups do canvas usam a série de Terzaghi
(`p/p₀ = Σ (2/M)·sen(M·Z)·exp(−M²·Tv)`, com o deslocamento como integral da
deformação) apenas para gerar curvas de forma correta no desenho. **A
implementação lê o resultado real.**

---

## 6. Sistema responsivo

A regra que resolve o defeito nº 1: **quando falta largura, quem recolhe são os
painéis, nunca o campo.** Piso duro: o palco nunca abaixo de 560 px de largura
útil.

| Faixa | Modo | Comportamento |
|---|---|---|
| ≥ 1440 | Sala completa | espinha + HUD completo + overlays ancorados |
| 1280–1439 | Sala padrão | overlays de análise recolhem para a barra de título |
| 1152–1279 | Sala compacta | HUD reduz para leituras essenciais; grid 2 col |
| 1024–1151 | Compacta + sheet | overlays viram sheets de vidro; espinha auto-colapsa |
| 768–1023 | Instrumento portátil | sheets sobre o campo + tab bar de 4 itens |
| < 768 | Leitura | espinha vira drawer; header móvel de 48 px; grid 1 col |

Implementação: classes Tailwind (`grid-cols-1 xl:grid-cols-2` etc.) substituindo
os 30 grids inline `1fr 1fr`; **container queries** onde o painel manda mais que a
janela (o dock de sondas não deve reagir à largura da janela, e sim à sua própria).

---

## 7. A dívida estrutural vai junto

Não é um "depois". Cada agente que tocar numa rota entrega a rota **limpa**:

1. `style={{}}` → Tailwind e primitivos. Meta: de 1.303 para < 300 no total.
2. 30 grids `1fr 1fr` → classes responsivas. Meta: 0.
3. 37 `onMouseEnter` de estilo → `:hover` / `:focus-visible` / `:active` em CSS.
4. 379 hex hardcoded → tokens. Os 6 em cores proibidas primeiro
   (`properties-panel/index.tsx:23`, `property-editor/index.tsx:145,178,350,360`,
   `viewer/vtk-viewer.tsx:302`).
5. `solver/page.tsx` (2.701 linhas) → `ConfigPanel`, `BcPanel`, `StatusReadout`,
   `RunControls`, `ResultsSection` — movendo a lógica de localStorage **intacta**.
6. `src/modules/*` removido inteiro, com o alias `@modules` do `next.config.ts`.
7. Duplicados `dashboard-cards.tsx` / `recent-simulations.tsx` (existem em `app/`
   **e** em `app/dashboard/`) unificados. `layout/header.tsx` e `layout/footer.tsx`
   mortos, deletados.
8. A11y: `aria-label` + `aria-valuetext` no trilho de tempo; ⌘K como dialog
   semântico; alvos ≥ 36 px; contrastes revalidados sobre o campo.
9. Bug real: o gráfico "Desempenho" do `/analytics` não renderiza barras.
10. Bug real: colisão do botão "Treinar Novo Modelo" com a tabela em `/analytics`.

---

## 8. Riscos

| Risco | Mitigação |
|---|---|
| Fundir dois `<Canvas>` quebra o viewer | `vtk-viewer.tsx` é a base (mais completo); `viewport-3d` só doa o que faltar. Testes de mesh/planos de corte antes de deletar. |
| `experimental.viewTransition` × `webpack` custom | Plano B já definido (§3.4): wrapper próprio com feature detection. |
| Palco persistente vaza memória entre rotas | Uma store, um canvas, `dispose` explícito de geometrias ao trocar de simulação; medir com `renderer.info`. |
| Texto HUD ilegível sobre campo claro | Scrims + `text-shadow` obrigatórios; contraste medido, não estimado. |
| Agentes paralelos colidindo | Contrato de arquivos por agente (§9), fundação entregue antes do fan-out. |
| Perda de comportamento na decomposição do solver | A lógica de quota/poda move-se intacta, sem reescrita; teste antes/depois com localStorage cheio. |
| Screenshots do TCC invalidados | Reassar os 23 em 3840×2160 ao final, como etapa própria. |

---

## 9. Execução

### Fase 0 — Fundação (sequencial, sem paralelismo)

Tudo depende dela, então não vai para agente paralelo.

Branch `feat/sala-de-controle`. ESLint flat config. Tokens v2 no `globals.css`
(escala tipográfica, materiais, movimento). Primitivos novos em
`components/ui/`: `HudText`, `GlassPanel`, `ChannelReadout`, `MicroLabel`,
`Reticle`. `components/stage/field-stage.tsx` + `lib/stores/stage.ts`.
`components/layout/control-room.tsx` (espinha, telemetria, barra de comando,
trilho de tempo). Sistema de movimento + View Transitions.

**Gate:** `npx tsc --noEmit` e `npm run test` verdes; o palco renderiza e
sobrevive a uma navegação sem remontar (verificado no browser, não presumido).

### Fase 1 — Fan-out por rota (paralelo, um agente por rota)

Cada agente recebe: este spec, o `DESIGN.md` v2, uma rota, e um contrato de
arquivos que ele pode tocar. Nenhum agente edita `globals.css`, `field-stage.tsx`,
`control-room.tsx` ou qualquer arquivo da fase 0.

| Agente | Rota | Arquivos |
|---|---|---|
| 1 | `/` | `app/page.tsx` |
| 2 | `/dashboard` | `app/dashboard/**` + unificação dos duplicados |
| 3 | `/solver` | `app/solver/page.tsx` → decomposição em 5 componentes |
| 4 | `/simulations` + `[id]` | `app/simulations/**` |
| 5 | `/analytics` + `/surrogate` | inclui o bug das barras |
| 6 | `/sensitivity` + `/optimization` | |
| 7 | `/timeseries` + `/experiments` + `/settings` | |

### Fase 2 — Modo Sondas (sequencial, maior risco)

A chapa espaço-tempo, seu acoplamento ao `timestep` do palco, e a remoção do
`probe-chart`. Feito depois do fan-out para já nascer sobre a estrutura final.

### Fase 3 — Higiene e verificação

Remoção de `src/modules/*` e do alias `@modules`. Deleção dos arquivos mortos.
`requesting-code-review`. `verification-before-completion` com screenshots
antes/depois em 1440 / 1280 / 1024 / 768. Reassar `tcc-assets/`. Reescrever
`DESIGN.md` como v2.

---

## 10. Definição de pronto

Por rota, antes de considerar entregue:

- [ ] Zero hex fora de tokens; zero `onMouseEnter` de estilo; zero inglês na UI
- [ ] Estados de carregando, vazio e erro/503 presentes e coerentes
- [ ] Números em mono + `tabular-nums` + unidade separada; tabelas alinhadas à direita
- [ ] Hover/active/focus-visible acessíveis por teclado; movimento respeita `prefers-reduced-motion`
- [ ] Usável a 1440, 1280, 1024 e 768 px — **com o palco 3D visível em todas**
- [ ] `npm run test` + `npx tsc --noEmit` verdes
- [ ] Screenshot antes/depois arquivado

Global:

- [ ] `grep -c "style={{" frontend/src` < 300
- [ ] `grep -c "1fr 1fr" frontend/src` = 0
- [ ] Um único `<Canvas>` em toda a árvore
- [ ] `src/modules/` não existe mais
