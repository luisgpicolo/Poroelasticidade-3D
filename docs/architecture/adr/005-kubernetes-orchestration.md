# ADR 005: Kubernetes for Container Orchestration

## Status

**Accepted** - 2024-02-20

## Context

The Poroelasticidade-3D platform consists of multiple services (API, simulation workers, surrogate workers, PostgreSQL, Redis, RabbitMQ, MinIO, monitoring stack) that must be orchestrated in production. The platform has specific orchestration requirements:

- **Heterogeneous workloads**: Simulation workers need high CPU/memory, surrogate workers need GPU access, the API needs horizontal scaling.
- **Auto-scaling**: Simulation worker count should scale based on queue depth (RabbitMQ pending messages).
- **Resource isolation**: FEM solvers consume significant memory (8+ GB per simulation); resource limits must prevent OOM situations from cascading.
- **Zero-downtime deployments**: API updates should not interrupt running simulations.
- **Multi-environment**: Development, staging, and production environments with consistent configurations.
- **GPU scheduling**: NVIDIA GPU allocation for ML inference and training workers.

Docker Compose (ADR: existing docker-compose-guide) serves local development well but lacks production-grade orchestration capabilities.

## Decision

We adopt **Kubernetes (K8s)** as the container orchestration platform for staging and production environments, using **Helm charts** for templated deployments and **plain manifests** as a reference baseline.

### Deployment Architecture

```
                    +---------------------------+
                    |    Ingress Controller      |
                    |    (NGINX / ALB)           |
                    +-----------+---------------+
                                |
                    +-----------v---------------+
                    |    Frontend Deployment     |
                    |    (React, 2+ replicas)    |
                    +---------------------------+
                                |
                    +-----------v---------------+
                    |    Backend Deployment      |
                    |    (FastAPI, 3+ replicas)  |
                    |    + WebSocket support     |
                    +-----------+---------------+
                                |
              +-----------------+------------------+
              |                 |                   |
    +---------v------+  +------v--------+  +-------v-------+
    | Simulation     |  | Surrogate     |  | Celery Beat   |
    | Worker Deploy  |  | Worker Deploy |  | (CronJob)     |
    | (CPU-bound)    |  | (GPU-bound)   |  +---------------+
    | HPA: queue     |  | HPA: queue    |
    | depth          |  | depth         |
    +----------------+  +---------------+
              |                 |
    +---------v-----------------v------------------+
    |              StatefulSets                      |
    |  +----------+ +-------+ +----------+ +------+ |
    |  |PostgreSQL| | Redis | | RabbitMQ | | MinIO| |
    |  |  (PVC)   | | (PVC) | |  (PVC)   | | (PVC)| |
    |  +----------+ +-------+ +----------+ +------+ |
    +------------------------------------------------+
```

### Key Configuration Decisions

1. **Namespaces**: `poroelasticidade-prod`, `poroelasticidade-staging`, `poroelasticidade-monitoring`
2. **HPA (Horizontal Pod Autoscaler)**: Backend scales on CPU utilization (target 70%); workers scale on custom metrics (RabbitMQ queue depth via KEDA or Prometheus Adapter).
3. **Resource Limits**:
   - API pods: 500m CPU, 512Mi memory (request) / 1 CPU, 1Gi memory (limit)
   - Simulation workers: 4 CPU, 8Gi memory (request) / 8 CPU, 16Gi memory (limit)
   - Surrogate workers: 2 CPU, 4Gi memory + 1 NVIDIA GPU
4. **StatefulSets**: PostgreSQL, Redis, RabbitMQ, and MinIO use StatefulSets with PersistentVolumeClaims (gp3 EBS on AWS).
5. **Network Policies**: Default deny with explicit allow rules between services.
6. **Secrets Management**: Kubernetes Secrets encrypted at rest, with external-secrets-operator for AWS Secrets Manager integration.

### Helm Chart Structure

```
infra/kubernetes/helm/poroelasticidade-3d/
  Chart.yaml
  values.yaml
  values-staging.yaml
  values-production.yaml
  templates/
    backend-deployment.yaml
    backend-service.yaml
    frontend-deployment.yaml
    frontend-service.yaml
    worker-deployment.yaml
    hpa.yaml
    ingress.yaml
    configmap.yaml
    secrets.yaml
    networkpolicy.yaml
    postgres-statefulset.yaml
    redis-deployment.yaml
    minio-statefulset.yaml
    monitoring/
      prometheus-deployment.yaml
      grafana-deployment.yaml
      loki-deployment.yaml
      tempo-deployment.yaml
      otel-collector-deployment.yaml
      servicemonitor.yaml
```

## Alternatives Considered

### Docker Swarm

- **Pros**: Simpler than Kubernetes, built into Docker, easier learning curve, good for small-to-medium deployments.
- **Cons**: Limited ecosystem (no Helm equivalent), no native GPU scheduling, weaker auto-scaling (no KEDA equivalent), smaller community and declining adoption, no custom resource definitions.
- **Verdict**: Rejected. The platform's need for GPU scheduling, custom metric-based autoscaling, and the rich K8s ecosystem (KEDA, Prometheus Operator, cert-manager) justify the additional complexity.

### AWS ECS (Elastic Container Service)

- **Pros**: Fully managed by AWS, deep integration with AWS services (ALB, CloudWatch, Secrets Manager), simpler operational burden.
- **Cons**: AWS vendor lock-in, no local development equivalent (unlike Minikube/k3s for K8s), limited community tooling compared to K8s, custom metrics autoscaling is less flexible.
- **Verdict**: Rejected. While ECS reduces operational burden, the platform benefits from K8s portability (can run on AWS EKS, GKE, Azure AKS, or on-premises) and the richer ecosystem.

### Nomad (HashiCorp)

- **Pros**: Simpler architecture than K8s, supports non-container workloads, HashiCorp ecosystem integration (Vault, Consul).
- **Cons**: Smaller community, fewer integrations for scientific computing, no native GPU scheduling, limited monitoring ecosystem.
- **Verdict**: Rejected. K8s community size and ecosystem maturity outweigh Nomad's simplicity advantages for this project.

## Consequences

### Positive

- **Auto-scaling**: Workers scale automatically based on simulation queue depth, optimizing resource utilization and cost.
- **GPU scheduling**: NVIDIA device plugin enables transparent GPU allocation for ML workers.
- **Rolling updates**: Zero-downtime deployments for the API; running simulations are not interrupted.
- **Ecosystem**: Prometheus Operator, cert-manager, KEDA, external-secrets-operator, and hundreds of Helm charts available.
- **Portability**: Same manifests work on AWS EKS, GKE, AKS, or local k3s/Minikube for development.
- **Resource isolation**: Pod resource limits and network policies prevent noisy-neighbor issues.

### Negative

- **Operational complexity**: Kubernetes has a steep learning curve; cluster management, upgrades, and debugging require specialized knowledge.
- **Infrastructure cost**: EKS control plane ($0.10/hr) + worker nodes add baseline costs even with minimal workloads.
- **Local development gap**: Docker Compose remains the local development tool; parity with K8s production requires additional tooling (Skaffold, Tilt, or Telepresence).
- **Stateful service management**: Running PostgreSQL and RabbitMQ on K8s adds operational risk compared to managed services (RDS, Amazon MQ). For production, managed services are recommended.

## References

- Kubernetes documentation: https://kubernetes.io/docs/
- KEDA (Kubernetes Event-Driven Autoscaling): https://keda.sh/
- NVIDIA GPU Operator for Kubernetes: https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/
- Helm documentation: https://helm.sh/docs/
