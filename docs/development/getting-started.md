# Guia de Inicio Rapido

## Pre-requisitos

Antes de comecar, certifique-se de ter instalado:

| Ferramenta | Versao Minima | Verificacao |
|-----------|---------------|-------------|
| **Docker** | 24.0+ | `docker --version` |
| **Docker Compose** | 2.20+ | `docker compose version` |
| **Python** | 3.11+ | `python --version` |
| **Node.js** | 20 LTS+ | `node --version` |
| **pnpm** | 8+ | `pnpm --version` |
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
# Banco de dados
POSTGRES_USER=poro3d
POSTGRES_PASSWORD=<defina-uma-senha>
POSTGRES_DB=poroelasticidade

# Redis
REDIS_URL=redis://redis:6379/0

# RabbitMQ
RABBITMQ_DEFAULT_USER=poro3d
RABBITMQ_DEFAULT_PASS=<defina-uma-senha>

# MinIO
MINIO_ROOT_USER=minioadmin
MINIO_ROOT_PASSWORD=<defina-uma-senha>

# JWT
JWT_SECRET_KEY=<gere-uma-chave-segura>
```

### 2. Subir todos os servicos

```bash
make dev
```

Este comando executa:
- Build das imagens Docker
- Inicializacao do PostgreSQL, Redis, RabbitMQ e MinIO
- Migracoes do banco de dados (Alembic)
- Inicio do backend (FastAPI) em modo hot-reload
- Inicio do frontend (React) em modo desenvolvimento
- Inicio dos workers Celery

### 3. Configuracao alternativa (sem Make)

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

---

## Verificando os Servicos

Apos `make dev`, verifique se todos os servicos estao rodando:

| Servico | URL | Esperado |
|---------|-----|----------|
| **Frontend** | http://localhost:3000 | Pagina inicial da aplicacao |
| **API (Swagger)** | http://localhost:8000/docs | Documentacao interativa |
| **API (Health)** | http://localhost:8000/api/v1/health | `{"status": "healthy"}` |
| **RabbitMQ Management** | http://localhost:15672 | Painel de administracao |
| **MinIO Console** | http://localhost:9001 | Console de object storage |
| **Flower (Celery)** | http://localhost:5555 | Monitor de workers |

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

### Testes por categoria

```bash
# Testes unitarios (rapidos, sem dependencias externas)
make test-unit

# Testes de integracao (requerem Docker para testcontainers)
make test-integration

# Testes end-to-end
make test-e2e

# Testes de validacao numerica (comparacao com solucoes analiticas)
make test-validation
```

### Cobertura

```bash
make coverage
# Relatorio HTML gerado em htmlcov/index.html
```

---

## Estrutura do Projeto

```
Poroelasticidade-3D/
|
|-- src/
|   |-- simulation/              # Bounded Context: Simulacao
|   |   |-- domain/
|   |   |   |-- entities/        # Mesh, Simulation, Material
|   |   |   |-- value_objects/   # Pressure, Displacement, Permeability
|   |   |   |-- services/        # SolverService, ValidationService
|   |   |   |-- ports/
|   |   |       |-- inbound/     # Use cases (CreateSimulation, RunSolver)
|   |   |       |-- outbound/    # SolverPort, MeshRepository
|   |   |-- application/
|   |   |   |-- use_cases/       # Implementacao dos use cases
|   |   |   |-- dto/             # Data Transfer Objects
|   |   |-- adapters/
|   |       |-- inbound/
|   |       |   |-- rest/        # FastAPI routes
|   |       |-- outbound/
|   |           |-- fenicsx/     # Adapter FEniCSx
|   |           |-- deepxde/     # Adapter DeepXDE/PyTorch
|   |           |-- postgres/    # Adapter PostgreSQL
|   |           |-- minio/       # Adapter MinIO
|   |
|   |-- visualization/           # Bounded Context: Visualizacao
|   |-- analytics/               # Bounded Context: Analytics
|   |-- user_management/         # Bounded Context: Gestao de Usuarios
|   |-- shared/                  # Kernel compartilhado
|
|-- frontend/                    # React + TypeScript + Three.js
|   |-- src/
|   |   |-- components/          # Componentes React
|   |   |-- hooks/               # Custom hooks
|   |   |-- api/                 # Cliente API gerado
|   |   |-- three/               # Visualizacao 3D
|
|-- tests/
|   |-- unit/                    # Testes unitarios
|   |-- integration/             # Testes de integracao
|   |-- e2e/                     # Testes end-to-end
|   |-- validation/              # Validacao contra solucoes analiticas
|
|-- docs/                        # Documentacao
|-- infra/                       # Terraform, Kubernetes manifests
|-- scripts/                     # Scripts auxiliares
|-- docker-compose.yml           # Composicao de servicos
|-- Makefile                     # Comandos de desenvolvimento
|-- pyproject.toml               # Configuracao Python (ruff, mypy, pytest)
```

---

## Proximos Passos

1. Leia os [Padroes de Codigo](coding-standards.md) antes de contribuir
2. Consulte a [Estrategia de Testes](testing-strategy.md) para entender a piramide de testes
3. Veja as [ADRs](../architecture/adr/) para entender as decisoes arquiteturais
4. Explore a [documentacao da API](../api/README.md) em http://localhost:8000/docs
