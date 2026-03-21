"""Structured logging configuration using structlog with JSON output."""

from __future__ import annotations

import logging
import sys
import uuid
from contextvars import ContextVar

import structlog

# Context variables for per-request tracing.
correlation_id_ctx: ContextVar[str | None] = ContextVar(
    "correlation_id", default=None
)
trace_id_ctx: ContextVar[str | None] = ContextVar("trace_id", default=None)


def _inject_context_ids(
    logger: structlog.types.WrappedLogger,
    method_name: str,
    event_dict: structlog.types.EventDict,
) -> structlog.types.EventDict:
    """Structlog processor that injects correlation and trace IDs."""
    cid = correlation_id_ctx.get()
    if cid:
        event_dict["correlation_id"] = cid
    tid = trace_id_ctx.get()
    if tid:
        event_dict["trace_id"] = tid
    return event_dict


def setup_logging(*, json_output: bool = True, log_level: str = "INFO") -> None:
    """Configure structlog and stdlib logging for the application.

    Args:
        json_output: When True, emit newline-delimited JSON logs.
        log_level: Root log level (DEBUG, INFO, WARNING, ERROR, CRITICAL).
    """
    shared_processors: list[structlog.types.Processor] = [
        structlog.contextvars.merge_contextvars,
        _inject_context_ids,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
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
