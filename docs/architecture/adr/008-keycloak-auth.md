# ADR 008: Keycloak for Authentication and Authorization (OAuth2/OIDC)

## Status

**Accepted** - 2024-03-15

## Context

The Poroelasticidade-3D platform requires authentication and authorization for:

- **Researchers and engineers** accessing the web interface and API
- **Service-to-service communication** between microservices (API, workers, monitoring)
- **External integrations** with academic identity providers (ORCID, institutional SAML/LDAP)
- **Multi-tenancy support** for future shared deployments where multiple research groups use the same platform instance

The current implementation uses a basic JWT-based authentication built into the FastAPI backend (ADR-001 User Management context). This approach has limitations:

- Custom auth code requires maintenance and security auditing
- No support for OAuth2 authorization code flow (needed for frontend SPA)
- No built-in support for ORCID or institutional identity federation
- No centralized session management or single sign-on (SSO)
- Password storage and rotation must be handled manually
- No admin UI for user management

## Decision

We adopt **Keycloak** as the centralized Identity and Access Management (IAM) solution, replacing the custom JWT implementation for authentication while keeping application-level authorization (role-based access control) in the FastAPI backend.

### Architecture

```
+-------------------+     +------------------+     +------------------+
|   React Frontend  |     |   FastAPI API     |     |   Celery Workers |
|   (SPA)           |     |                  |     |                  |
+--------+----------+     +--------+---------+     +--------+---------+
         |                         |                         |
         | OIDC Auth Code Flow     | JWT Validation          | JWT Validation
         | + PKCE                  | (jose/jwcrypto)         | (jose/jwcrypto)
         |                         |                         |
+--------v-------------------------v-------------------------v---------+
|                          Keycloak                                     |
|                                                                       |
|  Realm: poroelasticidade-3d                                          |
|  +------------------+  +------------------+  +--------------------+  |
|  | Clients          |  | Identity Providers|  | Roles              |  |
|  | - frontend-spa   |  | - ORCID (OAuth2) |  | - researcher       |  |
|  | - api-backend    |  | - Institutional  |  | - engineer         |  |
|  | - worker-service |  |   SAML/LDAP      |  | - admin            |  |
|  +------------------+  +------------------+  | - service-account  |  |
|                                               +--------------------+  |
+-----------------------------------------------------------------------+
```

### Keycloak Configuration

#### Realm: `poroelasticidade-3d`

| Setting | Value |
|---------|-------|
| Token lifespan | Access: 15 min, Refresh: 30 days |
| Session idle timeout | 30 minutes |
| Login theme | Custom branded theme |
| Email verification | Required |
| MFA | Optional (TOTP) |

#### Clients

| Client | Type | Flow | Use Case |
|--------|------|------|----------|
| `frontend-spa` | Public | Authorization Code + PKCE | React SPA login |
| `api-backend` | Confidential | Client Credentials | Service-to-service |
| `worker-service` | Confidential | Client Credentials | Celery worker auth |
| `grafana` | Confidential | Authorization Code | Monitoring dashboard SSO |

#### Roles and Permissions

| Role | Permissions |
|------|-------------|
| `researcher` | Create/run simulations, view results, train surrogates |
| `engineer` | All researcher permissions + export results, run batch jobs |
| `admin` | All permissions + user management, system configuration |
| `service-account` | Inter-service communication, no UI access |

#### Identity Providers

| Provider | Protocol | Use Case |
|----------|----------|----------|
| ORCID | OAuth2 | Academic identity verification |
| Institutional LDAP | LDAP/SAML | University single sign-on |
| Google | OIDC | Convenience login for external collaborators |

### FastAPI Integration

```python
from fastapi import Depends, Security
from fastapi.security import OAuth2AuthorizationCodeBearer

oauth2_scheme = OAuth2AuthorizationCodeBearer(
    authorizationUrl="https://auth.poro3d.example.com/realms/poroelasticidade-3d/protocol/openid-connect/auth",
    tokenUrl="https://auth.poro3d.example.com/realms/poroelasticidade-3d/protocol/openid-connect/token",
)

async def get_current_user(token: str = Security(oauth2_scheme)) -> User:
    """Validate JWT from Keycloak and extract user claims."""
    payload = decode_jwt(token, keycloak_public_key)
    return User(
        id=payload["sub"],
        email=payload["email"],
        roles=payload["realm_access"]["roles"],
    )
```

### Deployment

Keycloak runs as a container in both Docker Compose (development) and Kubernetes (production):

- **Development**: Keycloak with H2 in-memory database, pre-configured realm exported as JSON (`infra/docker/keycloak/realm-export.json`)
- **Production**: Keycloak on Kubernetes with PostgreSQL backend (separate database from the application)

## Alternatives Considered

### Custom JWT Implementation (Status Quo)

- **Pros**: Full control, no additional service to deploy, simpler architecture.
- **Cons**: Must implement password hashing, token rotation, session management, MFA, identity federation, admin UI, and security patches. High security risk for custom auth code.
- **Verdict**: Rejected. The security responsibility and feature requirements exceed what a custom implementation can reasonably provide for an academic platform.

### Auth0

- **Pros**: Fully managed SaaS, excellent developer experience, rich documentation, built-in identity providers, adaptive MFA.
- **Cons**: SaaS pricing (free tier limited to 7,000 MAU), data sovereignty concerns (tokens and user data stored externally), vendor lock-in.
- **Verdict**: Rejected. Self-hosted infrastructure is preferred for an academic project. Auth0's free tier may be sufficient initially but creates dependency on external service.

### Authentik

- **Pros**: Modern UI, Python-based (aligns with stack), good OIDC support, open-source.
- **Cons**: Smaller community than Keycloak, less mature, fewer enterprise features, limited institutional SAML support.
- **Verdict**: Rejected. Keycloak's maturity, community size, and proven enterprise deployments provide more confidence for a thesis project.

### Ory (Kratos + Hydra)

- **Pros**: Cloud-native microservice architecture, headless (no UI lock-in), API-first design, excellent Go implementation.
- **Cons**: Requires deploying and integrating multiple services (Kratos for identity, Hydra for OAuth2, Oathkeeper for authorization), more complex than a single Keycloak deployment.
- **Verdict**: Rejected. While architecturally elegant, the operational complexity of multiple Ory services is not justified for the current project scope.

## Consequences

### Positive

- **Security**: Battle-tested IAM solution used by thousands of enterprises. Security patches and CVE responses are handled by the Keycloak community.
- **ORCID integration**: Native OAuth2 identity provider support enables academic identity verification without custom code.
- **SSO**: Single sign-on across the platform (frontend, Grafana, Flower, Dagit) with one Keycloak login.
- **Admin UI**: Keycloak Admin Console provides user management, role assignment, session monitoring, and event auditing without custom development.
- **Standards compliance**: Full OAuth2, OIDC, and SAML2 compliance. JWT tokens are industry-standard and interoperable.
- **MFA**: Built-in TOTP and WebAuthn support without custom development.

### Negative

- **Additional service**: Keycloak requires its own database (PostgreSQL), memory (512MB+ JVM), and monitoring. Adds infrastructure complexity.
- **JVM resource usage**: Keycloak runs on Quarkus (formerly WildFly); startup time and memory usage are higher than lightweight alternatives.
- **Configuration complexity**: Keycloak has hundreds of configuration options; initial setup requires careful realm/client/role configuration.
- **Version upgrades**: Keycloak major version upgrades occasionally require database migration and configuration changes.
- **Local development**: Developers must start Keycloak locally (via Docker Compose) even for API development. A bypass mode for local development is provided via environment variable.

## References

- Keycloak documentation: https://www.keycloak.org/documentation
- OAuth 2.0 for Browser-Based Apps (RFC 8252): PKCE requirement
- ORCID OAuth2 integration: https://info.orcid.org/documentation/api-tutorials/
- Keycloak realm export: `infra/docker/keycloak/realm-export.json`
