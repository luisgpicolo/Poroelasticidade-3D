.PHONY: dev down test lint format migrate seed clean build frontend-dev backend-dev worker-dev

# ---------------------------------------------------------------------------
# Docker Compose
# ---------------------------------------------------------------------------

dev: ## Start all services in background
	docker compose up -d

down: ## Stop all services
	docker compose down

clean: ## Stop all services and remove volumes
	docker compose down -v

build: ## Build all Docker images
	docker compose build

# ---------------------------------------------------------------------------
# Individual dev servers
# ---------------------------------------------------------------------------

frontend-dev: ## Run Next.js dev server locally
	cd frontend && npm run dev

backend-dev: ## Run FastAPI dev server locally
	cd backend && uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

worker-dev: ## Run Celery worker locally
	cd backend && celery -A app.worker worker --loglevel=info

# ---------------------------------------------------------------------------
# Testing
# ---------------------------------------------------------------------------

test: ## Run backend and frontend tests
	cd backend && pytest -v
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
	cd backend && python -m app.seed
