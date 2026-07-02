# Context Map

## Overview

This document defines the bounded contexts of the Poroelasticidade-3D platform, their relationships, and the integration patterns between them. The context map follows Domain-Driven Design (DDD) strategic patterns as described by Eric Evans and Vaughn Vernon.

---

## Bounded Contexts

```mermaid
graph TB
    subgraph Platform["Poroelasticidade-3D Platform"]

        subgraph SimCtx["Simulation Context"]
            direction TB
            S1[Mesh Management]
            S2[FEM Solver - FEniCSx]
            S3[ML Surrogates - FNO/PINN]
            S4[Simulation Lifecycle]
            S5[Material Library]
        end

        subgraph VizCtx["Visualization Context"]
            direction TB
            V1[3D Rendering - Three.js]
            V2[Field Visualization]
            V3[Time Series Charts]
            V4[Pareto Front Display]
            V5[Export - VTK/XDMF/CSV]
        end

        subgraph AnalCtx["Analytics Context"]
            direction TB
            A1[Sensitivity Analysis - Sobol]
            A2[Multi-Objective Optimization]
            A3[Time Series Forecasting]
            A4[Surrogate Training Pipeline]
            A5[Validation Benchmarks]
        end

        subgraph UserCtx["User Management Context"]
            direction TB
            U1[Authentication - Keycloak]
            U2[Authorization - RBAC]
            U3[User Profiles]
            U4[Audit Logging]
            U5[API Key Management]
        end

        subgraph SharedKernel["Shared Kernel"]
            direction TB
            SK1[Domain Events]
            SK2[Value Objects - Pressure, Displacement]
            SK3[Common DTOs]
            SK4[Error Types]
        end
    end

    SimCtx -->|Published Language<br/>XDMF/HDF5| VizCtx
    SimCtx -->|Conformist| AnalCtx
    AnalCtx -->|ACL| UserCtx
    UserCtx -->|Open Host Service<br/>JWT/OIDC| SimCtx
    UserCtx -->|Open Host Service<br/>JWT/OIDC| VizCtx
    UserCtx -->|Open Host Service<br/>JWT/OIDC| AnalCtx
    AnalCtx -->|Domain Events| SimCtx

    SharedKernel -.->|shared| SimCtx
    SharedKernel -.->|shared| VizCtx
    SharedKernel -.->|shared| AnalCtx
    SharedKernel -.->|shared| UserCtx
```

---

## Context Descriptions

### 1. Simulation Context (Core Domain)

The **Simulation Context** is the core domain of the platform. It encapsulates all concepts related to defining, configuring, executing, and managing poroelasticity simulations.

| Aspect | Details |
|--------|---------|
| **Responsibility** | Simulation lifecycle management, FEM solving, surrogate inference, mesh management, material library |
| **Key Aggregates** | Simulation, Mesh, Material, SurrogateModel |
| **Key Ports** | SolverPort, MeshRepository, SimulationRepository, MessageBrokerPort |
| **Adapters** | FEniCSxSolverAdapter, FNOSurrogateAdapter, PINNSurrogateAdapter, PostgresSimulationRepository, MinIOMeshRepository |
| **Team** | Core development team (solver expertise) |
| **Ubiquitous Language** | Simulation, time step, residual, convergence, DOF, mesh element, Taylor-Hood, Biot coefficient |

### 2. Visualization Context (Supporting Domain)

The **Visualization Context** handles rendering simulation results in the browser and exporting data for external tools.

| Aspect | Details |
|--------|---------|
| **Responsibility** | 3D field rendering, time series visualization, Pareto front display, data export |
| **Key Aggregates** | RenderScene, TimeSeriesView, ExportJob |
| **Technology** | React, Three.js, D3.js, WebSocket client |
| **Ubiquitous Language** | Scene, viewport, color map, isosurface, slice, animation frame, Pareto front |

### 3. Analytics Context (Supporting Domain)

The **Analytics Context** provides post-processing, statistical analysis, optimization, and ML pipeline capabilities.

| Aspect | Details |
|--------|---------|
| **Responsibility** | Sensitivity analysis (Sobol), multi-objective optimization, time series forecasting, surrogate training orchestration, benchmark validation |
| **Key Aggregates** | SensitivityAnalysis, Optimization, TrainingPipeline |
| **Technology** | SALib, Optuna, DEAP, BoTorch, Dagster, MLflow, DVC |
| **Ubiquitous Language** | Sobol index, Pareto front, hypervolume, trial, epoch, validation loss |

### 4. User Management Context (Generic Subdomain)

The **User Management Context** handles authentication, authorization, and user profile management. It is a generic subdomain with minimal custom logic.

| Aspect | Details |
|--------|---------|
| **Responsibility** | Authentication (OAuth2/OIDC via Keycloak), RBAC authorization, user profiles, audit logging, API key management |
| **Key Aggregates** | User, Role, APIKey |
| **Technology** | Keycloak, JWT, ORCID OAuth2 |
| **Ubiquitous Language** | User, role, permission, token, session, realm |
| **Simplification** | This context uses a simplified architecture (no full hexagonal) due to its generic nature |

### 5. Shared Kernel

The **Shared Kernel** contains domain concepts shared across all bounded contexts. Changes to the shared kernel require coordination between all teams.

| Shared Element | Description |
|---------------|-------------|
| Domain Events | Event envelope structure (event_id, aggregate_id, occurred_at, payload, metadata) |
| Value Objects | Pressure, Displacement, Permeability, YoungModulus (validated, immutable) |
| Common DTOs | PaginatedResponse, ErrorResponse, HealthStatus |
| Error Types | DomainError, ValidationError, NotFoundError |
| Constants | Physical constants, unit conversion factors |

---

## Integration Patterns

### Simulation <-> Visualization: Published Language

```mermaid
flowchart LR
    subgraph Simulation
        FEM[FEniCSx Solver]
        FNO[FNO Surrogate]
    end

    subgraph PublishedLanguage["Published Language"]
        XDMF[XDMF/HDF5<br/>Standard Format]
        WS[WebSocket<br/>Progress Stream]
        REST[REST API<br/>Result Endpoints]
    end

    subgraph Visualization
        ThreeJS[Three.js Renderer]
        Charts[D3.js Charts]
        Export[Export Service]
    end

    FEM -->|write| XDMF
    FNO -->|write| XDMF
    FEM -->|stream| WS
    XDMF -->|read| ThreeJS
    XDMF -->|read| Export
    WS -->|subscribe| ThreeJS
    REST -->|query| Charts
```

**Pattern**: Published Language

The Simulation context publishes results in a well-defined, standardized format (XDMF/HDF5) that the Visualization context consumes. The published language is:

- **XDMF**: XML metadata describing the spatial and temporal structure of the simulation output
- **HDF5**: Binary data containers for field values (displacement, pressure)
- **WebSocket protocol**: JSON messages for real-time progress (defined in ADR-004)
- **REST response schemas**: Pydantic models for simulation metadata and field data

The Visualization context has no influence over the format -- it conforms to whatever the Simulation context publishes. However, since the format is a well-known scientific standard (XDMF), both contexts benefit from the stability of the published language.

### Simulation <-> Analytics: Conformist

```mermaid
flowchart LR
    subgraph Simulation
        SimDB[(Simulation<br/>Repository)]
        Events[Domain Events]
    end

    subgraph Analytics
        SA[Sensitivity<br/>Analysis]
        Opt[Optimization]
        ML[ML Pipeline]
    end

    SimDB -->|read simulation data<br/>in Simulation's format| SA
    SimDB -->|read simulation data<br/>in Simulation's format| Opt
    Events -->|subscribe to<br/>SimulationCompleted| ML

    style Analytics fill:#ffe0b2
```

**Pattern**: Conformist

The Analytics context conforms to the Simulation context's data model. When reading simulation results for sensitivity analysis or optimization, Analytics uses the Simulation context's DTOs and data formats directly, without translation.

**Rationale**: The Analytics context exists to analyze simulation data. Introducing a translation layer would add complexity without meaningful benefit, since the core data model (simulation parameters, field results) is the same in both contexts.

**Risk mitigation**: If the Simulation context changes its data model, Analytics must update accordingly. This coupling is acceptable because both contexts are maintained by the same team and the data model is stable (governed by physics).

### Analytics -> User Management: Anti-Corruption Layer (ACL)

```mermaid
flowchart LR
    subgraph Analytics
        AnalService[Analytics Service]
        ACL[Anti-Corruption<br/>Layer]
    end

    subgraph UserManagement
        Keycloak[Keycloak API]
        UserDB[(User DB)]
    end

    AnalService -->|request user info| ACL
    ACL -->|translate to<br/>Analytics' User model| AnalService
    ACL -->|call Keycloak API<br/>get user details| Keycloak

    style ACL fill:#c8e6c9
```

**Pattern**: Anti-Corruption Layer

The Analytics context needs minimal user information (user ID, display name) for audit and attribution purposes. It does not need to understand Keycloak's complex realm/client/role model. The ACL translates Keycloak's user representation into a simplified `AnalyticsUser` value object.

```python
# Analytics context's simplified user model
@dataclass(frozen=True)
class AnalyticsUser:
    user_id: str
    display_name: str

# ACL translates from Keycloak's JWT claims
class UserInfoACL:
    def from_jwt_claims(self, claims: dict) -> AnalyticsUser:
        return AnalyticsUser(
            user_id=claims["sub"],
            display_name=claims.get("preferred_username", claims["sub"]),
        )
```

### User Management -> All Contexts: Open Host Service

```mermaid
flowchart TB
    subgraph UserManagement["User Management (Open Host Service)"]
        Keycloak[Keycloak<br/>OIDC Provider]
        JWKS[JWKS Endpoint<br/>/.well-known/jwks.json]
        TokenEndpoint[Token Endpoint<br/>/protocol/openid-connect/token]
    end

    subgraph Consumers["All Other Contexts"]
        API[FastAPI Backend<br/>JWT Validation]
        Frontend[React Frontend<br/>Auth Code + PKCE]
        Workers[Celery Workers<br/>Service Account JWT]
        Grafana[Grafana<br/>OAuth2 SSO]
    end

    Keycloak -->|issue JWT| TokenEndpoint
    TokenEndpoint -->|JWT| Frontend
    TokenEndpoint -->|JWT| Workers
    JWKS -->|public keys| API
    API -->|validate JWT| Keycloak
    Frontend -->|OIDC flow| Keycloak
    Grafana -->|OAuth2 flow| Keycloak
```

**Pattern**: Open Host Service

User Management exposes a standard protocol (OAuth2/OIDC) via Keycloak that all other contexts consume uniformly. The Open Host Service provides:

- **OIDC Discovery**: `/.well-known/openid-configuration` for automatic client configuration
- **JWKS**: Public keys for JWT validation without calling Keycloak on every request
- **Token endpoint**: JWT issuance via authorization code (frontend) or client credentials (service-to-service)
- **UserInfo endpoint**: Standard OIDC claims for user profile information

---

## Context Map Diagram (Strategic View)

```mermaid
graph LR
    subgraph Core["Core Domain"]
        SIM["Simulation<br/>(Core)"]
    end

    subgraph Supporting["Supporting Domains"]
        VIZ["Visualization<br/>(Supporting)"]
        ANA["Analytics<br/>(Supporting)"]
    end

    subgraph Generic["Generic Subdomain"]
        USR["User Management<br/>(Generic)"]
    end

    SIM -->|PL: XDMF/HDF5| VIZ
    SIM -->|CF| ANA
    ANA -->|ACL| USR
    ANA -.->|Domain Events| SIM

    USR -->|OHS: JWT/OIDC| SIM
    USR -->|OHS: JWT/OIDC| VIZ
    USR -->|OHS: JWT/OIDC| ANA

    classDef core fill:#bbdefb,stroke:#1565c0,stroke-width:2px
    classDef supporting fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
    classDef generic fill:#fff9c4,stroke:#f9a825,stroke-width:2px

    class SIM core
    class VIZ,ANA supporting
    class USR generic
```

**Legend:**
- **PL** = Published Language
- **CF** = Conformist
- **ACL** = Anti-Corruption Layer
- **OHS** = Open Host Service

---

## Integration Topology Summary

| Upstream | Downstream | Pattern | Protocol | Data Format |
|----------|------------|---------|----------|-------------|
| Simulation | Visualization | Published Language | REST + WebSocket | XDMF/HDF5, JSON |
| Simulation | Analytics | Conformist | REST + Events | Simulation DTOs, Domain Events |
| User Management | Simulation | Open Host Service | JWT/OIDC | JWT claims |
| User Management | Visualization | Open Host Service | JWT/OIDC | JWT claims |
| User Management | Analytics | Open Host Service | JWT/OIDC | JWT claims |
| Analytics | User Management | Anti-Corruption Layer | REST (Keycloak API) | Translated AnalyticsUser |
| Analytics | Simulation | Domain Events | Redis (Celery) | SurrogateDeployed, ParetoFrontUpdated |

---

## References

- Eric Evans, "Domain-Driven Design: Tackling Complexity in the Heart of Software" (2003)
- Vaughn Vernon, "Implementing Domain-Driven Design" (2013) -- Chapter 13: Context Maps
- ADR-001: Hexagonal Architecture
- ADR-007: Domain Events and Event Store
- ADR-008: Keycloak Authentication
