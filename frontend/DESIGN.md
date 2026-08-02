# DESIGN.md — Identidade visual do Poroelasticidade-3D

> **Plano de execução premium:** `frontend/PREMIUM-REDESIGN-PLAN.md` contém a auditoria
> completa (commit base `b062a12`) e o plano faseado que materializa este brief.
> **Leia este arquivo antes de criar ou alterar QUALQUER interface.**
> Ele existe para impedir a regressão ao "look default de IA" (indigo + Inter +
> cards cinza). Toda decisão visual nova deve ser coerente com este brief.

## 1. Conceito: "Bancada de instrumentação científica"

A interface é um **instrumento de medição**, não um site. Referências:
painel do ParaView/Petrel, osciloscópios, cluster de instrumentos industriais,
e o rigor tipográfico de ferramentas como o Blender. Fundo preto verdadeiro
(AMOLED), dados em destaque, cromo discreto, leituras numéricas em mono.

## 2. Paleta (tokens em `src/app/globals.css` — fonte única da verdade)

| Papel | Token | Valor | Uso |
|---|---|---|---|
| Base | `--bg-base` | `#000000` | Preto AMOLED verdadeiro (decisão deliberada — não mudar) |
| **Acento primário** | `--accent-primary` | `#2dd4bf` (teal) | Ações, seleção, foco. *Identidade: fluido na rocha* |
| Acento quente | `--accent-warm` | `#fbbf24` (âmbar) | Cargas, destaques físicos (setas de compressão 3D) |
| Em execução | `--status-running` | `#22d3ee` (ciano) | Spinners/estados ativos |
| Sucesso / Aviso / Erro | tokens de status | verde / âmbar / vermelho | Semântica fixa |

**Proibido:** indigo/violeta `#6366f1`/`#5b5bd6` (era o default de IA), gradientes
arco-íris em dados, cores fora dos tokens.

**Exceção de SÉRIE DE DADOS (segunda e última permitida fora dos tokens):** gráficos
estáticos e de vídeo que precisem de mais de duas séries usam, como terceira e quarta
cores, rosa `#f472b6` e zinco `#e4e4e7`. Motivo: três benchmarks (Terzaghi/Mandel/Cryer)
e quatro perfis de `Tv` não cabem em teal + âmbar sem perder discriminabilidade, e
dessaturar o teal produziria duas séries quase idênticas. Vale **só para séries de
gráfico** — nunca para cromo, componentes ou destaque de marca. Fonte única:
`SERIES` em `video/scripts/estilo_video.py`; registro em `video/roteiro.md`.

## 3. Tipografia (via `next/font` em `layout.tsx`)

- **Space Grotesk** (`--font-sans`) — UI, títulos. Voz técnico-geométrica.
- **JetBrains Mono** (`--font-mono`) — TODA leitura numérica, logs, unidades,
  coordenadas, badges de BC. Números tabulares globais (`tabular-nums`).
- Nunca usar Inter/system como identidade. Hierarquia por peso e tamanho
  (12/13 px corpo denso, 10-11 px apenas para metadados com `--text-tertiary`).

## 4. Visualização científica

- **Colormap: Turbo** (`d3-scale-chromatic`, LUT em `vtk-viewer.tsx`).
  Alternativa aceitável: viridis. **Rainbow/jet é proibido** (não-uniforme
  perceptualmente). A legenda DEVE ser gerada do mesmo interpolador do mesh.
- Viewer 3D: faces de BC usam teal (drenado) e vermelho (engastado); setas de
  carga em âmbar. Exagero vertical sempre rotulado "(visual)".
- **Exceção cartesiana (única permitida fora dos tokens):** a tríade de eixos
  X/Y/Z do gizmo de orientação e dos rótulos de eixo usa vermelho/verde/azul
  (`#e5484d`/`#4ade80`/`#60a5fa`) — convenção universal de visualização
  científica (ParaView, Blender). São literais porque vão para materiais WebGL,
  que não resolvem `var(--...)`. Fonte única: `AXIS_TRIAD` em `vtk-viewer.tsx`.
  Não usar esses valores em cromo/dados/UI — apenas na semântica de eixos 3D.

## 5. Regras de implementação

1. **Tokens, sempre.** Nenhuma cor/raio/espacamento hardcoded em componente
   novo — use `var(--...)`. Fallbacks inline devem usar o MESMO valor do token.
2. **Sem `style={{}}` em código novo** quando houver alternativa — preferir
   Tailwind (já instalado, v4) e classes; hover/focus em **CSS**
   (`:hover`/`:focus-visible`), nunca `onMouseEnter` para estilo.
3. **Primitivos antes de páginas**: botões/inputs/cards novos nascem em
   `src/components/ui/` com variantes (clsx/tailwind-merge), e as páginas compõem.
4. **PT-BR com acentuação correta** em todo texto de UI (já auditado — não
   introduzir strings sem acento). Termos técnicos consagrados podem ficar em
   inglês (solver, surrogate, speedup).
5. **Estados obrigatórios** em qualquer tela de dados: loading, vazio, erro —
   com a mesma linguagem visual (não inventar variações).
6. **Movimento**: framer-motion já instalado; microinterações ≤200 ms,
   easing padrão dos tokens; respeitar `prefers-reduced-motion`.

## 6. Dívidas conhecidas (roadmap de migração)

- ~1.250 `style={{}}` inline herdados → migrar por página para Tailwind/primitivos.
- `solver/page.tsx` (~2.300 linhas) → quebrar em componentes.
- `src/modules/*` é implementação paralela duplicada → consolidar e remover.
- Grids fixos `1fr 1fr` → responsividade <1280px.
- A11y: aria/teclado nos controles custom (selects/sliders/timeline).
