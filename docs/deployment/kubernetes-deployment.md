# Kubernetes Deployment Guide

## Overview

This guide provides step-by-step instructions for deploying the Poroelasticidade-3D platform on Kubernetes. Both plain manifests and Helm chart approaches are documented.

---

## Prerequisites

| Tool | Version | Purpose |
|------|---------|---------|
| `kubectl` | 1.28+ | Kubernetes CLI |
| `helm` | 3.13+ | Package manager for K8s |
| `docker` | 24.0+ | Container image building |
| Kubernetes cluster | 1.28+ | EKS, GKE, AKS, or k3s |
| NVIDIA GPU Operator | (optional) | GPU scheduling for ML workers |

### Cluster Requirements

| Node Group | Instances | Specs | Purpose |
|-----------|-----------|-------|---------|
| Application | 2-3 | 4 vCPU, 8 GB RAM | API, Frontend, Keycloak |
| Workers (CPU) | 2-5 (auto-scaled) | 8 vCPU, 16 GB RAM | FEM simulation workers |
| Workers (GPU) | 1-2 (auto-scaled) | 4 vCPU, 16 GB RAM, 1x T4/A10G | ML surrogate workers |
| Data | 3 | 4 vCPU, 16 GB RAM, 100 GB SSD | PostgreSQL, Redis, RabbitMQ, MinIO |

---

## Option A: Deployment via Helm Chart

### 1. Add Helm Repository Dependencies

```bash
# Add required Helm repositories
helm repo add bitnami https://charts.bitnami.com/bitnami
helm repo add grafana https://grafana.github.io/helm-charts
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
```

### 2. Create Namespace

```bash
kubectl create namespace poroelasticidade-prod
kubectl create namespace poroelasticidade-monitoring
```

### 3. Create Secrets

```bash
# Create application secrets
kubectl create secret generic poro3d-secrets \
  --namespace poroelasticidade-prod \
  --from-literal=postgres-password=$(openssl rand -base64 32) \
  --from-literal=redis-password=$(openssl rand -base64 32) \
  --from-literal=rabbitmq-password=$(openssl rand -base64 32) \
  --from-literal=minio-secret-key=$(openssl rand -base64 32) \
  --from-literal=jwt-secret=$(openssl rand -base64 64)
```

### 4. Build and Push Container Images

```bash
# Set your container registry
export REGISTRY=your-registry.example.com/poroelasticidade

# Build images
docker build -t $REGISTRY/api:latest -f Dockerfile --target production .
docker build -t $REGISTRY/simulation-worker:latest -f Dockerfile.fenicsx .
docker build -t $REGISTRY/surrogate-worker:latest -f Dockerfile.ml .
docker build -t $REGISTRY/frontend:latest -f frontend/Dockerfile --target production frontend/

# Push images
docker push $REGISTRY/api:latest
docker push $REGISTRY/simulation-worker:latest
docker push $REGISTRY/surrogate-worker:latest
docker push $REGISTRY/frontend:latest
```

### 5. Install with Helm

```bash
# Install the application
helm install poroelasticidade \
  infra/kubernetes/helm/poroelasticidade-3d \
  --namespace poroelasticidade-prod \
  --values infra/kubernetes/helm/poroelasticidade-3d/values-production.yaml \
  --set image.registry=$REGISTRY \
  --set image.tag=latest \
  --set ingress.host=poro3d.example.com \
  --set ingress.tls.enabled=true

# Verify deployment
kubectl get pods -n poroelasticidade-prod -w
```

### 6. Upgrade

```bash
# Upgrade with new values
helm upgrade poroelasticidade \
  infra/kubernetes/helm/poroelasticidade-3d \
  --namespace poroelasticidade-prod \
  --values infra/kubernetes/helm/poroelasticidade-3d/values-production.yaml \
  --set image.tag=v1.2.0
```

---

## Option B: Deployment via Plain Manifests

### 1. Create Namespace and Core Resources

```bash
kubectl apply -f infra/kubernetes/manifests/namespace.yaml
kubectl apply -f infra/kubernetes/manifests/secrets.yaml
kubectl apply -f infra/kubernetes/manifests/configmap.yaml
kubectl apply -f infra/kubernetes/manifests/networkpolicy.yaml
```

### 2. Deploy Data Stores

```bash
# PostgreSQL
kubectl apply -f infra/kubernetes/manifests/postgres-statefulset.yaml
kubectl apply -f infra/kubernetes/manifests/postgres-service.yaml

# Redis
kubectl apply -f infra/kubernetes/manifests/redis-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/redis-service.yaml

# MinIO
kubectl apply -f infra/kubernetes/manifests/minio-statefulset.yaml
kubectl apply -f infra/kubernetes/manifests/minio-service.yaml

# Wait for data stores to be ready
kubectl wait --for=condition=ready pod -l app=postgres -n poroelasticidade --timeout=120s
kubectl wait --for=condition=ready pod -l app=redis -n poroelasticidade --timeout=60s
```

### 3. Deploy Application

```bash
# Backend API
kubectl apply -f infra/kubernetes/manifests/backend-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/backend-service.yaml

# Frontend
kubectl apply -f infra/kubernetes/manifests/frontend-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/frontend-service.yaml

# Workers
kubectl apply -f infra/kubernetes/manifests/worker-deployment.yaml

# Ingress
kubectl apply -f infra/kubernetes/manifests/ingress.yaml

# HPA (Horizontal Pod Autoscaler)
kubectl apply -f infra/kubernetes/manifests/hpa.yaml
```

### 4. Deploy Monitoring

```bash
kubectl apply -f infra/kubernetes/manifests/monitoring/prometheus-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/monitoring/grafana-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/monitoring/loki-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/monitoring/tempo-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/monitoring/otel-collector-deployment.yaml
kubectl apply -f infra/kubernetes/manifests/monitoring/servicemonitor.yaml
```

---

## Post-Deployment Verification

### Health Checks

```bash
# Check all pods are running
kubectl get pods -n poroelasticidade-prod

# Check API health
kubectl port-forward svc/api 8000:8000 -n poroelasticidade-prod &
curl http://localhost:8000/api/v1/health

# Check ingress
kubectl get ingress -n poroelasticidade-prod
```

### Run Database Migrations

```bash
kubectl exec -it deploy/api -n poroelasticidade-prod -- alembic upgrade head
```

### Verify Worker Connectivity

```bash
# Check simulation worker logs
kubectl logs -f deploy/simulation-worker -n poroelasticidade-prod --tail=50

# Check surrogate worker logs
kubectl logs -f deploy/surrogate-worker -n poroelasticidade-prod --tail=50
```

---

## Scaling

### Manual Scaling

```bash
# Scale simulation workers
kubectl scale deployment simulation-worker --replicas=5 -n poroelasticidade-prod

# Scale API replicas
kubectl scale deployment api --replicas=5 -n poroelasticidade-prod
```

### Auto-Scaling Configuration

The HPA manifest (`hpa.yaml`) configures auto-scaling:

| Deployment | Min | Max | Metric | Target |
|-----------|-----|-----|--------|--------|
| `api` | 2 | 10 | CPU utilization | 70% |
| `simulation-worker` | 1 | 10 | RabbitMQ queue depth | 5 messages |
| `surrogate-worker` | 1 | 4 | RabbitMQ queue depth | 10 messages |

For queue-based scaling, install KEDA:

```bash
helm install keda kedacore/keda --namespace keda --create-namespace

# Apply KEDA ScaledObject for workers
kubectl apply -f infra/kubernetes/manifests/keda-scaled-objects.yaml
```

---

## Troubleshooting

| Issue | Diagnosis | Resolution |
|-------|-----------|------------|
| Pods in `CrashLoopBackOff` | `kubectl logs <pod> --previous` | Check environment variables, database connectivity |
| Simulation worker OOM | `kubectl describe pod <pod>` | Increase memory limits or reduce mesh size |
| WebSocket connections dropping | Check ingress timeout settings | Set `nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"` |
| GPU not detected | `kubectl describe node <gpu-node>` | Verify NVIDIA device plugin is installed |
| PVC pending | `kubectl describe pvc <pvc>` | Check StorageClass availability |

---

## References

- Kubernetes manifests: `infra/kubernetes/manifests/`
- Helm chart: `infra/kubernetes/helm/poroelasticidade-3d/`
- ADR-005: Kubernetes Orchestration
