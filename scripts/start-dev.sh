#!/usr/bin/env bash
# =============================================================================
# start-dev.sh — Start core services for local development
#
# Usage:
#   ./scripts/start-dev.sh          # Start core services
#   ./scripts/start-dev.sh --full   # Start ALL services (including keycloak, etc.)
# =============================================================================

set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_ROOT"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*"; }

# -------------------------------------------------------------------------
# 1. Create .env if it does not exist
# -------------------------------------------------------------------------
if [ ! -f .env ]; then
    if [ -f .env.example ]; then
        info "Creating .env from .env.example ..."
        cp .env.example .env
        warn "Review .env and update passwords before production use."
    else
        error ".env.example not found. Cannot create .env automatically."
        exit 1
    fi
fi

# -------------------------------------------------------------------------
# 2. Determine compose mode
# -------------------------------------------------------------------------
COMPOSE_CMD="docker compose"

# Optional services live behind compose profiles, so a plain `up` starts the
# core set only. `--full` enables every profile.
if [ "${1:-}" = "--full" ]; then
    info "Starting ALL services (profile 'full') ..."
    $COMPOSE_CMD --profile full up -d --build
else
    info "Starting CORE services only (postgres, redis, minio, backend, worker, frontend) ..."
    $COMPOSE_CMD -f docker-compose.yml -f docker-compose.core.yml up -d --build
fi

# -------------------------------------------------------------------------
# 3. Wait for health checks
# -------------------------------------------------------------------------
info "Waiting for services to become healthy ..."

wait_for_healthy() {
    local service="$1"
    local max_attempts="${2:-30}"
    local attempt=0

    while [ $attempt -lt $max_attempts ]; do
        status=$(docker compose ps --format json "$service" 2>/dev/null | python3 -c "
import sys, json
try:
    data = json.load(sys.stdin)
    if isinstance(data, list):
        data = data[0] if data else {}
    print(data.get('Health', data.get('health', 'unknown')))
except:
    print('unknown')
" 2>/dev/null || echo "unknown")

        if [ "$status" = "healthy" ]; then
            info "  $service is healthy"
            return 0
        fi

        attempt=$((attempt + 1))
        sleep 2
    done

    warn "  $service did not become healthy within $((max_attempts * 2))s (status: $status)"
    return 1
}

# Wait for infrastructure first, then app services
wait_for_healthy postgres 30
wait_for_healthy redis 15
wait_for_healthy minio 20
wait_for_healthy backend 40

# -------------------------------------------------------------------------
# 4. Run Alembic migrations
# -------------------------------------------------------------------------
info "Running database migrations (alembic upgrade head) ..."

BACKEND_CONTAINER=$($COMPOSE_CMD ps -q backend 2>/dev/null | head -1)

if [ -n "$BACKEND_CONTAINER" ]; then
    docker exec "$BACKEND_CONTAINER" alembic upgrade head 2>&1 && \
        info "Migrations completed successfully." || \
        warn "Migrations failed or no migrations to run. Check alembic configuration."
else
    warn "Backend container not found. Skipping migrations."
fi

# -------------------------------------------------------------------------
# 5. Summary
# -------------------------------------------------------------------------
echo ""
info "=========================================="
info "  Development environment is ready!"
info "=========================================="
echo ""
info "  Backend API:    http://localhost:8000"
info "  API Docs:       http://localhost:8000/api/docs"
info "  Frontend:       http://localhost:3000"
info "  MinIO Console:  http://localhost:9001"
info "  PostgreSQL:     localhost:5432"
info "  Redis:          localhost:6379"
echo ""
info "  Stop with:     docker compose down"
info "  Logs with:     docker compose logs -f backend worker"
info "  After a pull:  make rebuild   (images do not follow the working tree)"
echo ""
