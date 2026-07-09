"""OpenTelemetry initialisation for the Poroelasticidade 3D backend.

Sets up:
- **TracerProvider** with OTLP gRPC exporter  -> Tempo (via OTel Collector)
- **MeterProvider** with OTLP gRPC exporter   -> Prometheus (via OTel Collector)
- **LoggerProvider** with OTLP gRPC exporter   -> Loki (via OTel Collector)
- FastAPI auto-instrumentation (when an app instance is provided)
- Celery auto-instrumentation (producer AND consumer side)

Call ``init_telemetry(app)`` from the FastAPI application lifespan, or
``init_telemetry()`` (no app) from a Celery ``worker_process_init`` signal
handler.

End-to-end trace propagation (API -> solver worker):
``CeleryInstrumentor`` is applied on both sides of the broker.  On the API
process it wraps ``send_task``/``apply_async`` so the current trace context
(``traceparent``) is injected into the task message headers; on the worker
process it extracts those headers and opens the task span as a child of the
API request span.  Both hooks are guarded by ``ImportError`` and by the
``OTEL_ENABLED`` setting, so environments without the OTel packages keep
working unchanged.
"""

from __future__ import annotations

import functools
import logging
from collections.abc import Callable
from typing import Any, TypeVar

from src.shared.config import get_settings

logger = logging.getLogger(__name__)

F = TypeVar("F", bound=Callable[..., Any])

_INITIALISED = False


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def init_telemetry(app: Any | None = None) -> None:
    """Bootstrap OpenTelemetry providers and instrument FastAPI/Celery.

    Reads ``OTelSettings`` from config (env prefix ``OTEL_``).
    When ``OTEL_ENABLED`` is false the function returns immediately.

    Args:
        app: Optional FastAPI application.  Pass ``None`` in non-HTTP
            processes (e.g. the Celery solver worker) to configure the
            providers and Celery instrumentation without FastAPI.
    """
    global _INITIALISED  # noqa: PLW0603
    if _INITIALISED:
        return

    settings = get_settings()
    if not settings.otel.enabled:
        logger.info("OpenTelemetry disabled (OTEL_ENABLED=false); skipping init")
        return

    try:
        _configure_providers(
            service_name=settings.otel.service_name,
            endpoint=settings.otel.exporter_endpoint,
        )
    except Exception:
        logger.warning("Failed to configure OTel providers", exc_info=True)
        return

    # Instrument FastAPI (API process only)
    if app is not None:
        try:
            from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

            FastAPIInstrumentor.instrument_app(app)
            logger.info("FastAPI OpenTelemetry instrumentation enabled")
        except ImportError:
            logger.debug("opentelemetry-instrumentation-fastapi not installed")

    # Instrument Celery (both producer and consumer side).  On the API this
    # wraps send_task/apply_async so the traceparent is injected into task
    # headers; on the worker it links task spans to the originating request.
    instrument_celery()

    _INITIALISED = True
    logger.info(
        "OpenTelemetry initialised (service=%s, endpoint=%s)",
        settings.otel.service_name,
        settings.otel.exporter_endpoint,
    )


def instrument_celery() -> bool:
    """Enable Celery trace instrumentation/propagation if possible.

    Preferred path: :class:`CeleryInstrumentor` (package
    ``opentelemetry-instrumentation-celery``), which creates producer/consumer
    spans and propagates ``traceparent`` through task message headers.

    Fallback path (producer only): when the instrumentation package is not
    installed — e.g. the API image, whose dependencies come from pyproject
    main deps + ``[explainability]`` and do not include it — a lightweight
    ``before_task_publish`` hook injects the current trace context into the
    task headers using ``opentelemetry.propagate.inject``.  The worker side
    (which ships ``CeleryInstrumentor`` in ``Dockerfile.worker``) extracts
    those headers, so API -> worker traces stay connected either way.

    Idempotent and safe in environments without any OTel packages
    (returns ``False`` instead of raising).

    Returns:
        True when some form of Celery trace propagation is active.
    """
    try:
        from opentelemetry.instrumentation.celery import CeleryInstrumentor
    except ImportError:
        logger.debug(
            "opentelemetry-instrumentation-celery not installed; "
            "falling back to manual traceparent header injection"
        )
        return _register_producer_propagation_fallback()

    try:
        instrumentor = CeleryInstrumentor()
        if not instrumentor.is_instrumented_by_opentelemetry:
            instrumentor.instrument()
            logger.info("Celery OpenTelemetry instrumentation enabled")
        return True
    except Exception:
        logger.warning("Failed to instrument Celery", exc_info=True)
        return False


_PRODUCER_FALLBACK_REGISTERED = False


def _register_producer_propagation_fallback() -> bool:
    """Inject ``traceparent`` into Celery task headers on ``send_task``.

    Requires only ``celery`` and ``opentelemetry-api`` (both part of the
    backend main dependencies).  Mirrors what ``CeleryInstrumentor`` does on
    the producer side, minus the PUBLISH span: the active span context (the
    FastAPI request span) is injected, so the worker task span becomes its
    direct child.
    """
    global _PRODUCER_FALLBACK_REGISTERED  # noqa: PLW0603
    if _PRODUCER_FALLBACK_REGISTERED:
        return True

    try:
        from celery.signals import before_task_publish
        from opentelemetry.propagate import inject
    except ImportError:
        logger.debug("celery/opentelemetry-api not installed; no propagation")
        return False

    def _inject_traceparent(headers: dict | None = None, **_kwargs: Any) -> None:
        if headers is not None:
            try:
                inject(headers)
            except Exception:
                logger.debug("traceparent injection failed", exc_info=True)

    before_task_publish.connect(_inject_traceparent, weak=False)
    _PRODUCER_FALLBACK_REGISTERED = True
    logger.info("Celery producer traceparent propagation enabled (fallback)")
    return True


def shutdown_telemetry() -> None:
    """Flush and shut down all OTel providers gracefully."""
    global _INITIALISED  # noqa: PLW0603
    if not _INITIALISED:
        return

    try:
        from opentelemetry import metrics as otel_metrics
        from opentelemetry import trace as otel_trace

        tp = otel_trace.get_tracer_provider()
        if hasattr(tp, "shutdown"):
            tp.shutdown()

        mp = otel_metrics.get_meter_provider()
        if hasattr(mp, "shutdown"):
            mp.shutdown()
    except Exception:
        logger.warning("Error shutting down OTel providers", exc_info=True)

    _INITIALISED = False
    logger.info("OpenTelemetry shut down")


# ---------------------------------------------------------------------------
# Tracing decorator for simulation operations
# ---------------------------------------------------------------------------


def trace_operation(
    name: str | None = None,
    attributes: dict[str, Any] | None = None,
) -> Callable[[F], F]:
    """Decorator that wraps a function in an OpenTelemetry span.

    Usage::

        @trace_operation("simulation.solve")
        def solve(mesh, params):
            ...

        @trace_operation(attributes={"component": "solver"})
        async def async_solve(mesh, params):
            ...
    """

    def decorator(func: F) -> F:
        span_name = name or f"{func.__module__}.{func.__qualname__}"

        @functools.wraps(func)
        def sync_wrapper(*args: Any, **kwargs: Any) -> Any:
            try:
                from opentelemetry import trace as otel_trace

                tracer = otel_trace.get_tracer(__name__)
                with tracer.start_as_current_span(
                    span_name, attributes=attributes
                ):
                    return func(*args, **kwargs)
            except ImportError:
                return func(*args, **kwargs)

        @functools.wraps(func)
        async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
            try:
                from opentelemetry import trace as otel_trace

                tracer = otel_trace.get_tracer(__name__)
                with tracer.start_as_current_span(
                    span_name, attributes=attributes
                ):
                    return await func(*args, **kwargs)
            except ImportError:
                return await func(*args, **kwargs)

        import asyncio

        if asyncio.iscoroutinefunction(func):
            return async_wrapper  # type: ignore[return-value]
        return sync_wrapper  # type: ignore[return-value]

    return decorator


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _configure_providers(service_name: str, endpoint: str) -> None:
    """Create and register Tracer, Meter, and Logger providers."""
    from opentelemetry import metrics as otel_metrics
    from opentelemetry import trace as otel_trace
    from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import (
        OTLPMetricExporter,
    )
    from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import (
        OTLPSpanExporter,
    )
    from opentelemetry.sdk.metrics import MeterProvider
    from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
    from opentelemetry.sdk.resources import SERVICE_NAME, Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    resource = Resource.create({SERVICE_NAME: service_name})

    # --- Traces ---
    trace_exporter = OTLPSpanExporter(endpoint=endpoint, insecure=True)
    tracer_provider = TracerProvider(resource=resource)
    tracer_provider.add_span_processor(BatchSpanProcessor(trace_exporter))
    otel_trace.set_tracer_provider(tracer_provider)

    # --- Metrics ---
    metric_exporter = OTLPMetricExporter(endpoint=endpoint, insecure=True)
    metric_reader = PeriodicExportingMetricReader(
        metric_exporter, export_interval_millis=15_000
    )
    meter_provider = MeterProvider(resource=resource, metric_readers=[metric_reader])
    otel_metrics.set_meter_provider(meter_provider)

    # --- Logs (optional -- requires opentelemetry-exporter-otlp-proto-grpc) ---
    try:
        from opentelemetry.exporter.otlp.proto.grpc._log_exporter import (
            OTLPLogExporter,
        )
        from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
        from opentelemetry.sdk._logs.export import BatchLogRecordProcessor

        log_exporter = OTLPLogExporter(endpoint=endpoint, insecure=True)
        logger_provider = LoggerProvider(resource=resource)
        logger_provider.add_log_record_processor(
            BatchLogRecordProcessor(log_exporter)
        )

        # Attach an OTel logging handler to the root logger so that stdlib
        # log records are forwarded to Loki via the Collector.
        otel_handler = LoggingHandler(
            level=logging.INFO, logger_provider=logger_provider
        )
        logging.getLogger().addHandler(otel_handler)
    except ImportError:
        logger.debug(
            "OTel log exporter not available; logs will not be sent via OTLP"
        )
