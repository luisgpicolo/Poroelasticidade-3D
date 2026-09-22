# Guia do Docker Compose

## Visao Geral

O Poroelasticidade-3D utiliza Docker Compose para orquestrar todos os servicos necessarios para desenvolvimento e deploy local. Este guia descreve cada servico, suas configuracoes e como utiliza-los.

---

## Inicio Rapido

```bash
# Subir todos os servicos em modo desenvolvimento
make dev

# Ou diretamente via Docker Compose (nucleo; --profile full sobe tudo)
docker compose up -d --build

# Subir apenas a infraestrutura (sem app)
docker compose up postgres redis minio

# Parar todos os servicos
docker compose down

# Parar e remover volumes (reset completo)
docker compose down -v
```

---

## Servicos

### Diagrama de Servicos

```
                    +-------------------+
                    |    frontend       |
                    |    :3000          |
                    +--------+----------+
                             |
                    +--------v----------+
                    |    api            |
                    |    :8000          |
                    +---+--------+------+
                        |        |
              +---------+        +----------+
              |                             |
     +--------v------+           +----------v----+
     | simulation-   |           | surrogate-    |
     | worker        |           | worker        |
     +---+------+----+           +------+--------+
         |      |                       |
         |      |    +----------+       |
         |      +--->| redis    |<------+
         |           | :6379    |
         |           | (broker) |
         |           +----------+
         |
    +----v------+  +----------+
    | postgres  |  | minio    |
    | :5432     |  | :9000    |
    +-----------+  | :9001    |
                   +----------+
```

---

### api

Servidor FastAPI principal que expoe a API REST.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | Build local (`./Dockerfile`) |
| **Porta** | `8000` |
| **Dependencias** | postgres, redis, minio |
| **Health check** | `GET /api/v1/health` |
| **Hot reload** | Sim (modo dev via `--reload`) |

```yaml
api:
  build:
    context: .
    target: development
  ports:
    - "8000:8000"
  environment:
    - DATABASE_URL=postgresql+asyncpg://poro3d:password@postgres:5432/poroelasticidade
    - REDIS_URL=redis://redis:6379/0
    - CELERY_BROKER_URL=redis://redis:6379/1
    - MINIO_ENDPOINT=minio:9000
  volumes:
    - ./src:/app/src  # hot reload
  depends_on:
    postgres:
      condition: service_healthy
    redis:
      condition: service_healthy
```

---

### simulation-worker

Worker Celery que executa simulacoes FEM via FEniCSx.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | Build local (FEniCSx base image) |
| **Porta** | Nenhuma (background worker) |
| **Fila** | `simulation.run`, `simulation.validate` |
| **Concorrencia** | 1 (uma simulacao por vez por worker) |
| **Recursos** | Alto consumo de CPU e memoria |

```yaml
simulation-worker:
  build:
    context: .
    dockerfile: Dockerfile.fenicsx
  command: celery -A src.simulation.worker worker -Q simulation -c 1 --loglevel=info
  environment:
    - CELERY_BROKER_URL=redis://redis:6379/1
    - MINIO_ENDPOINT=minio:9000
  deploy:
    resources:
      limits:
        cpus: "4"
        memory: 8G
```

---

### surrogate-worker

Worker que executa inferencia e treinamento de modelos ML substitutos.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | Build local (PyTorch + DeepXDE) |
| **Porta** | Nenhuma (background worker) |
| **Fila** | `surrogate.infer`, `surrogate.train` |
| **GPU** | Opcional (NVIDIA runtime se disponivel) |

```yaml
surrogate-worker:
  build:
    context: .
    dockerfile: Dockerfile.ml
  command: celery -A src.simulation.worker worker -Q surrogate -c 2 --loglevel=info
  environment:
    - CELERY_BROKER_URL=redis://redis:6379/1
    - MINIO_ENDPOINT=minio:9000
  deploy:
    resources:
      reservations:
        devices:
          - driver: nvidia
            count: 1
            capabilities: [gpu]
```

---

### frontend

Aplicacao React com TypeScript e Three.js para visualizacao 3D.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | Node 20 Alpine |
| **Porta** | `3000` |
| **Hot reload** | Sim (Vite HMR) |

```yaml
frontend:
  build:
    context: ./frontend
    target: development
  ports:
    - "3000:3000"
  environment:
    - VITE_API_URL=http://localhost:8000
  volumes:
    - ./frontend/src:/app/src  # hot reload
```

---

### postgres

Banco de dados relacional para metadados de simulacoes, usuarios e configuracoes.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | `postgres:16-alpine` |
| **Porta** | `5432` |
| **Volume** | `postgres_data` (persistente) |
| **Health check** | `pg_isready` |

```yaml
postgres:
  image: postgres:16-alpine
  ports:
    - "5432:5432"
  environment:
    - POSTGRES_USER=poro3d
    - POSTGRES_PASSWORD=password
    - POSTGRES_DB=poroelasticidade
  volumes:
    - postgres_data:/var/lib/postgresql/data
  healthcheck:
    test: ["CMD-SHELL", "pg_isready -U poro3d"]
    interval: 5s
    timeout: 5s
    retries: 5
```

---

### redis

Cache in-memory, broker Celery (filas de simulacao) e armazenamento de resultados e sessoes.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | `redis:7-alpine` |
| **Porta** | `6379` |
| **Volume** | `redis_data` (persistente) |
| **Health check** | `redis-cli ping` |

```yaml
redis:
  image: redis:7-alpine
  ports:
    - "6379:6379"
  volumes:
    - redis_data:/data
  healthcheck:
    test: ["CMD", "redis-cli", "ping"]
    interval: 5s
    timeout: 5s
    retries: 5
```

---

### minio

Object storage S3-compativel para malhas, resultados e checkpoints de modelos ML.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | `minio/minio:latest` |
| **Porta API** | `9000` |
| **Porta Console** | `9001` |
| **Volume** | `minio_data` (persistente) |

```yaml
minio:
  image: minio/minio:latest
  command: server /data --console-address ":9001"
  ports:
    - "9000:9000"
    - "9001:9001"
  environment:
    - MINIO_ROOT_USER=minioadmin
    - MINIO_ROOT_PASSWORD=minioadmin
  volumes:
    - minio_data:/data
```

---

### flower (opcional)

Monitor web para workers Celery.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | `mher/flower:2.0` |
| **Porta** | `5555` |

```yaml
flower:
  image: mher/flower:2.0
  ports:
    - "5555:5555"
  environment:
    - CELERY_BROKER_URL=redis://redis:6379/1
  depends_on:
    - redis
```

---

## Volumes Persistentes

```yaml
volumes:
  postgres_data:    # Dados do banco de dados
  redis_data:       # Cache, filas Celery e resultados persistentes
  minio_data:       # Malhas, resultados, modelos ML
```

---

## Comandos Uteis

```bash
# Ver logs de um servico especifico
docker compose logs -f api

# Escalar workers de simulacao
docker compose up -d --scale simulation-worker=3

# Executar migracoes do banco
docker compose exec api alembic upgrade head

# Acessar shell do container da API
docker compose exec api bash

# Acessar psql diretamente
docker compose exec postgres psql -U poro3d -d poroelasticidade

# Limpar tudo (volumes incluidos)
docker compose down -v --remove-orphans

# Rebuild forcado de um servico
docker compose build --no-cache api
```

---

## Profiles do Compose

Os servicos opcionais estao agrupados em profiles; sem `--profile` o Compose
sobe apenas `postgres`, `redis`, `minio`, `backend`, `worker` e `frontend`.

```bash
docker compose up -d --build                       # nucleo
docker compose --profile observability up -d       # + Prometheus/Grafana/Loki/Tempo/OTel
docker compose --profile pipeline up -d            # + Dagster (e MLflow)
docker compose --profile full up -d --build        # tudo (equivale a `make dev`)
docker compose --profile tunnel up -d              # + ngrok (exige NGROK_AUTHTOKEN)
```

Profiles disponiveis: `auth`, `observability`, `mlflow`, `pipeline`,
`dashboard`, `tunnel` e `full`. Nao existem `docker-compose.dev.yml` nem
`docker-compose.prod.yml` neste repositorio; os overrides reais sao
`docker-compose.core.yml` (compatibilidade com `make dev-core`) e
`docker-compose.auth.yml` (`make dev-auth`, exige `--profile auth`).

Detalhes operacionais (rebuild apos `git pull`, distro WSL) em
[../development/docker-workflow.md](../development/docker-workflow.md).
