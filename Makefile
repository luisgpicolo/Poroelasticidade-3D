.PHONY: dev dev-core dev-auth dev-tunnel down test test-backend-docker lint format \
        migrate seed clean build build-core rebuild frontend-dev backend-dev worker-dev \
        fem-dataset help

COMPOSE ?= docker compose

help: ## List the available targets
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

# ---------------------------------------------------------------------------
# Docker Compose
#
# docker-compose.yml groups the optional services under profiles, so a plain
# `up` starts only postgres, redis, minio, backend, worker and frontend.
# ---------------------------------------------------------------------------

dev: ## Start every service (profile "full") in background, rebuilding stale images
	$(COMPOSE) --profile full up -d --build

dev-core: ## Start core services only (postgres, redis, minio, backend, worker, frontend)
	./scripts/start-dev.sh

dev-auth: ## Start the stack with Keycloak authentication enabled
	$(COMPOSE) -f docker-compose.yml -f docker-compose.auth.yml --profile auth up -d --build

dev-tunnel: ## Start the core stack plus the ngrok tunnel (needs NGROK_AUTHTOKEN in .env)
	@grep -Eq '^[[:space:]]*NGROK_AUTHTOKEN=.+' .env || { \
		echo "NGROK_AUTHTOKEN is empty in .env — get a token at"; \
		echo "https://dashboard.ngrok.com/get-started/your-authtoken and set it,"; \
		echo "otherwise the ngrok container exits with ERR_NGROK_4018."; \
		exit 1; \
	}
	$(COMPOSE) --profile tunnel up -d --build

down: ## Stop all services
	$(COMPOSE) down

clean: ## Stop all services and remove volumes
	$(COMPOSE) down -v

build: ## Build all Docker images (every profile)
	$(COMPOSE) --profile full build

build-core: ## Build only core service images
	$(COMPOSE) build backend worker frontend

rebuild: ## Rebuild the app images from the working tree and restart them (run after `git pull`)
	$(COMPOSE) build backend worker frontend
	$(COMPOSE) up -d --force-recreate backend worker frontend

# ---------------------------------------------------------------------------
# Individual dev servers
# ---------------------------------------------------------------------------

frontend-dev: ## Run Next.js dev server locally
	cd frontend && npm run dev

backend-dev: ## Run FastAPI dev server locally
	cd backend && PYTHONPATH=. uvicorn src.api.main:app --reload --host 0.0.0.0 --port 8000

worker-dev: ## Run Celery worker locally
	cd backend && PYTHONPATH=. celery -A src.simulation.adapters.celery_tasks:celery_app worker --loglevel=info

# ---------------------------------------------------------------------------
# ML datasets
# ---------------------------------------------------------------------------

fem-dataset: ## Generate the FEniCSx FEM training dataset inside the worker image
	$(COMPOSE) run --rm --no-deps -v "$(CURDIR)/data:/app/data" worker \
		python solver/generate_fem_dataset.py --output-dir /app/data/training/fem

# ---------------------------------------------------------------------------
# Testing
# ---------------------------------------------------------------------------

test: ## Run backend (with coverage) and frontend tests, non-interactively
	cd backend && pytest -q --cov=src --cov-report=term
	cd frontend && npx vitest run

test-backend-docker: ## Run the backend suite inside the Dockerfile "test" stage (no local Python)
	docker build --target test -t poroelasticidade-3d-backend-test:local ./backend
	docker run --rm poroelasticidade-3d-backend-test:local

# ---------------------------------------------------------------------------
# Linting & Formatting
# ---------------------------------------------------------------------------

lint: ## Lint backend and frontend (same checks as CI)
	cd backend && ruff check . && mypy src
	cd frontend && npx eslint src --max-warnings=9999 && npx tsc --noEmit

format: ## Format the backend (ruff) and apply ESLint autofixes on the frontend
	cd backend && ruff format .
	cd frontend && npx eslint src --fix

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

migrate: ## Run database migrations
	cd backend && alembic upgrade head

seed: ## Print the sample simulation set (DB insert still a TODO in scripts/seed_db.py)
	cd backend && PYTHONPATH=. python scripts/seed_db.py
