"""FastAPI application factory for Poroelasticidade 3D."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from backend.src.api.routers import analytics, health, simulations, users, visualizations, websocket

logger = logging.getLogger(__name__)

API_V1_PREFIX = "/api/v1"


# ---------------------------------------------------------------------------
# Lifespan
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Manage application startup and shutdown resources.

    On startup:
        - Initialise the PostgreSQL connection pool.
        - Connect to Redis (cache + pub/sub).
        - Set up OpenTelemetry instrumentation.

    On shutdown:
        - Close the database pool.
        - Disconnect from Redis.
    """
    logger.info("Starting Poroelasticidade 3D API...")

    # --- Database pool ------------------------------------------------------
    try:
        from backend.src.shared.database import init_pool, close_pool  # type: ignore[import-untyped]

        await init_pool()
        logger.info("Database pool initialised")
    except Exception:
        logger.warning("Database pool initialisation skipped (module not available)", exc_info=True)

    # --- Redis connection ---------------------------------------------------
    try:
        from backend.src.shared.cache import init_redis, close_redis  # type: ignore[import-untyped]

        await init_redis()
        logger.info("Redis connection established")
    except Exception:
        logger.warning("Redis connection skipped (module not available)", exc_info=True)

    # --- Redis Pub/Sub connection -------------------------------------------
    try:
        from backend.src.shared.pubsub import get_pubsub_redis

        await get_pubsub_redis()
        logger.info("Redis Pub/Sub connection established")
    except Exception:
        logger.warning("Redis Pub/Sub connection skipped", exc_info=True)

    # --- OpenTelemetry ------------------------------------------------------
    _setup_telemetry(app)

    yield

    # --- Shutdown -----------------------------------------------------------
    logger.info("Shutting down Poroelasticidade 3D API...")

    try:
        from backend.src.shared.pubsub import close_pubsub_redis

        await close_pubsub_redis()
        logger.info("Redis Pub/Sub connection closed")
    except Exception:
        pass

    try:
        from backend.src.shared.cache import close_redis  # type: ignore[import-untyped]

        await close_redis()
        logger.info("Redis connection closed")
    except Exception:
        pass

    try:
        from backend.src.shared.database import close_pool  # type: ignore[import-untyped]

        await close_pool()
        logger.info("Database pool closed")
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Telemetry
# ---------------------------------------------------------------------------

def _setup_telemetry(app: FastAPI) -> None:
    """Instrument the FastAPI app with OpenTelemetry if the SDK is installed."""
    try:
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor  # type: ignore[import-untyped]

        FastAPIInstrumentor.instrument_app(app)
        logger.info("OpenTelemetry instrumentation enabled")
    except ImportError:
        logger.debug("OpenTelemetry SDK not installed; skipping instrumentation")


# ---------------------------------------------------------------------------
# App factory
# ---------------------------------------------------------------------------

def create_app() -> FastAPI:
    """Build and configure the FastAPI application instance.

    Returns:
        A fully configured ``FastAPI`` application ready to be served by
        Uvicorn or another ASGI server.
    """
    app = FastAPI(
        title="Poroelasticidade 3D API",
        description=(
            "REST & WebSocket API for 3D poroelastic simulation, "
            "surrogate modelling, sensitivity analysis, and multi-objective optimisation."
        ),
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/api/docs",
        redoc_url="/api/redoc",
        openapi_url="/api/openapi.json",
    )

    # --- Middleware (CORS, security headers, rate limiting, validation) ------
    try:
        from shared.middleware import register_middleware

        register_middleware(app)
        logger.info("All middleware registered (CORS, security, rate limiting, validation)")
    except Exception:
        logger.warning("Middleware registration failed; falling back to basic CORS", exc_info=True)
        from fastapi.middleware.cors import CORSMiddleware

        app.add_middleware(
            CORSMiddleware,
            allow_origins=["http://localhost:3000"],
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    # --- Routers ------------------------------------------------------------
    app.include_router(health.router, prefix=API_V1_PREFIX)
    app.include_router(simulations.router, prefix=API_V1_PREFIX)
    app.include_router(visualizations.router, prefix=API_V1_PREFIX)
    app.include_router(analytics.router, prefix=API_V1_PREFIX)
    app.include_router(users.router, prefix=API_V1_PREFIX)

    # WebSocket routes are mounted at root level (no API version prefix)
    app.include_router(websocket.router)

    return app


# Convenience: allow ``uvicorn backend.src.api.main:app``
app = create_app()
