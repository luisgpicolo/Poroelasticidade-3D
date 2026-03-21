# Guia do Docker Compose

## Visao Geral

O Poroelasticidade-3D utiliza Docker Compose para orquestrar todos os servicos necessarios para desenvolvimento e deploy local. Este guia descreve cada servico, suas configuracoes e como utiliza-los.

---

## Inicio Rapido

```bash
# Subir todos os servicos em modo desenvolvimento
make dev

# Ou diretamente via Docker Compose
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build

# Subir apenas a infraestrutura (sem app)
docker compose up postgres redis rabbitmq minio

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
         |      +--->| rabbitmq |<------+
         |           | :5672    |
         |           | :15672   |
         |           +----------+
         |
    +----v------+  +----------+  +----------+
    | postgres  |  | redis    |  | minio    |
    | :5432     |  | :6379    |  | :9000    |
    +-----------+  +----------+  | :9001    |
                                 +----------+
```

---

### api

Servidor FastAPI principal que expoe a API REST.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | Build local (`./Dockerfile`) |
| **Porta** | `8000` |
| **Dependencias** | postgres, redis, rabbitmq, minio |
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
    - RABBITMQ_URL=amqp://poro3d:password@rabbitmq:5672/
    - MINIO_ENDPOINT=minio:9000
  volumes:
    - ./src:/app/src  # hot reload
  depends_on:
    postgres:
      condition: service_healthy
    redis:
      condition: service_healthy
    rabbitmq:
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
    - RABBITMQ_URL=amqp://poro3d:password@rabbitmq:5672/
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
    - RABBITMQ_URL=amqp://poro3d:password@rabbitmq:5672/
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

Cache in-memory para resultados de simulacao e sessoes.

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

### rabbitmq

Message broker para filas de simulacao e comunicacao assincrona entre servicos.

| Propriedade | Valor |
|------------|-------|
| **Imagem** | `rabbitmq:3.13-management-alpine` |
| **Porta AMQP** | `5672` |
| **Porta Management** | `15672` |
| **Volume** | `rabbitmq_data` (persistente) |

```yaml
rabbitmq:
  image: rabbitmq:3.13-management-alpine
  ports:
    - "5672:5672"
    - "15672:15672"
  environment:
    - RABBITMQ_DEFAULT_USER=poro3d
    - RABBITMQ_DEFAULT_PASS=password
  volumes:
    - rabbitmq_data:/var/lib/rabbitmq
  healthcheck:
    test: ["CMD", "rabbitmq-diagnostics", "check_running"]
    interval: 10s
    timeout: 10s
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
    - CELERY_BROKER_URL=amqp://poro3d:password@rabbitmq:5672/
  depends_on:
    - rabbitmq
```

---

## Volumes Persistentes

```yaml
volumes:
  postgres_data:    # Dados do banco de dados
  redis_data:       # Cache persistente
  rabbitmq_data:    # Filas e configuracoes do broker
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

## Profiles (Modo Producao vs Desenvolvimento)

### Desenvolvimento

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

Inclui:
- Hot reload para API e frontend
- Volumes montados do codigo fonte
- Flower para monitoramento de workers
- Portas de debug expostas

### Producao (local)

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Inclui:
- Imagens otimizadas (multi-stage build)
- Nginx como reverse proxy
- Sem volumes de codigo fonte
- Health checks rigorosos
- Limites de recursos definidos
