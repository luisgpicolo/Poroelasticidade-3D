.PHONY: dev dev-core dev-auth down test lint format migrate seed clean build frontend-dev backend-dev worker-dev fem-dataset

# ---------------------------------------------------------------------------
# Docker Compose
# ---------------------------------------------------------------------------

dev: ## Start all services in background
	docker compose up -d

dev-core: ## Start core services only (postgres, redis, minio, backend, worker, frontend)
	./scripts/start-dev.sh

dev-auth: ## Start all services with Keycloak authentication enabled
	docker compose -f docker-compose.yml -f docker-compose.auth.yml up -d

down: ## Stop all services
	docker compose down

clean: ## Stop all services and remove volumes
	docker compose down -v

build: ## Build all Docker images
	docker compose build

build-core: ## Build only core service images
	docker compose build backend worker frontend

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
	docker compose run --rm --no-deps -v "$(CURDIR)/data:/app/data" worker \
		python solver/generate_fem_dataset.py --output-dir /app/data/training/fem

# ---------------------------------------------------------------------------
# Testing
# ---------------------------------------------------------------------------

test: ## Run backend (with coverage) and frontend tests
	cd backend && pytest -q --cov=src --cov-report=term
	cd frontend && npm test

# ---------------------------------------------------------------------------
# Linting & Formatting
# ---------------------------------------------------------------------------

lint: ## Lint backend and frontend
	cd backend && ruff check . && mypy .
	cd frontend && npx eslint .

format: ## Format backend and frontend code
	cd backend && ruff format .
	cd frontend && npx prettier --write .

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

migrate: ## Run database migrations
	cd backend && alembic upgrade head

seed: ## Seed the database with sample data
	cd backend && python -m src.seed
