# ADR 011: Grafana LGTM Stack for Observability

## Status

**Accepted** - 2026-03-31

## Context

The Poroelasticidade-3D platform is a distributed system with multiple services (API, simulation workers, surrogate workers, message broker, databases) that must be monitored for:

- **Performance**: API response times, solver execution duration, surrogate inference latency, queue processing rates
- **Reliability**: Service health, error rates, worker failures, solver convergence failures
- **Resource utilization**: CPU/memory per worker, GPU utilization for ML workloads, storage consumption
- **Scientific debugging**: Solver convergence curves, residual norms over time steps, model training loss curves
- **Business metrics**: Simulations per day, mean time-to-result, surrogate accuracy vs. FEM

The platform requires three pillars of observability:
1. **Metrics**: Time-series numerical data (request counts, latencies, resource usage)
2. **Logs**: Structured event records from all services
3. **Traces**: Distributed request tracing across services (API -> Redis broker -> Worker)

## Decision

We adopt the **Grafana LGTM stack** (Loki, Grafana, Tempo, Mimir/Prometheus) as the unified observability platform, with **OpenTelemetry** as the instrumentation standard.

### Stack Components

```
Application Layer              Collection Layer           Storage + Viz Layer
+----------------+          +------------------+       +------------------+
| FastAPI        |          |                  |       |                  |
| (OTel SDK)     |---logs-->| Promtail /       |------>| Loki             |
|                |          | OTel Collector   |       | (log storage)    |
| Celery Workers |---traces>|                  |------>| Tempo            |
| (OTel SDK)     |          |                  |       | (trace storage)  |
|                |---metrics>|                 |------>| Prometheus       |
| React Frontend |          |                  |       | (metric storage) |
| (OTel JS)     |          +------------------+       +--------+---------+
+----------------+                                              |
                                                       +--------v---------+
                                                       |    Grafana        |
                                                       |    (dashboards,   |
                                                       |     alerts,       |
                                                       |     exploration)  |
                                                       +-------------------+
```

### Component Details

| Component | Role | Configuration |
|-----------|------|---------------|
| **Prometheus** | Metrics collection and storage | Scrape interval: 15s, retention: 30 days, recording rules for solver metrics |
| **Loki** | Log aggregation and querying | Structured JSON logs, retention: 90 days, label-based indexing |
| **Tempo** | Distributed trace storage | Sampling: 100% for errors, 10% for success, retention: 14 days |
| **Grafana** | Unified visualization and alerting | Pre-built dashboards, alert rules, data source correlation |
| **OTel Collector** | Telemetry pipeline | Receives OTLP, exports to Prometheus/Loki/Tempo |

### Instrumentation Strategy

#### FastAPI Backend

```python
from opentelemetry import trace, metrics
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

# Auto-instrumentation
FastAPIInstrumentor.instrument_app(app)

# Custom metrics
meter = metrics.get_meter("poroelasticidade")
simulation_duration = meter.create_histogram(
    "simulation.duration_seconds",
    description="FEM simulation execution duration",
    unit="s",
)
solver_residual = meter.create_gauge(
    "solver.residual_norm",
    description="Current solver residual norm",
)
surrogate_latency = meter.create_histogram(
    "surrogate.inference_latency_ms",
    description="ML surrogate inference latency",
    unit="ms",
)
```

#### Celery Workers

```python
from opentelemetry.instrumentation.celery import CeleryInstrumentor

CeleryInstrumentor().instrument()

# Custom spans for solver steps
tracer = trace.get_tracer("simulation.solver")

with tracer.start_as_current_span("solve_timestep") as span:
    span.set_attribute("step", current_step)
    span.set_attribute("residual", residual_norm)
    span.set_attribute("converged", converged)
    # ... solver execution
```

### Pre-Built Dashboards

| Dashboard | Metrics | File |
|-----------|---------|------|
| **Simulation Overview** | Active simulations, queue depth, completion rate, failure rate | `simulation-overview.json` |
| **Simulation Performance** | Solver duration histogram, time per step, convergence rate | `simulation-performance.json` |
| **Solver Convergence** | Residual norm over iterations, convergence rate per problem type | `solver-convergence.json` |
| **API Performance** | Request rate, latency percentiles (p50/p95/p99), error rate by endpoint | `api-performance.json` |
| **ML Models** | Training loss curves, inference latency, uncertainty distribution, FEM vs. surrogate comparison | `ml-models.json` |
| **Infrastructure** | CPU/memory/disk per service, Celery queue depth, PostgreSQL connections, Redis memory | `infrastructure.json` |

### Alert Rules

| Alert | Condition | Severity | Action |
|-------|-----------|----------|--------|
| High API Latency | p95 > 2s for 5 minutes | Warning | Notify via Slack/email |
| Simulation Failure Rate | > 10% in 1 hour | Critical | Page on-call, investigate solver |
| Worker Queue Backlog | Queue depth > 50 for 15 minutes | Warning | Scale workers (K8s HPA) |
| Solver Divergence | Residual increasing for > 10 steps | Warning | Log and flag simulation |
| GPU Memory Pressure | > 90% utilization for 5 minutes | Warning | Check ML batch size |
| Disk Space Low | < 10% free on MinIO volume | Critical | Expand storage or clean old data |
| Surrogate Accuracy Drift | Mean L2 error > 8% over 100 inferences | Warning | Trigger retraining pipeline |

### Structured Logging

All services emit structured JSON logs:

```json
{
  "timestamp": "2026-03-31T10:30:00.123Z",
  "level": "INFO",
  "service": "simulation-worker",
  "trace_id": "abc123def456",
  "span_id": "789ghi",
  "message": "Solver step completed",
  "simulation_id": "550e8400-e29b-41d4-a716-446655440000",
  "step": 45,
  "residual_norm": 1.23e-8,
  "iterations": 12,
  "elapsed_ms": 342
}
```

## Alternatives Considered

### ELK Stack (Elasticsearch + Logstash + Kibana)

- **Pros**: Mature, powerful full-text search (Elasticsearch), rich Kibana visualizations, large community.
- **Cons**: High resource consumption (Elasticsearch JVM), expensive at scale (RAM-intensive), three separate products to manage, log-focused (metrics and traces require additional tools like Elastic APM).
- **Verdict**: Rejected. Loki's label-based approach is more resource-efficient for structured logs, and the LGTM stack provides unified metrics/logs/traces in one ecosystem.

### Datadog

- **Pros**: Fully managed SaaS, excellent UI, unified metrics/logs/traces, machine learning-based anomaly detection, extensive integrations.
- **Cons**: High cost at scale ($15-23/host/month for infrastructure, $0.10/GB for logs), data leaves the infrastructure, vendor lock-in.
- **Verdict**: Rejected. Self-hosted is preferred for an academic project. Cost would be significant for GPU-equipped worker nodes.

### Jaeger (for tracing only)

- **Pros**: Purpose-built distributed tracer, CNCF graduated project, good Kubernetes integration.
- **Cons**: Tracing only (requires separate tools for metrics and logs), Tempo provides equivalent functionality with better Grafana integration.
- **Verdict**: Rejected in favor of Tempo, which integrates natively with the Grafana ecosystem and supports the same OTLP protocol.

## Consequences

### Positive

- **Unified platform**: Single Grafana UI for metrics, logs, and traces with correlation (click from a slow trace to the corresponding logs and metrics).
- **Cost-effective**: All components are open-source. Loki's label-based indexing is significantly cheaper to operate than Elasticsearch's full-text indexing.
- **OpenTelemetry standard**: OTel instrumentation is vendor-neutral; migrating to a different backend (Datadog, New Relic) requires only changing the exporter, not the instrumentation.
- **Scientific debugging**: Custom dashboards for solver convergence and ML training metrics provide domain-specific insights beyond generic infrastructure monitoring.
- **Kubernetes-native**: All components have Helm charts and Kubernetes operators for production deployment.

### Negative

- **Operational overhead**: Running Prometheus, Loki, Tempo, and Grafana adds four more services to manage, monitor, and upgrade.
- **Storage requirements**: Metrics (Prometheus TSDB), logs (Loki chunks), and traces (Tempo blocks) require persistent storage and retention management.
- **Learning curve**: Grafana dashboard creation, PromQL, LogQL, and TraceQL each have their own query languages to learn.
- **Resource consumption**: The monitoring stack itself consumes CPU, memory, and disk. Budget approximately 2 CPU cores and 4 GB RAM for the complete LGTM stack.

## References

- Grafana LGTM stack: https://grafana.com/oss/
- OpenTelemetry documentation: https://opentelemetry.io/docs/
- Prometheus documentation: https://prometheus.io/docs/
- Loki documentation: https://grafana.com/docs/loki/
- Dashboard configurations: `infra/docker/grafana/dashboards/`
- Prometheus rules: `infra/docker/prometheus/alert_rules.yml`, `recording_rules.yml`
