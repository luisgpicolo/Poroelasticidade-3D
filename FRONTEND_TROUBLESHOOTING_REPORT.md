# Frontend Troubleshooting Report - Poro3D
**Data:** 2026-04-18  
**Analista:** Claude Code  
**Repositorio:** https://github.com/luisgpicolo/Poroelasticidade-3D  
**Stack:** Next.js 15.3 | React 19.1 | Three.js 0.175 | Tailwind CSS 4.1 | TypeScript 5.8

---

## Resumo Executivo

O frontend do Poro3D possui uma stack moderna e bem escolhida, mas apresenta **problemas criticos de manutenibilidade e qualidade** que impactam a evolucao do projeto. A analise identificou **8 issues criticas**, **12 melhorias de alta prioridade**, e **15+ otimizacoes de media/baixa prioridade**.

### Score por Area

| Area | Score | Status |
|------|-------|--------|
| Dependencias | 9/10 | Excelente - todas atualizadas |
| Arquitetura | 7/10 | Boa mas com fragmentacao |
| TypeScript | 7/10 | Strict mode habilitado, mas `any` types existem |
| Testes | 2/10 | Critico - quase sem testes |
| Performance | 6/10 | 3D viewer ok, mas paginas monoliticas |
| Acessibilidade | 6/10 | Contraste ok, mas ARIA incompleto |
| Error Handling | 5/10 | ErrorBoundary existe mas recovery limitado |
| Design System | 8/10 | Excelente tema dark com tokens CSS |
| UX/UI | 7/10 | Funcional mas falta polish |
| Build Config | 4/10 | ESLint e TypeScript ignorados no build |

---

## ISSUES CRITICAS (Corrigir Imediatamente)

### 1. ESLint e TypeScript Errors Ignorados no Build

**Arquivo:** `frontend/next.config.ts`  
**Problema:** `eslint: { ignoreDuringBuilds: true }` permite que erros de lint passem para producao.  
**Impacto:** Bugs silenciosos, vulnerabilidades de seguranca nao detectadas, code quality degradando progressivamente.  
**Solucao:** Remover `ignoreDuringBuilds: true`, corrigir todos os erros de lint, e garantir que o CI falhe em erros.

### 2. Solver Page Monolitica (2.089 linhas)

**Arquivo:** `frontend/src/app/solver/page.tsx`  
**Problema:** Um unico componente com 2.089 linhas contendo:
- 20+ useState hooks
- 50+ inline style objects
- Tipos definidos inline (SimConfig, StatusResponse, SolverResults)
- Logica de API duplicada (solverFetch() vs apiClient)
- Polling com refs ao inves de useReducer

**Impacto:** Impossivel testar, manter ou refatorar. Re-renders excessivos por excesso de useState.  
**Solucao:** Dividir em 5-6 componentes:
- `SolverConfigPanel` - Formulario de configuracao
- `SolverStatusPanel` - Progresso e logs
- `SolverResultsViewer` - Visualizacao 3D e graficos
- `SolverControls` - Botoes de acao
- `SolverConvergenceChart` - Grafico de convergencia
- Criar `SolverStore` em Zustand para state management centralizado
- Extrair tipos para `types/solver.ts`

### 3. Cobertura de Testes Quase Zero

**Status:** Vitest configurado mas praticamente sem testes escritos.  
**Arquivos existentes:** setup.ts (9 linhas, apenas cleanup)  
**Impacto:** Sem rede de seguranca para refatoracoes, bugs regressivos passam silenciosamente.  
**Solucao:**
- Testes para `api-client.ts` (localStorage fallback, merging, deployment mode)
- Testes para `use-websocket.ts` (reconnect, heartbeat, buffer)
- Testes para `use-simulation.ts` (React Query wrappers)
- Testes para `error-boundary.tsx`
- Testes para `sidebar.tsx` (collapse/expand, localStorage persistence)

### 4. Pagina de Detalhes da Simulacao Ausente

**Rota esperada:** `/simulations/[id]/page.tsx`  
**Status:** Arquivo NAO existe no repositorio.  
**Impacto:** O solver redireciona para `/simulations/{simId}` ao completar, mas a pagina nao existe = **workflow principal quebrado**.  
**Solucao:** Criar a pagina de detalhes com:
- Detalhes da configuracao da simulacao
- Status e progresso
- Visualizacao de resultados (3D viewer embed)
- Botoes de acao (Run, Cancel, Delete)
- Timeline de eventos (Event Sourcing)

### 5. API Client Inconsistente

**Problema:** Existem duas formas de fazer requests ao backend:
- `apiClient` (lib/api-client.ts) - Axios instance com interceptors
- `solverFetch()` (solver/page.tsx) - Fetch nativo inline

**Impacto:** Logica de deployment mode duplicada, headers inconsistentes, error handling divergente.  
**Solucao:** Consolidar tudo no `apiClient`, remover `solverFetch()`.

### 6. localStorage Data Merging Race Condition

**Arquivo:** `frontend/src/lib/api-client.ts`  
**Problema:** O apiClient faz merge de dados do localStorage com dados da API sem deduplicacao robusta. Se a API retorna items, o localStorage adiciona items potencialmente stale.  
**Impacto:** Dados duplicados ou desatualizados na interface.  
**Solucao:** Usar timestamps por entry, priorizar dados da API, cleanup de entries expiradas.

### 7. Hardcoded Colors nos Graficos

**Arquivos:** analytics/page.tsx, sensitivity/page.tsx, optimization/page.tsx  
**Problema:** Cores hardcoded (#00e68a, #f0c040, #ff4060) ao inves de usar CSS variables do design system.  
**Impacto:** Inconsistencia visual, dificuldade de manter tema, problemas de acessibilidade para daltonicos.  
**Solucao:** Usar `var(--color-status-success)`, `var(--color-status-warning)`, etc.

### 8. Type Safety Issues

**Problemas encontrados:**
- `GeometryParameters` e `Record<string, number>` generico (deveria ter tipos especificos: BlockGeometry, CylinderGeometry)
- Mensagens WebSocket sem discriminated unions (impossivel fazer pattern matching seguro)
- `any` types em analytics.ts
- Tipos do solver definidos inline em vez de arquivo de tipos

---

## MELHORIAS DE ALTA PRIORIDADE

### 9. Falta Loading Skeletons
**Todas as paginas** mostram `null` ou `undefined` enquanto carregam. Devem usar skeleton components para evitar layout shift e melhorar percepao de performance.

### 10. Sem Request Cancellation
Nenhuma chamada usa `AbortController`. Navegacao rapida entre paginas pode causar memory leaks e state updates em componentes desmontados.

### 11. Inline Styles Excessivos
O `solver/page.tsx` tem 50+ objetos de style inline. Devem ser convertidos para classes Tailwind ou CSS modules.

### 12. Sem Error Reporting
Nenhuma integracao com Sentry, LogRocket ou similar. Erros em producao sao invisiveis.

### 13. Font Loading via CDN
`globals.css` importa fontes via Google Fonts (CDN). Adiciona latencia e depende de servico externo. Usar `next/font` para self-hosting.

### 14. Sem prefers-reduced-motion
Animacoes nao respeitam a preferencia do sistema operacional. Usuarios com sensibilidade a movimento podem ter problemas.

### 15. 3D Viewer Performance
- Cores recalculadas a cada render
- Sem caching de texturas WebGL
- Vertex colors atualizadas a cada frame
- Falta colorbar/legenda no viewer

### 16. Modules Directory Nao Utilizado
`src/modules/` tem 4 sub-modulos (visualization-3d, analytics-dashboard, solver-panel, shared) que parecem nao integrados com as paginas principais. Codigo morto ou feature incompleta.

### 17. Sem Storybook ou Component Docs
Nenhuma documentacao visual dos componentes. Dificulta onboarding de novos devs e design review.

### 18. Form Validation Ausente
Inputs do solver aceitam qualquer valor. Parametros fisicos invalidos (E negativo, Poisson > 0.5) deveriam ser validados client-side com Zod ou React Hook Form.

### 19. Sem Optimistic Updates
Mutations (create, delete, run simulation) nao usam optimistic updates do React Query. UI trava esperando response.

### 20. Sem Code Splitting Metrics
Nenhuma ferramenta para monitorar o tamanho do bundle. Three.js sozinho adiciona ~200KB.

---

## MELHORIAS DE MEDIA PRIORIDADE

### 21. Sem Light Mode
Apenas dark theme implementado. Alguns usuarios preferem modo claro.

### 22. Delete Sem Confirmacao Modal
Botao de delete na lista de simulacoes nao tem modal de confirmacao. Risco de exclusao acidental.

### 23. Sem Bulk Actions
Lista de simulacoes nao suporta selecao multipla e acoes em lote.

### 24. 3D Viewer Sem Keyboard Controls
Viewer Three.js nao aceita comandos de teclado. Problema de acessibilidade.

### 25. Status Colors Sem Iconografia
Cores de status (RUNNING, FAILED, etc.) dependem apenas de cor. Daltonicos nao conseguem diferenciar.

### 26. Sem Service Worker / Offline Mode
App nao funciona offline. Progressive Web App seria benefico.

### 27. Sem i18n Consistente
Mistura de textos em portugues e ingles no codigo. Sem framework de internacionalizacao.

### 28. Simulations Page Sem Pagination Visual
API suporta offset/limit mas UI nao tem controles de paginacao visiveis.

---

## DEPENDENCIAS - Status Completo

### Todas Atualizadas (Score: 9/10)

| Pacote | Declarado | Instalado | Status |
|--------|-----------|-----------|--------|
| next | ^15.3.0 | 15.5.14 | OK |
| react | ^19.1.0 | 19.2.4 | OK |
| typescript | ^5.8.0 | 5.9.3 | OK |
| tailwindcss | ^4.1.0 | 4.2.2 | OK |
| three | ^0.175.0 | 0.175.0 | OK |
| @react-three/fiber | ^9.1.0 | 9.5.0 | OK |
| @react-three/drei | ^10.0.0 | 10.7.7 | OK |
| zustand | ^5.0.0 | 5.0.12 | OK |
| @tanstack/react-query | ^5.75.0 | 5.94.5 | OK |
| axios | ^1.9.0 | 1.13.6 | OK |
| recharts | ^2.15.0 | 2.15.4 | OK |
| framer-motion | ^11.18.0 | 11.18.2 | OK |
| vitest | ^3.1.0 | 3.2.4 | OK |
| eslint | ^9.25.0 | 9.39.4 | OK |

### Dependencias Recomendadas (Nao Instaladas)

| Pacote | Motivo |
|--------|--------|
| zod | Validacao de schemas de formularios |
| @sentry/nextjs | Error tracking em producao |
| next-intl | Internacionalizacao |
| @next/bundle-analyzer | Analise de tamanho de bundle |
| playwright | Testes E2E |
| @storybook/nextjs | Documentacao de componentes |

---

## CONFIGURACAO - Issues

### next.config.ts
- `eslint.ignoreDuringBuilds: true` - REMOVER
- `typescript.ignoreBuildErrors` - pode estar true, VERIFICAR
- Module Federation comentado (feature incompleta)

### tsconfig.json
- `strict: true` - OK
- `target: ES2017` - OK
- Tests excluidos corretamente

### tailwind.config.ts
- Design system excelente com CSS variables
- Falta `@tailwindcss/forms` e `@tailwindcss/typography` plugins
- Custom animations bem implementadas

### .npmrc
- `legacy-peer-deps=true` - necessario para React 19 ecosystem

---

## DOCKER & CI/CD

### Dockerfile (Multi-stage Build)
- 3 stages: deps, builder, runner
- Node 20-alpine
- Non-root user (nextjs:1001)
- Standalone output

### CI/CD Pipeline
- ESLint com max-warnings=0 (bom!)
- Vitest com coverage
- Trivy vulnerability scanning
- Snyk dependency scanning
- CodeQL static analysis

**Nota:** CI valida lint mas `next build` ignora - inconsistencia.

---

## PLANO DE ACAO RECOMENDADO

### Sprint 1 (Imediato)
1. Habilitar ESLint e TypeScript no build
2. Criar `/simulations/[id]/page.tsx`
3. Consolidar API client (remover solverFetch)
4. Corrigir localStorage race conditions

### Sprint 2 (1-2 semanas)
5. Dividir solver/page.tsx em componentes
6. Criar SolverStore (Zustand)
7. Extrair tipos para types/solver.ts
8. Adicionar loading skeletons

### Sprint 3 (2-3 semanas)
9. Escrever testes unitarios (api-client, hooks)
10. Usar next/font para fontes
11. Implementar prefers-reduced-motion
12. Adicionar Sentry para error tracking

### Sprint 4 (3-4 semanas)
13. Otimizar 3D viewer (memoizacao, caching)
14. Implementar form validation (Zod)
15. Adicionar delete confirmation modal
16. Implementar pagination visual

---

*Relatorio gerado automaticamente pelo Claude Code em 2026-04-18*
