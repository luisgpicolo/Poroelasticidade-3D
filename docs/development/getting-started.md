# Guia de Inicio Rapido

## Pre-requisitos

Antes de comecar, certifique-se de ter instalado:

| Ferramenta | Versao Minima | Verificacao |
|-----------|---------------|-------------|
| **Docker** | 24.0+ | `docker --version` |
| **Docker Compose** | 2.20+ | `docker compose version` |
| **Python** | 3.11+ | `python --version` |
| **Node.js** | 20 LTS+ | `node --version` |
| **npm** | 10+ | `npm --version` |
| **Git** | 2.40+ | `git --version` |
| **Make** | qualquer | `make --version` |

### Opcional (para desenvolvimento local sem Docker)

| Ferramenta | Descricao |
|-----------|-----------|
| **FEniCSx** | Solver FEM (recomendado via Docker) |
| **CUDA Toolkit 12+** | Aceleracao GPU para surrogates ML |
| **Gmsh** | Geracao de malhas (CLI + Python API) |

---

## Clonando o Repositorio

```bash
git clone https://github.com/seu-usuario/Poroelasticidade-3D.git
cd Poroelasticidade-3D
```

## Configuracao do Ambiente

### 1. Copiar variaveis de ambiente

```bash
cp .env.example .env
```

Edite o `.env` conforme necessario. As variaveis principais sao:

```env
# Banco de dados (POSTGRES_* configura o container; DB_* e lido por
# backend/src/shared/config.py)
POSTGRES_USER=poroelastic
POSTGRES_PASSWORD=<defina-uma-senha>
POSTGRES_DB=poroelastic3d
DB_USER=poroelastic
DB_PASSWORD=<defina-uma-senha>
DB_NAME=poroelastic3d

# Redis — broker E backend de resultados do Celery (nao existe CELERY_BROKER_URL)
REDIS_URL=redis://redis:6379/0

# MinIO
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=<defina-uma-senha>

# JWT (prefixo AUTH_; um SECRET_KEY "pelado" e ignorado)
AUTH_SECRET_KEY=<gere-uma-chave-segura>
```

### 2. Subir os servicos

```bash
make dev-core   # nucleo: postgres, redis, minio, backend, worker, frontend
make dev        # tudo (profile full): + Keycloak, LGTM, MLflow, Dagster, Streamlit
```

`make dev-core` executa `scripts/start-dev.sh`, que:
- constroi as imagens (`up -d --build`);
- sobe PostgreSQL, Redis e MinIO e espera os health checks;
- aplica as migracoes do banco (`alembic upgrade head`);
- sobe backend (FastAPI), worker (Celery) e frontend (Next.js).

Os servicos opcionais ficam atras de profiles do Compose (`auth`,
`observability`, `mlflow`, `pipeline`, `dashboard`, `tunnel`, `full`) — veja
[docker-workflow.md](docker-workflow.md).

> Depois de cada `git pull`, rode `make rebuild`: as imagens nao se
> reconstroem sozinhas e a stack passa a rodar codigo antigo em silencio.

### 3. Configuracao alternativa (sem Make)

```bash
docker compose up -d --build                      # nucleo
docker compose --profile full up -d --build       # tudo
```

---

## Verificando os Servicos

Apos `make dev`, verifique se todos os servicos estao rodando:

| Servico | URL | Esperado |
|---------|-----|----------|
| **Frontend** | http://localhost:3000 | Pagina inicial da aplicacao |
| **API (Swagger)** | http://localhost:8000/api/docs | Documentacao interativa |
| **API (ReDoc)** | http://localhost:8000/api/redoc | Documentacao alternativa |
| **API (Health)** | http://localhost:8000/api/v1/health | `{"status": "healthy"}` |
| **MinIO Console** | http://localhost:9001 | Console de object storage |

```bash
# Verificacao rapida via CLI
curl http://localhost:8000/api/v1/health
```

---

## Executando Testes

### Todos os testes

```bash
make test
```

`make test` roda `pytest -q --cov=src` no backend e `npx vitest run` no
frontend (modo nao interativo, sem watch).

### Testes por categoria

```bash
cd backend

pytest tests/unit -q          # rapidos, sem dependencias externas
pytest tests/integration -q   # integracao (testcontainers exige Docker)
pytest tests/e2e -q           # end-to-end
pytest tests/validation -q    # validacao numerica vs solucoes analiticas

pytest -q -m "not fenicsx"    # pula o que exige DOLFINx instalado
```

Sem Python local, rode a suite dentro do container:

```bash
make test-backend-docker
```

### Cobertura

```bash
cd backend && pytest -q --cov=src --cov-report=html
# Relatorio HTML gerado em backend/htmlcov/index.html
```

---

## Estrutura do Projeto

```
Poroelasticidade-3D/
|
|-- backend/
|   |-- src/
|   |   |-- simulation/          # Bounded Context: Simulacao
|   |   |   |-- domain/          # entities, value_objects, ports
|   |   |   |-- application/     # use cases + DTOs
|   |   |   |-- adapters/        # fenicsx, celery, postgres, minio
|   |   |-- visualization/       # Bounded Context: Visualizacao
|   |   |-- analytics/           # Bounded Context: Analytics (+ pipeline Dagster)
|   |   |-- user_management/     # Bounded Context: Gestao de Usuarios
|   |   |-- api/                 # FastAPI (routers, schemas, main)
|   |   |-- shared/              # Kernel compartilhado (config, pubsub, ...)
|   |-- solver/                  # Solvers FEniCSx / surrogates e benchmarks
|   |-- tests/                   # unit, integration, e2e, validation, property
|   |-- alembic/                 # Migracoes
|   |-- pyproject.toml           # Configuracao Python (ruff, mypy, pytest)
|   |-- Dockerfile               # stages: builder -> test -> runtime
|
|-- frontend/                    # Next.js 15 / React 19 / Three.js
|   |-- src/
|   |   |-- app/                 # App Router (paginas + rotas de API)
|   |   |-- components/          # Componentes React
|   |   |-- hooks/               # Custom hooks
|   |   |-- lib/                 # Solver analitico, grids, utilitarios
|   |-- tests/                   # Vitest
|
|-- docs/                        # Documentacao
|-- infra/                       # Docker configs, Terraform, Kubernetes
|-- scripts/                     # Scripts auxiliares
|-- docker-compose.yml           # Composicao de servicos (com profiles)
|-- Makefile                     # Comandos de desenvolvimento
```

---

## Proximos Passos

1. Leia os [Padroes de Codigo](coding-standards.md) antes de contribuir
2. Consulte a [Estrategia de Testes](testing-strategy.md) para entender a piramide de testes
3. Veja as [ADRs](../architecture/adr/) para entender as decisoes arquiteturais
4. Explore a [documentacao da API](../api/README.md) em http://localhost:8000/api/docs
5. Consulte o [fluxo de trabalho com Docker](docker-workflow.md) (rebuild apos
   `git pull`, profiles do Compose, distro WSL)
