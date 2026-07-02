# Poroelasticidade 3D

![Python](https://img.shields.io/badge/Python-3.12-blue?logo=python)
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
- **API:** http://localhost:8000/docs

## Modos de execucao

| Modo | Como rodar | O que oferece |
| ---- | ---------- | ------------- |
| **Demo online** | Frontend na Vercel, sem backend | Solucao analitica (consolidacao de Terzaghi/Biot 1-D) calculada no navegador quando a API FEM esta offline |
| **FEM completo** | `make dev-core` + tunel ngrok apontado pela Vercel (ou frontend local) | Solver FEniCSx real via Docker (postgres, redis, minio, backend, worker, frontend) |
| **Stack completa** | `make dev` (perfil full) | Tudo acima + Keycloak, observabilidade LGTM (Grafana/Loki/Tempo/Prometheus), MLflow e Dagster |

Para o modo com autenticacao Keycloak/RBAC ativa, use `make dev-auth`.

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
| `make dev`          | Sobe todos os servicos via Docker      |
| `make down`         | Para todos os servicos                 |
| `make test`         | Executa testes backend e frontend      |
| `make lint`         | Verifica qualidade do codigo           |
| `make format`       | Formata o codigo automaticamente       |
| `make migrate`      | Executa migracoes do banco de dados    |
| `make clean`        | Para servicos e remove volumes         |
| `make build`        | Reconstroi as imagens Docker           |

## Licenca

Este projeto esta licenciado sob a [MIT License](LICENSE).
