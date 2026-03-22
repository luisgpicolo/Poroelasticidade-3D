"""Structured logging configuration using structlog with JSON output.

Enhanced with:
- OpenTelemetry trace_id / span_id injection into every log entry
- request_id propagation via context variables
- Log-level metrics (``log_messages_total`` counter)
- Loki-friendly label structure
"""

from __future__ import annotations

import logging
import sys
import uuid
from contextvars import ContextVar

import structlog

# ---------------------------------------------------------------------------
# Context variables for per-request tracing
# ---------------------------------------------------------------------------
correlation_id_ctx: ContextVar[str | None] = ContextVar(
    "correlation_id", default=None
)
trace_id_ctx: ContextVar[str | None] = ContextVar("trace_id", default=None)
span_id_ctx: ContextVar[str | None] = ContextVar("span_id", default=None)
request_id_ctx: ContextVar[str | None] = ContextVar("request_id", default=None)


# ---------------------------------------------------------------------------
# Structlog processors
# ---------------------------------------------------------------------------


def _inject_context_ids(
    logger: structlog.types.WrappedLogger,
    method_name: str,
    event_dict: structlog.types.EventDict,
) -> structlog.types.EventDict:
    """Inject correlation, trace, span, and request IDs into every log entry."""
    cid = correlation_id_ctx.get()
    if cid:
        event_dict["correlation_id"] = cid

    tid = trace_id_ctx.get()
    if tid:
        event_dict["trace_id"] = tid

    sid = span_id_ctx.get()
    if sid:
        event_dict["span_id"] = sid

    rid = request_id_ctx.get()
    if rid:
        event_dict["request_id"] = rid

    return event_dict


def _inject_otel_context(
    logger: structlog.types.WrappedLogger,
    method_name: str,
    event_dict: structlog.types.EventDict,
) -> structlog.types.EventDict:
    """Extract trace_id and span_id from the active OpenTelemetry span.

    This allows Loki to correlate logs with Tempo traces automatically when
    using the ``derived_fields`` configuration in the Grafana Loki datasource.
    """
    try:
        from opentelemetry import trace as otel_trace

        span = otel_trace.get_current_span()
        ctx = span.get_span_context()
        if ctx and ctx.trace_id:
            event_dict.setdefault(
                "trace_id", format(ctx.trace_id, "032x")
            )
            event_dict.setdefault(
                "span_id", format(ctx.span_id, "016x")
            )
    except ImportError:
        # opentelemetry SDK not installed -- skip silently.
        pass
    return event_dict


def _count_log_level(
    logger: structlog.types.WrappedLogger,
    method_name: str,
    event_dict: structlog.types.EventDict,
) -> structlog.types.EventDict:
    """Increment ``log_messages_total`` Prometheus counter by log level."""
    try:
        from shared.metrics import log_messages_total

        level = event_dict.get("level", method_name)
        log_messages_total.labels(level=level).inc()
    except ImportError:
        pass
    return event_dict


# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------


def setup_logging(*, json_output: bool = True, log_level: str = "INFO") -> None:
    """Configure structlog and stdlib logging for the application.

    Args:
        json_output: When True, emit newline-delimited JSON logs.
        log_level: Root log level (DEBUG, INFO, WARNING, ERROR, CRITICAL).
    """
    shared_processors: list[structlog.types.Processor] = [
        structlog.contextvars.merge_contextvars,
        _inject_context_ids,
        _inject_otel_context,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
        _count_log_level,
        structlog.processors.StackInfoRenderer(),
        structlog.processors.format_exc_info,
    ]

    if json_output:
        renderer: structlog.types.Processor = structlog.processors.JSONRenderer()
    else:
        renderer = structlog.dev.ConsoleRenderer()

    structlog.configure(
        processors=[
            *shared_processors,
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )

    formatter = structlog.stdlib.ProcessorFormatter(
        processors=[
            structlog.stdlib.ProcessorFormatter.remove_processors_meta,
            renderer,
        ],
    )

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)

    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.addHandler(handler)
    root_logger.setLevel(log_level.upper())


def generate_correlation_id() -> str:
    """Return a new UUID4-based correlation ID."""
    return uuid.uuid4().hex


def get_logger(name: str | None = None) -> structlog.stdlib.BoundLogger:
    """Return a bound structlog logger."""
    return structlog.get_logger(name)
