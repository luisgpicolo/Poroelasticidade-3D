"""Custom Prometheus metrics for Poroelasticidade-3D.

Defines domain-specific metrics for simulations, solvers, ML surrogates,
infrastructure, and API performance.  Exposes a ``/metrics`` endpoint via
``prometheus_client``.
"""

from __future__ import annotations

from prometheus_client import (
    REGISTRY,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
)
from starlette.requests import Request
from starlette.responses import Response

# ---------------------------------------------------------------------------
# Simulation metrics
# ---------------------------------------------------------------------------

simulation_duration_seconds = Histogram(
    "simulation_duration_seconds",
    "Time to complete a simulation end-to-end",
    labelnames=["element_type", "mesh_size"],
    buckets=(1, 5, 10, 30, 60, 120, 300, 600, 1800, 3600),
)

simulation_status_total = Counter(
    "simulation_status_total",
    "Total simulations by final status",
    labelnames=["status"],  # completed | failed | cancelled
)

simulation_active_count = Gauge(
    "simulation_active_count",
    "Number of currently running simulations",
)

# ---------------------------------------------------------------------------
# Solver / convergence metrics
# ---------------------------------------------------------------------------

solver_convergence_iterations = Histogram(
    "solver_convergence_iterations",
    "Newton-Raphson iterations required per timestep",
    labelnames=["element_type", "simulation_id"],
    buckets=(1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 100),
)

solver_residual_norm = Gauge(
    "solver_residual_norm",
    "Current solver residual norm",
    labelnames=["simulation_id"],
)

# ---------------------------------------------------------------------------
# API metrics
# ---------------------------------------------------------------------------

api_request_duration_seconds = Histogram(
    "api_request_duration_seconds",
    "HTTP request latency per endpoint",
    labelnames=["method", "path", "status_code"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10),
)

api_request_total = Counter(
    "api_request_total",
    "Total HTTP requests by method, path, and status code",
    labelnames=["method", "path", "status_code"],
)

api_request_payload_bytes = Histogram(
    "api_request_payload_bytes",
    "Request payload size in bytes",
    labelnames=["method", "path"],
    buckets=(100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000),
)

api_response_payload_bytes = Histogram(
    "api_response_payload_bytes",
    "Response payload size in bytes",
    labelnames=["method", "path"],
    buckets=(100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000),
)

websocket_connections_active = Gauge(
    "websocket_connections_active",
    "Number of currently active WebSocket connections",
)

# ---------------------------------------------------------------------------
# Celery / task-queue metrics
# ---------------------------------------------------------------------------

celery_queue_length = Gauge(
    "celery_queue_length",
    "Number of pending tasks in the Celery queue",
    labelnames=["queue"],
)

celery_worker_count = Gauge(
    "celery_worker_count",
    "Number of active Celery workers",
)

# ---------------------------------------------------------------------------
# ML surrogate metrics
# ---------------------------------------------------------------------------

surrogate_training_duration = Histogram(
    "surrogate_training_duration_seconds",
    "Time to train a surrogate ML model",
    labelnames=["model_type"],
    buckets=(1, 5, 10, 30, 60, 120, 300, 600, 1800),
)

surrogate_inference_duration = Histogram(
    "surrogate_inference_duration_seconds",
    "Time for a single surrogate model prediction",
    labelnames=["model_type"],
    buckets=(0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1),
)

surrogate_accuracy = Gauge(
    "surrogate_accuracy_r2",
    "Surrogate model R-squared score",
    labelnames=["model_type"],
)

# ---------------------------------------------------------------------------
# Infrastructure / database / storage metrics
# ---------------------------------------------------------------------------

db_connection_pool_size = Gauge(
    "db_connection_pool_size",
    "Number of active connections in the database pool",
    labelnames=["state"],  # active | idle | total
)

minio_storage_bytes = Gauge(
    "minio_storage_bytes",
    "Total storage used in MinIO (bytes)",
    labelnames=["bucket"],
)

# ---------------------------------------------------------------------------
# Log-level metrics
# ---------------------------------------------------------------------------

log_messages_total = Counter(
    "log_messages_total",
    "Total log messages by level",
    labelnames=["level"],
)

# ---------------------------------------------------------------------------
# /metrics endpoint handler
# ---------------------------------------------------------------------------


async def metrics_endpoint(request: Request) -> Response:
    """Prometheus scrape endpoint returning all registered metrics."""
    body = generate_latest(REGISTRY)
    return Response(
        content=body,
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )
