"""FastAPI application factory for Poroelasticidade 3D."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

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
        from src.shared.database import init_pool  # type: ignore[import-untyped]

        await init_pool()
        logger.info("Database pool initialised")
    except Exception:
        logger.warning("Database pool initialisation skipped (module not available)", exc_info=True)

    # --- Redis connection ---------------------------------------------------
    try:
        from src.shared.cache import init_redis  # type: ignore[import-untyped]

        await init_redis()
        logger.info("Redis connection established")
    except Exception:
        logger.warning("Redis connection skipped (module not available)", exc_info=True)

    # --- Redis Pub/Sub connection -------------------------------------------
    try:
        from src.shared.pubsub import get_pubsub_redis

        await get_pubsub_redis()
        logger.info("Redis Pub/Sub connection established")
    except Exception:
        logger.warning("Redis Pub/Sub connection skipped", exc_info=True)

    # --- OpenTelemetry ------------------------------------------------------
    try:
        _setup_telemetry(app)
    except Exception:
        logger.warning("OpenTelemetry setup failed", exc_info=True)

    yield

    # --- Shutdown -----------------------------------------------------------
    logger.info("Shutting down Poroelasticidade 3D API...")

    try:
        from src.shared.pubsub import close_pubsub_redis

        await close_pubsub_redis()
        logger.info("Redis Pub/Sub connection closed")
    except Exception:
        pass

    try:
        from src.shared.cache import close_redis  # type: ignore[import-untyped]

        await close_redis()
        logger.info("Redis connection closed")
    except Exception:
        pass

    try:
        from src.shared.database import close_pool  # type: ignore[import-untyped]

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
        from src.shared.middleware import register_middleware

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

    # --- Routers (each import is wrapped so a broken router won't kill the app)
    _register_routers(app)

    return app


def _register_routers(app: FastAPI) -> None:
    """Import and register each router inside a try/except so that a single
    broken router does not prevent the entire application from starting."""

    try:
        from src.api.routers import health
        app.include_router(health.router, prefix=API_V1_PREFIX)
    except Exception:
        logger.warning("Failed to register health router", exc_info=True)

    try:
        from src.api.routers import simulations
        app.include_router(simulations.router, prefix=API_V1_PREFIX)
    except Exception:
        logger.warning("Failed to register simulations router", exc_info=True)

    try:
        from src.api.routers import visualizations
        app.include_router(visualizations.router, prefix=API_V1_PREFIX)
    except Exception:
        logger.warning("Failed to register visualizations router", exc_info=True)

    try:
        from src.api.routers import analytics
        app.include_router(analytics.router, prefix=API_V1_PREFIX)
    except Exception:
        logger.warning("Failed to register analytics router", exc_info=True)

    try:
        from src.api.routers import users
        app.include_router(users.router, prefix=API_V1_PREFIX)
    except Exception:
        logger.warning("Failed to register users router", exc_info=True)

    try:
        from src.api.routers import solver
        app.include_router(solver.router, prefix=API_V1_PREFIX)
    except Exception:
        logger.warning("Failed to register solver router", exc_info=True)

    try:
        from src.api.routers import websocket
        # WebSocket routes are mounted at root level (no API version prefix)
        app.include_router(websocket.router)
    except Exception:
        logger.warning("Failed to register websocket router", exc_info=True)


# Convenience: allow ``uvicorn src.api.main:app``
app = create_app()
