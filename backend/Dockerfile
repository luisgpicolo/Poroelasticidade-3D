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

# -- Stage 2: runtime ---------------------------------------------------------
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
