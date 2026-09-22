# Poroelasticidade 3D

![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12-blue?logo=python)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi)
![FEniCSx](https://img.shields.io/badge/FEniCSx-0.9-orange)
![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker)
![License](https://img.shields.io/badge/License-MIT-green)

Simulador poroelastico 3D para reservatorios de petroleo e gas. O sistema resolve as equacoes acopladas de Biot para fluxo em meios porosos deformaveis utilizando o metodo dos elementos finitos (FEniCSx), com uma interface web moderna para configuracao, execucao e visualizacao de simulacoes.

## Inicio Rapido

```bash
# Clone o repositorio
git clone https://github.com/luisgpicolo/Poroelasticidade-3D.git
cd Poroelasticidade-3D

# Copie e configure as variaveis de ambiente
cp .env.example .env

# Suba todos os servicos
make dev
```

A aplicacao estara disponivel em:

- **Frontend:** http://localhost:3000
- **API (Swagger):** http://localhost:8000/api/docs
- **API (health):** http://localhost:8000/api/v1/health

## Modos de execucao

| Modo | Como rodar | O que oferece |
| ---- | ---------- | ------------- |
| **Demo online** | Frontend na Vercel, sem backend | Solucao analitica (consolidacao de Terzaghi/Biot 1-D) calculada no navegador quando a API FEM esta offline |
| **FEM completo** | `make dev-core` (ou `make dev-tunnel` para expor via ngrok a Vercel) | Solver FEniCSx real via Docker (postgres, redis, minio, backend, worker, frontend) |
| **Stack completa** | `make dev` (perfil `full`) | Tudo acima + Keycloak, observabilidade LGTM (Grafana/Loki/Tempo/Prometheus), MLflow e Dagster |

Para o modo com autenticacao Keycloak/RBAC ativa, use `make dev-auth`.

### Perfis do Docker Compose

Os servicos opcionais ficam atras de *profiles*, entao `docker compose up -d`
sobe apenas o nucleo (postgres, redis, minio, backend, worker, frontend). Antes
disso, `make dev` subia 20 containers e deixava `ngrok` e `dagster-daemon` em
`Exited`.

| Profile | Servicos | Atalho |
| ------- | -------- | ------ |
| (nenhum) | postgres, redis, minio, backend, worker, frontend | `make dev-core` |
| `auth` | keycloak-db, keycloak | `make dev-auth` |
| `observability` | prometheus, grafana, loki, tempo, otel-collector, node-exporter, cadvisor | `docker compose --profile observability up -d` |
| `mlflow` | mlflow | `docker compose --profile mlflow up -d` |
| `pipeline` | dagster-postgres, dagster-webserver, dagster-daemon (+ mlflow) | `docker compose --profile pipeline up -d` |
| `dashboard` | streamlit | `docker compose --profile dashboard up -d` |
| `full` | todos os anteriores | `make dev` |
| `tunnel` | ngrok (exige `NGROK_AUTHTOKEN` no `.env`) | `make dev-tunnel` |

### Imagens Docker e `git pull`

As imagens nao se reconstroem sozinhas: uma stack local chegou a rodar codigo
dois meses atrasado em relacao ao working tree. Depois de qualquer `git pull`
ou troca de branch, rode `make rebuild` (ou `make dev`, que ja usa `--build`).
Detalhes e diagnostico em
[docs/development/docker-workflow.md](docs/development/docker-workflow.md).

### Docker nesta maquina (WSL)

O Docker Desktop do Windows esta quebrado neste ambiente; o daemon roda na
distro WSL `poro3d`:

```bash
wsl -d poro3d -u root bash -c 'cd /mnt/d/Desktop/Poro3D && docker compose ps'
```

A distro precisa de um processo ancora, senao o WSL a encerra por inatividade e
derruba o `dockerd` junto:

```bash
wsl -d poro3d -- sleep infinity   # deixe rodando em um terminal separado
```

## Arquitetura

```
Poroelasticidade-3D/
├── backend/          # FastAPI + FEniCSx + Celery
├── frontend/         # Next.js / React
├── infra/            # Docker, Terraform, CI/CD
└── docs/             # Documentacao do projeto
```

| Componente       | Tecnologia                     |
| ---------------- | ------------------------------ |
| Backend API      | FastAPI                        |
| Solver FEM       | FEniCSx (DOLFINx)             |
| Fila de tarefas  | Celery + Redis                 |
| Banco de dados   | PostgreSQL                     |
| Armazenamento    | MinIO (S3-compativel)          |
| Frontend         | Next.js 15 / React 19         |
| Observabilidade  | OpenTelemetry + Grafana        |
| Infraestrutura   | Docker Compose / Terraform     |

## Comandos Uteis

| Comando             | Descricao                              |
| ------------------- | -------------------------------------- |
| `make dev`          | Sobe todos os servicos (profile `full`), reconstruindo imagens |
| `make dev-core`     | Sobe apenas o nucleo (postgres, redis, minio, backend, worker, frontend) |
| `make dev-auth`     | Sobe a stack com Keycloak ativo        |
| `make dev-tunnel`   | Sobe o nucleo + tunel ngrok (exige `NGROK_AUTHTOKEN`) |
| `make rebuild`      | Reconstroi e recria backend/worker/frontend (use apos `git pull`) |
| `make down`         | Para todos os servicos                 |
| `make test`         | Executa testes backend e frontend (nao interativo) |
| `make test-backend-docker` | Roda a suite do backend dentro do stage `test` da imagem |
| `make lint`         | Verifica qualidade do codigo (mesmas checagens do CI) |
| `make format`       | Formata o backend (ruff) e aplica autofix do ESLint |
| `make migrate`      | Executa migracoes do banco de dados    |
| `make clean`        | Para servicos e remove volumes         |
| `make build`        | Reconstroi as imagens Docker           |
| `make help`         | Lista todos os alvos disponiveis       |

## Licenca

Este projeto esta licenciado sob a [MIT License](LICENSE).
