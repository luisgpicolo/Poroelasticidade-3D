# API Documentation -- Extended Protocols and Conventions

## Overview

This document extends the auto-generated OpenAPI documentation (available at `/docs` and `/redoc`) with protocol-level details for WebSocket communication, authentication flows, rate limiting, error handling, and pagination conventions.

---

## 1. WebSocket Protocol Documentation

### Connection Endpoint

```
ws://localhost:8000/ws/simulations/{simulation_id}?token={jwt_token}
```

**Production:**
```
wss://api.poro3d.example.com/ws/simulations/{simulation_id}?token={jwt_token}
```

### Connection Lifecycle

```mermaid
sequenceDiagram
    participant Client as Browser
    participant API as FastAPI
    participant Redis as Redis Pub/Sub
    participant Worker as Celery Worker

    Client->>API: WebSocket Upgrade<br/>?token=jwt
    API->>API: Validate JWT
    alt Token Valid
        API->>Client: 101 Switching Protocols
        Client->>API: {"type": "subscribe", "channels": ["progress", "convergence"]}
        API->>Redis: SUBSCRIBE simulation:{id}:*

        Worker->>Redis: PUBLISH simulation:{id}:progress {...}
        Redis->>API: Message received
        API->>Client: {"type": "progress", "data": {...}}

        Worker->>Redis: PUBLISH simulation:{id}:convergence {...}
        Redis->>API: Message received
        API->>Client: {"type": "convergence", "data": {...}}

        Client->>API: {"type": "control", "action": "cancel"}
        API->>Worker: Cancel task via Celery

        Worker->>Redis: PUBLISH simulation:{id}:completed
        API->>Client: {"type": "completed", "data": {...}}
        API->>Client: Close (1000 Normal Closure)
    else Token Invalid
        API->>Client: Close (4001 Unauthorized)
    end
```

### Client-to-Server Messages

#### Subscribe

```json
{
  "type": "subscribe",
  "channels": ["progress", "convergence", "fields"],
  "field_snapshot_interval": 10
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | Yes | Must be `"subscribe"` |
| `channels` | string[] | Yes | Channels to subscribe: `"progress"`, `"convergence"`, `"fields"` |
| `field_snapshot_interval` | integer | No | Send field snapshots every N steps (default: disabled) |

#### Control

```json
{
  "type": "control",
  "action": "pause" | "resume" | "cancel"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | Yes | Must be `"control"` |
| `action` | string | Yes | `"pause"`, `"resume"`, or `"cancel"` |

#### Ping

```json
{
  "type": "ping"
}
```

Server responds with `{"type": "pong"}`. Used for keepalive when no events are flowing.

### Server-to-Client Messages

#### Progress

```json
{
  "type": "progress",
  "timestamp": "2024-02-15T10:30:00.123Z",
  "data": {
    "current_step": 45,
    "total_steps": 200,
    "percent": 22.5,
    "elapsed_seconds": 134.2,
    "estimated_remaining_seconds": 462.1,
    "current_time": 0.45,
    "dt": 0.01
  }
}
```

#### Convergence

```json
{
  "type": "convergence",
  "timestamp": "2024-02-15T10:30:01.456Z",
  "data": {
    "step": 45,
    "residual_norm": 1.23e-8,
    "iterations": 12,
    "converged": true,
    "solver": "GMRES",
    "preconditioner": "ILU",
    "convergence_rate": 0.85
  }
}
```

#### Field Snapshot

```json
{
  "type": "field_snapshot",
  "timestamp": "2024-02-15T10:30:01.789Z",
  "data": {
    "step": 45,
    "time": 0.45,
    "field": "pressure",
    "format": "base64_float64",
    "shape": [10240],
    "min": 0.0,
    "max": 98543.2,
    "values": "<base64-encoded binary>"
  }
}
```

#### Error

```json
{
  "type": "error",
  "timestamp": "2024-02-15T10:35:00.000Z",
  "data": {
    "code": "SOLVER_DIVERGED",
    "message": "Solver diverged at step 87: residual norm exceeded 1e6",
    "last_successful_step": 86,
    "details": {
      "residual_norm": 1.5e6,
      "iterations": 500,
      "solver": "GMRES"
    }
  }
}
```

#### Completed

```json
{
  "type": "completed",
  "timestamp": "2024-02-15T11:00:00.000Z",
  "data": {
    "simulation_id": "550e8400-e29b-41d4-a716-446655440000",
    "total_steps": 200,
    "total_time_seconds": 1800.5,
    "final_residual": 3.2e-10,
    "result_path": "s3://results/sim_550e8400/output.xdmf"
  }
}
```

### Close Codes

| Code | Reason | Description |
|------|--------|-------------|
| 1000 | Normal Closure | Simulation completed or client disconnected normally |
| 1001 | Going Away | Server shutting down |
| 4001 | Unauthorized | Invalid or expired JWT token |
| 4003 | Forbidden | User does not have permission to view this simulation |
| 4004 | Not Found | Simulation ID does not exist |
| 4008 | Timeout | No activity for 30 minutes |
| 4429 | Rate Limited | Too many WebSocket connections |

---

## 2. Authentication Flows

### Flow 1: Frontend SPA (Authorization Code + PKCE)

```mermaid
sequenceDiagram
    participant User as User
    participant SPA as React SPA
    participant Keycloak as Keycloak
    participant API as FastAPI

    User->>SPA: Click "Login"
    SPA->>SPA: Generate code_verifier + code_challenge
    SPA->>Keycloak: GET /auth?response_type=code<br/>&client_id=frontend-spa<br/>&code_challenge=...&code_challenge_method=S256
    Keycloak->>User: Login page
    User->>Keycloak: Username + password
    Keycloak->>SPA: Redirect with authorization code
    SPA->>Keycloak: POST /token<br/>&grant_type=authorization_code<br/>&code=...&code_verifier=...
    Keycloak->>SPA: {access_token, refresh_token, id_token}
    SPA->>API: GET /api/v1/simulations<br/>Authorization: Bearer {access_token}
    API->>API: Validate JWT (JWKS)
    API->>SPA: 200 OK {simulations: [...]}
```

### Flow 2: API Key (Machine-to-Machine)

```
POST /api/v1/auth/api-keys
Authorization: Bearer {jwt}
Content-Type: application/json

{
  "name": "CI/CD Pipeline",
  "scopes": ["simulations:read", "simulations:write"],
  "expires_in_days": 365
}

Response:
{
  "key": "poro3d_ak_1234567890abcdef",
  "name": "CI/CD Pipeline",
  "scopes": ["simulations:read", "simulations:write"],
  "expires_at": "2025-04-15T00:00:00Z"
}
```

Usage:

```bash
curl -H "X-API-Key: poro3d_ak_1234567890abcdef" \
  https://api.poro3d.example.com/api/v1/simulations
```

### Flow 3: Service-to-Service (Client Credentials)

```mermaid
sequenceDiagram
    participant Worker as Celery Worker
    participant Keycloak as Keycloak
    participant API as FastAPI

    Worker->>Keycloak: POST /token<br/>&grant_type=client_credentials<br/>&client_id=worker-service<br/>&client_secret=...
    Keycloak->>Worker: {access_token}
    Worker->>API: PUT /api/v1/simulations/{id}/status<br/>Authorization: Bearer {access_token}
    API->>Worker: 200 OK
```

### Token Specifications

| Property | Access Token | Refresh Token | API Key |
|----------|-------------|---------------|---------|
| Lifetime | 15 minutes | 30 days | Up to 1 year |
| Format | JWT (RS256) | Opaque | Prefixed string |
| Storage (client) | Memory only | HttpOnly cookie / Secure storage | Environment variable |
| Revocation | Expires naturally | Keycloak revocation endpoint | DELETE /api/v1/auth/api-keys/{id} |

### JWT Claims

```json
{
  "iss": "https://auth.poro3d.example.com/realms/poroelasticidade-3d",
  "sub": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "aud": "api-backend",
  "exp": 1710000000,
  "iat": 1709999100,
  "email": "researcher@university.edu",
  "preferred_username": "jsilva",
  "realm_access": {
    "roles": ["researcher", "default-roles-poroelasticidade-3d"]
  },
  "orcid": "0000-0002-1234-5678"
}
```

---

## 3. Rate Limiting

Rate limits are enforced per client (identified by JWT subject or API key) using a sliding window algorithm backed by Redis.

### Default Limits

| Endpoint Pattern | Limit | Window | Burst |
|-----------------|-------|--------|-------|
| `POST /api/v1/simulations` | 20 requests | 1 hour | 5 |
| `POST /api/v1/simulations/{id}/start` | 10 requests | 1 hour | 3 |
| `POST /api/v1/surrogates/infer` | 100 requests | 1 minute | 20 |
| `GET /api/v1/*` | 1000 requests | 1 minute | 100 |
| `POST /api/v1/auth/token` | 10 requests | 15 minutes | 3 |
| `POST /api/v1/meshes` (upload) | 10 requests | 1 hour | 3 |
| WebSocket connections | 5 concurrent | - | - |

### Rate Limit Headers

All responses include rate limit headers:

```http
HTTP/1.1 200 OK
X-RateLimit-Limit: 1000
X-RateLimit-Remaining: 987
X-RateLimit-Reset: 1710000060
Retry-After: 45
```

### Rate Limit Exceeded Response

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json
Retry-After: 45

{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Rate limit exceeded. Please retry after 45 seconds.",
    "details": {
      "limit": 1000,
      "window_seconds": 60,
      "retry_after_seconds": 45
    }
  }
}
```

### Role-Based Limit Overrides

| Role | Multiplier | Example |
|------|-----------|---------|
| `researcher` | 1x (default) | 20 simulations/hour |
| `engineer` | 2x | 40 simulations/hour |
| `admin` | 10x | 200 simulations/hour |
| `service-account` | Unlimited | No rate limits |

---

## 4. Error Response Format

All API errors follow a consistent JSON structure based on RFC 7807 (Problem Details for HTTP APIs).

### Error Envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable error description",
    "details": {},
    "trace_id": "abc123def456",
    "timestamp": "2024-04-15T10:30:00.123Z",
    "path": "/api/v1/simulations",
    "method": "POST"
  }
}
```

### Error Codes

| HTTP Status | Error Code | Description |
|------------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Request body fails Pydantic validation |
| 400 | `INVALID_PARAMETER` | Query parameter out of range or invalid format |
| 400 | `INVALID_MESH_FORMAT` | Uploaded mesh file is not a valid Gmsh .msh |
| 400 | `INVALID_MATERIAL` | Material properties violate physical constraints |
| 401 | `UNAUTHORIZED` | Missing or invalid authentication token |
| 401 | `TOKEN_EXPIRED` | JWT has expired |
| 403 | `FORBIDDEN` | Authenticated but insufficient permissions |
| 404 | `NOT_FOUND` | Requested resource does not exist |
| 409 | `CONFLICT` | State transition not allowed (e.g., starting a completed simulation) |
| 413 | `PAYLOAD_TOO_LARGE` | Uploaded mesh exceeds size limit (500 MB) |
| 422 | `UNPROCESSABLE_ENTITY` | Semantically invalid request (valid JSON but invalid domain rules) |
| 429 | `RATE_LIMIT_EXCEEDED` | Too many requests |
| 500 | `INTERNAL_ERROR` | Unexpected server error |
| 502 | `SOLVER_UNAVAILABLE` | FEniCSx worker is not reachable |
| 503 | `SERVICE_UNAVAILABLE` | Service is in maintenance or overloaded |
| 504 | `SOLVER_TIMEOUT` | Simulation exceeded maximum allowed duration |

### Validation Error Details

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {
      "errors": [
        {
          "field": "material.youngs_modulus_E",
          "message": "Value must be positive",
          "value": -1000000,
          "constraint": "gt(0)"
        },
        {
          "field": "material.poisson_ratio_nu",
          "message": "Value must be between 0 and 0.5 (exclusive)",
          "value": 0.5,
          "constraint": "lt(0.5)"
        }
      ]
    },
    "trace_id": "abc123def456",
    "timestamp": "2024-04-15T10:30:00.123Z",
    "path": "/api/v1/simulations",
    "method": "POST"
  }
}
```

---

## 5. Pagination Conventions

All list endpoints use cursor-based pagination for consistent performance with large datasets.

### Request Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `limit` | integer | 20 | Number of items per page (max: 100) |
| `cursor` | string | null | Opaque cursor for the next page |
| `sort_by` | string | `created_at` | Field to sort by |
| `sort_order` | string | `desc` | `asc` or `desc` |

### Response Format

```json
{
  "data": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "name": "Terzaghi 1D Validation",
      "status": "completed",
      "created_at": "2024-04-15T10:00:00Z"
    }
  ],
  "pagination": {
    "total": 156,
    "limit": 20,
    "has_next": true,
    "has_previous": false,
    "next_cursor": "eyJjcmVhdGVkX2F0IjoiMjAyNC0wNC0xNFQxMjowMDowMFoiLCJpZCI6IjEyMyJ9",
    "previous_cursor": null
  }
}
```

### Usage Example

```bash
# First page
curl "https://api.poro3d.example.com/api/v1/simulations?limit=20"

# Next page
curl "https://api.poro3d.example.com/api/v1/simulations?limit=20&cursor=eyJjcmVhdGVkX2F0Ij..."

# Sorted by name ascending
curl "https://api.poro3d.example.com/api/v1/simulations?sort_by=name&sort_order=asc&limit=50"
```

### Filtering

List endpoints support filtering via query parameters:

```bash
# Filter by status
GET /api/v1/simulations?status=completed

# Filter by date range
GET /api/v1/simulations?created_after=2024-04-01&created_before=2024-04-30

# Filter by solver type
GET /api/v1/simulations?solver_type=fenicsx

# Combined filters
GET /api/v1/simulations?status=completed&solver_type=fno&sort_by=created_at&sort_order=desc&limit=50
```

---

## 6. Field Data Endpoints

Simulation result fields (displacement, pressure) have specialized endpoints for efficient data retrieval.

### Get Field at Time Step

```
GET /api/v1/results/{simulation_id}/fields/{field_name}?timestep={n}
```

Response:

```json
{
  "simulation_id": "550e8400-...",
  "field": "pressure",
  "timestep": 45,
  "time": 0.45,
  "format": "json_array",
  "shape": [50000],
  "units": "Pa",
  "statistics": {
    "min": 0.0,
    "max": 98543.2,
    "mean": 45231.1,
    "std": 12345.6
  },
  "values": [0.0, 123.4, 456.7, ...]
}
```

### Get Field as Binary (Large Data)

```
GET /api/v1/results/{simulation_id}/fields/{field_name}/binary?timestep={n}
Accept: application/octet-stream
```

Returns raw float64 binary data with metadata in headers:

```http
HTTP/1.1 200 OK
Content-Type: application/octet-stream
X-Field-Name: pressure
X-Field-Shape: 50000
X-Field-Dtype: float64
X-Field-Units: Pa
X-Field-Min: 0.0
X-Field-Max: 98543.2
```

### Get Field Statistics Over Time

```
GET /api/v1/results/{simulation_id}/fields/{field_name}/statistics
```

```json
{
  "simulation_id": "550e8400-...",
  "field": "pressure",
  "timesteps": [0, 1, 2, 3, 4, 5],
  "times": [0.0, 0.01, 0.02, 0.03, 0.04, 0.05],
  "statistics": {
    "min": [0.0, 100.2, 95.1, 88.3, 82.0, 76.4],
    "max": [100000.0, 98543.2, 95123.4, 90234.5, 85432.1, 80123.4],
    "mean": [50000.0, 49271.7, 47561.2, 45231.1, 42756.0, 40061.7]
  }
}
```

---

## References

- OpenAPI 3.1 Specification: https://spec.openapis.org/oas/v3.1.0
- RFC 6455: The WebSocket Protocol
- RFC 7807: Problem Details for HTTP APIs
- ADR-004: WebSocket Streaming
- ADR-008: Keycloak Authentication
