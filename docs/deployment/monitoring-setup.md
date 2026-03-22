# Monitoring Setup Guide (Grafana LGTM Stack)

## Overview

This guide covers setting up the complete observability stack for the Poroelasticidade-3D platform: Prometheus (metrics), Loki (logs), Tempo (traces), and Grafana (visualization and alerting), unified via the OpenTelemetry Collector.

---

## Architecture

```mermaid
graph TB
    subgraph Applications["Application Services"]
        API[FastAPI API<br/>OTel SDK]
        SimWorker[Simulation Worker<br/>OTel SDK]
        SurWorker[Surrogate Worker<br/>OTel SDK]
    end

    subgraph Collection["Collection Layer"]
        OTelCol[OpenTelemetry<br/>Collector]
        Promtail[Promtail<br/>Log Shipper]
    end

    subgraph Storage["Storage Layer"]
        Prom[Prometheus<br/>Metrics TSDB]
        Loki[Loki<br/>Log Storage]
        Tempo[Tempo<br/>Trace Storage]
    end

    subgraph Visualization["Visualization"]
        Grafana[Grafana<br/>Dashboards + Alerts]
    end

    API -->|OTLP gRPC| OTelCol
    SimWorker -->|OTLP gRPC| OTelCol
    SurWorker -->|OTLP gRPC| OTelCol
    API -->|stdout logs| Promtail
    SimWorker -->|stdout logs| Promtail
    SurWorker -->|stdout logs| Promtail

    OTelCol -->|remote write| Prom
    OTelCol -->|OTLP| Tempo
    Promtail -->|push| Loki

    Prom --> Grafana
    Loki --> Grafana
    Tempo --> Grafana
```

---

## Docker Compose Setup (Development)

### 1. Start the Monitoring Stack

The monitoring services are defined in `docker-compose.monitoring.yml`:

```bash
# Start monitoring alongside the application
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d

# Or start monitoring only
docker compose -f docker-compose.monitoring.yml up -d
```

### 2. Service Endpoints

| Service | URL | Credentials |
|---------|-----|-------------|
| Grafana | http://localhost:3001 | admin / admin |
| Prometheus | http://localhost:9090 | - |
| Loki | http://localhost:3100 | - |
| Tempo | http://localhost:3200 | - |
| OTel Collector | http://localhost:4317 (gRPC), 4318 (HTTP) | - |

---

## Configuration Files

### Prometheus

**Location**: `infra/docker/prometheus/prometheus.yml`

Key configuration:

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: 'fastapi'
    static_configs:
      - targets: ['api:8000']
    metrics_path: '/metrics'

  - job_name: 'celery-workers'
    static_configs:
      - targets: ['simulation-worker:9090', 'surrogate-worker:9090']

  - job_name: 'rabbitmq'
    static_configs:
      - targets: ['rabbitmq:15692']

  - job_name: 'postgres'
    static_configs:
      - targets: ['postgres-exporter:9187']

  - job_name: 'redis'
    static_configs:
      - targets: ['redis-exporter:9121']

rule_files:
  - 'alert_rules.yml'
  - 'recording_rules.yml'
```

### Alert Rules

**Location**: `infra/docker/prometheus/alert_rules.yml`

Key alerts:

| Alert | Condition | Severity |
|-------|-----------|----------|
| HighAPILatency | p95 > 2s for 5 min | Warning |
| SimulationFailureRate | > 10% in 1 hour | Critical |
| WorkerQueueBacklog | Depth > 50 for 15 min | Warning |
| DatabaseConnectionsHigh | > 80% of max_connections | Warning |
| DiskSpaceLow | < 10% free on any volume | Critical |
| GPUMemoryPressure | > 90% for 5 min | Warning |
| SurrogateAccuracyDrift | Mean L2 > 8% over 100 inferences | Warning |

### Recording Rules

**Location**: `infra/docker/prometheus/recording_rules.yml`

Pre-computed metrics for dashboard performance:

```yaml
groups:
  - name: simulation_metrics
    interval: 30s
    rules:
      - record: simulation:completion_rate:5m
        expr: rate(simulation_completed_total[5m]) / rate(simulation_started_total[5m])

      - record: simulation:mean_duration:5m
        expr: rate(simulation_duration_seconds_sum[5m]) / rate(simulation_duration_seconds_count[5m])

      - record: solver:mean_residual:1m
        expr: avg(solver_residual_norm) by (simulation_id)
```

### Loki

**Location**: `infra/docker/loki/loki-config.yml`

```yaml
auth_enabled: false

server:
  http_listen_port: 3100

common:
  path_prefix: /loki
  storage:
    filesystem:
      chunks_directory: /loki/chunks
      rules_directory: /loki/rules
  replication_factor: 1

schema_config:
  configs:
    - from: 2024-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h

limits_config:
  retention_period: 90d
  max_query_length: 721h
```

### Tempo

**Location**: `infra/docker/tempo/tempo-config.yml`

```yaml
server:
  http_listen_port: 3200

distributor:
  receivers:
    otlp:
      protocols:
        grpc:
          endpoint: 0.0.0.0:4317
        http:
          endpoint: 0.0.0.0:4318

storage:
  trace:
    backend: local
    local:
      path: /var/tempo/traces
    wal:
      path: /var/tempo/wal

overrides:
  defaults:
    metrics_generator:
      processors: [service-graphs, span-metrics]
```

### OpenTelemetry Collector

**Location**: `infra/docker/otel-collector/otel-collector-config.yml`

```yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  batch:
    send_batch_size: 1000
    timeout: 5s
  memory_limiter:
    check_interval: 5s
    limit_mib: 512

exporters:
  prometheus:
    endpoint: "0.0.0.0:8889"
  otlp/tempo:
    endpoint: "tempo:4317"
    tls:
      insecure: true
  loki:
    endpoint: "http://loki:3100/loki/api/v1/push"

service:
  pipelines:
    metrics:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [prometheus]
    traces:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [otlp/tempo]
    logs:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [loki]
```

---

## Pre-Built Dashboards

The following Grafana dashboards are automatically provisioned from JSON files in `infra/docker/grafana/dashboards/`:

### 1. Simulation Overview (`simulation-overview.json`)

Panels:
- Active simulations (gauge)
- Simulations completed today (stat)
- Simulation queue depth (time series)
- Failure rate (stat with threshold coloring)
- Completion time distribution (histogram)
- Simulations by solver type (pie chart)

### 2. Simulation Performance (`simulation-performance.json`)

Panels:
- Solver duration histogram by mesh size
- Time per solver step (time series)
- Memory usage per simulation (time series)
- DOF count vs. solve time (scatter)

### 3. Solver Convergence (`solver-convergence.json`)

Panels:
- Residual norm over iterations (log scale)
- Convergence rate by solver type (bar chart)
- Divergent simulations list (table)
- Adaptive time-stepping events (annotations)

### 4. API Performance (`api-performance.json`)

Panels:
- Request rate by endpoint (time series)
- Latency percentiles p50/p95/p99 (time series)
- Error rate by status code (time series)
- Slowest endpoints (table)
- WebSocket active connections (gauge)

### 5. ML Models (`ml-models.json`)

Panels:
- Training loss curves (time series)
- Inference latency distribution (histogram)
- FNO vs. FEM accuracy comparison (scatter)
- Uncertainty distribution (histogram)
- Model versions in production (table)

### 6. Infrastructure (`infrastructure.json`)

Panels:
- CPU/Memory per service (time series)
- PostgreSQL connections and query duration
- Redis memory usage and hit rate
- RabbitMQ queue depth and message rate
- MinIO storage usage
- GPU utilization (if available)

---

## Application Instrumentation

### FastAPI

```python
# In main.py or observability.py
from opentelemetry import trace, metrics
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import OTLPMetricExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor
from opentelemetry.instrumentation.redis import RedisInstrumentor

def setup_observability(app):
    # Traces
    trace.set_tracer_provider(TracerProvider())
    trace.get_tracer_provider().add_span_processor(
        BatchSpanProcessor(OTLPSpanExporter(endpoint="otel-collector:4317"))
    )

    # Metrics
    metrics.set_meter_provider(MeterProvider())

    # Auto-instrumentation
    FastAPIInstrumentor.instrument_app(app)
    SQLAlchemyInstrumentor().instrument()
    RedisInstrumentor().instrument()
```

### Structured Logging

```python
import structlog

structlog.configure(
    processors=[
        structlog.contextvars.merge_contextvars,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.JSONRenderer(),
    ],
)

logger = structlog.get_logger()

# Usage
logger.info("simulation_started",
    simulation_id=str(sim_id),
    solver="fenicsx",
    mesh_nodes=50000,
)
```

---

## Kubernetes Setup

For Kubernetes deployments, use the Prometheus Operator and Grafana Helm charts:

```bash
# Install kube-prometheus-stack (Prometheus + Grafana + AlertManager)
helm install monitoring prometheus-community/kube-prometheus-stack \
  --namespace poroelasticidade-monitoring \
  --create-namespace \
  --set grafana.adminPassword=your-secure-password

# Install Loki
helm install loki grafana/loki-stack \
  --namespace poroelasticidade-monitoring \
  --set promtail.enabled=true

# Install Tempo
helm install tempo grafana/tempo \
  --namespace poroelasticidade-monitoring
```

---

## References

- Dashboard JSON files: `infra/docker/grafana/dashboards/`
- Prometheus configuration: `infra/docker/prometheus/`
- Loki configuration: `infra/docker/loki/`
- Tempo configuration: `infra/docker/tempo/`
- OTel Collector configuration: `infra/docker/otel-collector/`
- ADR-011: Observability Stack
