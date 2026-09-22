# =============================================================================
# Backend API — multi-stage build
# =============================================================================

# -- Stage 1: build dependencies ---------------------------------------------
FROM python:3.11-slim AS builder

WORKDIR /build

RUN apt-get update && \
    apt-get install -y --no-install-recommends gcc libpq-dev && \
    rm -rf /var/lib/apt/lists/*

COPY pyproject.toml ./
# [explainability] extra: SHAP/LIME for the explainability endpoints
# (torch-free — the full [ml] extra lives in the worker/dagster images)
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --prefix=/install ".[explainability]"

# -- Stage 2: test ------------------------------------------------------------
# The shipped runtime image carries neither pytest nor tests/, so
# `docker compose exec backend pytest` fails with "executable file not found"
# and any CI step that tries it is decorative. This stage adds both on top of
# the very same dependency set:
#
#   docker build --target test -t backend-test ./backend
#   docker run --rm backend-test              # or: make test-backend-docker
#
# It sits BEFORE the runtime stage on purpose: the default target is the last
# stage, so `docker build ./backend` keeps producing the slim runtime image.
FROM python:3.11-slim AS test

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends libpq5 curl && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /install /usr/local

# Mirrors the [dev] extra of pyproject.toml. Listed explicitly instead of
# `pip install .[dev]` so the project itself is NOT installed into
# site-packages — tests must import the copied tree under /app, exactly like
# the runtime image does.
RUN pip install --no-cache-dir \
        "pytest>=8.3" \
        pytest-asyncio \
        pytest-cov \
        factory-boy \
        hypothesis \
        aiosqlite \
        "ruff>=0.8" \
        mypy

COPY pyproject.toml ./pyproject.toml
COPY src/ ./src/
COPY solver/ ./solver/
COPY alembic/ ./alembic/
COPY alembic.ini ./alembic.ini
COPY tests/ ./tests/

RUN ln -s /app /app/backend

# KEYCLOAK_ENABLED: KeycloakSettings.enabled defaults to True, and with it the
# router tests get 401 instead of the dev user (src/shared/rbac.py). The compose
# stack sets it to false as well; keep the suite deterministic here.
ENV PYTHONPATH=/app \
    TESTING=1 \
    KEYCLOAK_ENABLED=false \
    DATABASE_URL=sqlite+aiosqlite:///:memory:

CMD ["pytest", "-q", "--no-header", "-p", "no:cacheprovider"]

# -- Stage 3: runtime ---------------------------------------------------------
FROM python:3.11-slim AS runtime

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends libpq5 curl && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -r appuser && useradd -r -g appuser appuser

COPY --from=builder /install /usr/local
COPY src/ ./src/
COPY solver/ ./solver/
COPY alembic/ ./alembic/
COPY alembic.ini ./alembic.ini

# Create symlink so "backend.src" imports resolve (code uses both "src." and "backend.src.")
RUN ln -s /app /app/backend

ENV PYTHONPATH=/app

RUN chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -f http://localhost:8000/api/v1/health || exit 1

CMD ["uvicorn", "src.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
