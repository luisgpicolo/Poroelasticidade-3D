# CLAUDE.md — Poroelasticidade-3D

Simulador 3D de poroelasticidade (equações de Biot): backend FastAPI + FEniCSx +
Celery (Docker), frontend Next.js 15 / React 19 na Vercel. Quando o Docker está
offline, o frontend resolve analiticamente no navegador (`terzaghi-solver.ts`).

## Regras para o frontend (OBRIGATÓRIO)

- **Antes de qualquer trabalho de UI, leia `frontend/DESIGN.md`** e siga o brief
  (paleta teal/âmbar sobre preto AMOLED, Space Grotesk + JetBrains Mono, tokens
  CSS como fonte única, colormap Turbo — rainbow/jet proibido).
- All user-facing interface text is in **English**, with English number/date formatting.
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
- CI: verde — os jobs de backend instalam as dependências via
  `pip install -e '.[dev]'` a partir do `backend/pyproject.toml`
  (não existe `requirements.txt` e ele não é necessário).
- Docker nesta máquina: o Docker Desktop do Windows está quebrado — use a
  distro WSL `poro3d`: `wsl -d poro3d -u root bash -c 'docker ...'` (repo em
  `/mnt/d/Projetos/Poroelasticidade-3D`). Um container `fem-dataset500` pode
  estar gerando dataset em background: não pará-lo nem rodar
  `docker system prune`.

## Fluxo de git deste repositório

The user authorized committing and pushing the verified frontend revision to
`main` after backing up the completed cloud version. Cloud commit `2a3aa431`
was cloned with full history to `D:\Backups\Poro3D\cloud-20260904-191819-2a3aa431`
and verified before integration. Recheck remote main before pushing; if it has
advanced, preserve that version and integrate it first. Never force-push.
