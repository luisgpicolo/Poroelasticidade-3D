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

    # --- Event Bus + CQRS Projections ----------------------------------------
    try:
        from src.shared.cache import get_redis
        from src.shared.cqrs import SimulationReadModel
        from src.shared.database import create_session_factory
        from src.shared.event_bus import EventBus

        session_factory = create_session_factory()
        redis_client = get_redis()

        event_bus = EventBus(redis_client=redis_client)

        # Register CQRS read model projections
        read_model = SimulationReadModel(session_factory)
        read_model.register(event_bus)

        # Store on app state so routers/services can access if needed
        app.state.event_bus = event_bus
        app.state.read_model = read_model

        logger.info("EventBus initialised with CQRS projections")
    except Exception:
        logger.warning("EventBus / CQRS setup skipped", exc_info=True)

    # --- Cross-context event handler wiring ---------------------------------
    try:
        from src.shared.bootstrap import register_cross_context_handlers, set_event_bus

        bus = getattr(app.state, "event_bus", None)
        if bus is not None:
            # Simulation -> Analytics: persist completed simulations as
            # surrogate-training candidates (SQL-backed when the database
            # session factory is available; falls back to in-memory).
            training_collection_service = None
            try:
                from src.analytics.adapters.training_candidates import (
                    SqlTrainingCandidateRepository,
                )
                from src.analytics.application.services import (
                    TrainingDataCollectionService,
                )
                from src.shared.database import create_session_factory

                training_collection_service = TrainingDataCollectionService(
                    SqlTrainingCandidateRepository(create_session_factory())
                )
            except Exception:
                logger.warning(
                    "SQL training-candidate repository unavailable; "
                    "using in-memory default",
                    exc_info=True,
                )

            app.state.training_collection_service = register_cross_context_handlers(
                bus, training_collection_service=training_collection_service
            )
            # Expose the bus application-wide so dependency providers
            # (src.shared.dependencies) can publish domain events.
            set_event_bus(bus)
            logger.info("Cross-context event handlers registered on EventBus")
        else:
            logger.warning(
                "Cross-context handler registration skipped: no EventBus on app.state"
            )
    except Exception:
        logger.warning("Cross-context event handler wiring failed", exc_info=True)

    # --- OpenTelemetry ------------------------------------------------------
    try:
        _setup_telemetry(app)
    except Exception:
        logger.warning("OpenTelemetry setup failed", exc_info=True)

    yield

    # --- Shutdown -----------------------------------------------------------
    logger.info("Shutting down Poroelasticidade 3D API...")

    try:
        from src.shared.bootstrap import set_event_bus

        set_event_bus(None)
    except Exception:
        pass

    try:
        from src.shared.telemetry import shutdown_telemetry

        shutdown_telemetry()
        logger.info("OpenTelemetry shut down")
    except Exception:
        pass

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
    """Initialise OpenTelemetry providers and instrument the FastAPI app.

    Delegates to ``src.shared.telemetry.init_telemetry`` which configures
    TracerProvider, MeterProvider, and LoggerProvider with OTLP exporters
    pointed at the OpenTelemetry Collector.
    """
    try:
        from src.shared.telemetry import init_telemetry

        init_telemetry(app)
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
        swagger_ui_parameters={"tryItOutEnabled": True},
    )

    # Serve Swagger UI assets locally (avoids CDN blocks from Brave/ad-blockers)
    from fastapi.openapi.docs import get_redoc_html, get_swagger_ui_html
    from fastapi.responses import HTMLResponse

    @app.get("/api/docs", include_in_schema=False)
    async def custom_swagger_ui() -> HTMLResponse:
        return get_swagger_ui_html(
            openapi_url="/api/openapi.json",
            title="Poroelasticidade 3D API",
            swagger_js_url="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js",
            swagger_css_url="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css",
        )

    @app.get("/api/redoc", include_in_schema=False)
    async def custom_redoc() -> HTMLResponse:
        return get_redoc_html(
            openapi_url="/api/openapi.json",
            title="Poroelasticidade 3D API",
            redoc_js_url="https://unpkg.com/redoc@2/bundles/redoc.standalone.js",
        )

    # --- GZip compression for large responses (solver results can be 10+ MB) ---
    from starlette.middleware.gzip import GZipMiddleware
    app.add_middleware(GZipMiddleware, minimum_size=1000)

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
            allow_origins=["http://localhost:3000", "https://poroelasticidade-3d.vercel.app"],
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
