# ADR 004: WebSocket for Real-Time Simulation Progress

## Status

**Accepted** - 2024-02-15

## Context

FEM simulations in the Poroelasticidade-3D platform are long-running processes (minutes to hours depending on mesh density and time-step count). Users need real-time feedback on simulation progress, including:

- Current time step and percentage completion
- Solver convergence metrics (residual norm, iteration count)
- Field snapshots at intermediate time steps for live visualization
- Error notifications if the solver diverges

The existing REST API follows a request-response pattern, which is inadequate for streaming real-time updates. The alternatives considered were:

1. **Polling**: Client polls `GET /api/v1/simulations/{id}/status` at regular intervals
2. **Server-Sent Events (SSE)**: Unidirectional server-to-client stream
3. **WebSocket**: Bidirectional communication channel
4. **gRPC streaming**: Server-side or bidirectional streaming via HTTP/2

## Decision

We adopt **WebSocket** (via FastAPI's native WebSocket support) as the primary mechanism for real-time simulation progress streaming, complemented by SSE as a fallback for environments where WebSocket connections are blocked (corporate proxies, certain CDNs).

### Protocol Design

```
ws://localhost:8000/ws/simulations/{simulation_id}
```

#### Client-to-Server Messages

```json
{
  "type": "subscribe",
  "channels": ["progress", "convergence", "fields"],
  "field_snapshot_interval": 10
}
```

```json
{
  "type": "control",
  "action": "pause" | "resume" | "cancel"
}
```

#### Server-to-Client Messages

**Progress Update:**
```json
{
  "type": "progress",
  "timestamp": "2024-02-15T10:30:00Z",
  "data": {
    "current_step": 45,
    "total_steps": 200,
    "percent": 22.5,
    "elapsed_seconds": 134.2,
    "estimated_remaining_seconds": 462.1,
    "current_time": 0.45
  }
}
```

**Convergence Metrics:**
```json
{
  "type": "convergence",
  "timestamp": "2024-02-15T10:30:01Z",
  "data": {
    "step": 45,
    "residual_norm": 1.23e-8,
    "iterations": 12,
    "converged": true,
    "solver": "GMRES"
  }
}
```

**Field Snapshot:**
```json
{
  "type": "field_snapshot",
  "timestamp": "2024-02-15T10:30:01Z",
  "data": {
    "step": 45,
    "field": "pressure",
    "format": "base64_float32",
    "shape": [1024],
    "values": "<base64-encoded>"
  }
}
```

### Implementation Architecture

```
Simulation Worker (Celery)
        |
        | publish events
        v
    RabbitMQ / Redis Pub/Sub
        |
        | consume events
        v
    FastAPI WebSocket Manager
        |
        | broadcast to connected clients
        v
    Browser (React Frontend)
```

The WebSocket manager maintains a registry of active connections per simulation ID. When a Celery worker publishes progress events to Redis Pub/Sub, the WebSocket manager relays them to all subscribed clients.

### Authentication

WebSocket connections are authenticated via JWT token passed as a query parameter during the upgrade handshake:

```
ws://localhost:8000/ws/simulations/{id}?token=<jwt>
```

The token is validated before the WebSocket upgrade completes. Expired tokens trigger a close frame with code `4001`.

## Alternatives Considered in Detail

### Polling

- **Pros**: Simplest to implement, works everywhere, stateless.
- **Cons**: High latency (polling interval), unnecessary server load (empty responses), poor user experience for real-time monitoring, wastes bandwidth.
- **Verdict**: Rejected as primary mechanism. Retained as ultimate fallback for monitoring endpoints (`GET /api/v1/simulations/{id}/status`).

### Server-Sent Events (SSE)

- **Pros**: Simple unidirectional streaming, built-in browser support, automatic reconnection, works over HTTP/1.1.
- **Cons**: Unidirectional only (cannot send control commands from client), limited to text data (no binary), some proxy/CDN compatibility issues.
- **Verdict**: Adopted as fallback mechanism. Available at `GET /api/v1/simulations/{id}/stream` with `Accept: text/event-stream`.

### gRPC Streaming

- **Pros**: Efficient binary protocol (protobuf), built-in streaming support, strong typing, bidirectional.
- **Cons**: Requires gRPC-Web proxy for browser clients, adds protocol complexity, not natively supported by FastAPI, additional infrastructure (Envoy proxy).
- **Verdict**: Rejected for now. May be adopted in the future for service-to-service communication (e.g., worker-to-API streaming) where browser compatibility is not required.

## Consequences

### Positive

- **Real-time feedback**: Users see solver progress, convergence, and field snapshots as they happen, dramatically improving the interactive experience.
- **Bidirectional control**: Users can pause, resume, or cancel simulations through the same WebSocket channel without additional REST calls.
- **Efficient bandwidth**: Only relevant events are pushed; no wasted polling requests.
- **Native FastAPI support**: FastAPI has first-class WebSocket support via Starlette, minimizing additional dependencies.
- **Scalable via Redis Pub/Sub**: Multiple API instances can serve WebSocket connections with Redis as the event backplane.

### Negative

- **Connection management complexity**: WebSocket connections are stateful and long-lived, requiring careful handling of disconnections, reconnections, and connection limits.
- **Load balancer configuration**: Requires sticky sessions or a shared event backplane (Redis) for WebSocket connections behind a load balancer.
- **Kubernetes considerations**: WebSocket connections must survive pod restarts; the frontend must implement automatic reconnection logic.
- **Testing complexity**: WebSocket endpoints require different testing strategies than REST endpoints (async test clients, connection lifecycle management).

## References

- FastAPI WebSocket documentation: https://fastapi.tiangolo.com/advanced/websockets/
- RFC 6455: The WebSocket Protocol
- Redis Pub/Sub for WebSocket scaling patterns
