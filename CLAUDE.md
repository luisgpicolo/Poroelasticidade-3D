# CLAUDE.md — Poroelasticidade-3D

Simulador 3D de poroelasticidade (equações de Biot): backend FastAPI + FEniCSx +
Celery (Docker), frontend Next.js 15 / React 19 na Vercel. Quando o Docker está
offline, o frontend resolve analiticamente no navegador (`terzaghi-solver.ts`).

## Regras para o frontend (OBRIGATÓRIO)

- **Antes de qualquer trabalho de UI, leia `frontend/DESIGN.md`** e siga o brief
  (paleta teal/âmbar sobre preto AMOLED, Space Grotesk + JetBrains Mono, tokens
  CSS como fonte única, colormap Turbo — rainbow/jet proibido).
- Todo texto de interface em **português brasileiro com acentuação correta**.
- Hover/focus em CSS (`:hover`/`:focus-visible`), nunca via `onMouseEnter`.
- Componentes novos: sem `style={{}}` inline quando evitável — Tailwind v4 +
  primitivos em `src/components/ui/`.

## Fatos do projeto que economizam tempo

- Presets de reservatório usam **geometria real** assada de datasets públicos
  (`frontend/src/lib/reservoir-grids/*.json`, gerados por
  `scripts/bake_reservoir_grid.py` / `bake_groningen_csv.py`).
- A física analítica é consolidação confinada (1-D em z, por coluna) — fiel ao
  FEM com as BCs atuais; ver comentários em `terzaghi-solver.ts`.
- Resultados persistem em `localStorage` com poda/evicção por cota
  (`solver/page.tsx`) — não remover.
- CI: os jobs de backend falham por um `requirements.txt` ausente (problema
  pré-existente); o sinal verde relevante é o build do frontend/Vercel.

## Fluxo de git deste repositório

Commits direto na `main`, **sempre** criando antes um branch de backup
`backup/main-pre-<slug>` e dando push dele (rede de segurança para rollback).
Mensagens em conventional commits.
