# AWS Deployment Guide

## Overview

This guide covers deploying the Poroelasticidade-3D platform on AWS using Terraform for infrastructure provisioning and EKS for container orchestration.

---

## Architecture Overview

```mermaid
graph TB
    subgraph AWS["AWS Cloud"]
        subgraph VPC["VPC (10.0.0.0/16)"]
            subgraph Public["Public Subnets (2 AZs)"]
                ALB[Application Load Balancer]
                NAT[NAT Gateway]
            end
            subgraph Private["Private Subnets (2 AZs)"]
                EKS[EKS Cluster]
                RDS[(RDS PostgreSQL<br/>Multi-AZ)]
                ElastiCache[(ElastiCache<br/>Redis)]
            end
        end
        CloudFront[CloudFront CDN]
        S3[(S3 Buckets)]
        Route53[Route 53]
        ACM[ACM Certificate]
        SecretsManager[Secrets Manager]
        WAF[WAF v2]
        ECR[ECR Registry]
    end

    Internet --> Route53
    Route53 --> CloudFront
    CloudFront --> ALB
    WAF --> ALB
    ALB --> EKS
    EKS --> RDS
    EKS --> ElastiCache
    EKS --> S3
    EKS --> SecretsManager
```

---

## Prerequisites

| Tool | Version | Purpose |
|------|---------|---------|
| `terraform` | 1.6+ | Infrastructure as code |
| `aws-cli` | 2.x | AWS CLI |
| `kubectl` | 1.28+ | Kubernetes CLI |
| `helm` | 3.13+ | K8s package manager |
| AWS Account | - | With admin access |

### Required AWS Permissions

The deploying user/role needs permissions for: EKS, EC2, VPC, RDS, ElastiCache, S3, CloudFront, Route 53, ACM, Secrets Manager, WAF, IAM.

---

## Step 1: Configure AWS Credentials

```bash
aws configure
# Or set environment variables
export AWS_ACCESS_KEY_ID=your-key
export AWS_SECRET_ACCESS_KEY=your-secret
export AWS_DEFAULT_REGION=us-east-1
```

---

## Step 2: Initialize Terraform

```bash
cd infra/terraform

# Create a terraform.tfvars file
cat > terraform.tfvars <<EOF
project_name    = "poroelasticidade-3d"
environment     = "production"
aws_region      = "us-east-1"
domain_name     = "poro3d.example.com"

# VPC
vpc_cidr = "10.0.0.0/16"

# EKS
eks_cluster_version = "1.29"
eks_node_groups = {
  application = {
    instance_types = ["t3.xlarge"]
    min_size       = 2
    max_size       = 5
    desired_size   = 3
  }
  simulation = {
    instance_types = ["c5.2xlarge"]
    min_size       = 1
    max_size       = 10
    desired_size   = 2
    labels = {
      workload = "simulation"
    }
    taints = [{
      key    = "workload"
      value  = "simulation"
      effect = "NO_SCHEDULE"
    }]
  }
  gpu = {
    instance_types = ["g4dn.xlarge"]
    min_size       = 0
    max_size       = 4
    desired_size   = 1
    ami_type       = "AL2_x86_64_GPU"
    labels = {
      workload = "ml"
    }
    taints = [{
      key    = "nvidia.com/gpu"
      value  = "true"
      effect = "NO_SCHEDULE"
    }]
  }
}

# RDS
rds_instance_class    = "db.r6g.large"
rds_allocated_storage = 100
rds_multi_az          = true

# ElastiCache
elasticache_node_type   = "cache.r6g.large"
elasticache_num_nodes   = 2

# S3
s3_buckets = ["meshes", "results", "ml-models", "dvc-storage"]
EOF

# Initialize Terraform
terraform init
```

---

## Step 3: Plan and Apply

```bash
# Review what will be created
terraform plan -out=tfplan

# Apply the plan
terraform apply tfplan
```

This creates:

| Resource | Details |
|----------|---------|
| VPC | 2 public + 2 private subnets, NAT Gateway, Internet Gateway |
| EKS Cluster | Control plane + 3 node groups (app, simulation, GPU) |
| RDS PostgreSQL | Multi-AZ, 16.x, encrypted, automated backups |
| ElastiCache Redis | Cluster mode, 2 nodes, encrypted in-transit |
| S3 Buckets | 4 buckets with versioning and lifecycle policies |
| CloudFront | CDN for frontend static assets |
| ALB | Application load balancer with WAF |
| Route 53 | DNS records for domain |
| ACM | SSL/TLS certificate (auto-validated via DNS) |
| Secrets Manager | Database passwords, API keys |
| WAF | Rate limiting, SQL injection protection, geo-blocking |

---

## Step 4: Configure kubectl

```bash
# Get kubeconfig
aws eks update-kubeconfig --region us-east-1 --name poroelasticidade-3d-production

# Verify connectivity
kubectl get nodes
```

---

## Step 5: Deploy Application to EKS

Follow the [Kubernetes Deployment Guide](kubernetes-deployment.md) for deploying the application onto the provisioned EKS cluster.

```bash
# Install NVIDIA device plugin (for GPU nodes)
kubectl apply -f https://raw.githubusercontent.com/NVIDIA/k8s-device-plugin/v0.14.0/nvidia-device-plugin.yml

# Install cert-manager
helm install cert-manager jetstack/cert-manager --namespace cert-manager --create-namespace --set installCRDs=true

# Install external-secrets-operator (for AWS Secrets Manager integration)
helm install external-secrets external-secrets/external-secrets --namespace external-secrets --create-namespace

# Deploy application via Helm
helm install poroelasticidade infra/kubernetes/helm/poroelasticidade-3d \
  --namespace poroelasticidade-prod --create-namespace \
  --values infra/kubernetes/helm/poroelasticidade-3d/values-production.yaml \
  --set ingress.host=poro3d.example.com \
  --set rds.endpoint=$(terraform output -raw rds_endpoint) \
  --set elasticache.endpoint=$(terraform output -raw elasticache_endpoint) \
  --set s3.region=us-east-1
```

---

## Step 6: Post-Deployment

### Verify DNS

```bash
# Check Route 53 record
dig poro3d.example.com

# Test HTTPS
curl https://poro3d.example.com/api/v1/health
```

### Configure Keycloak

```bash
# Port-forward to Keycloak admin console
kubectl port-forward svc/keycloak 8080:8080 -n poroelasticidade-prod

# Import realm configuration
# Navigate to http://localhost:8080/admin and import infra/docker/keycloak/realm-export.json
```

---

## Cost Estimation (Monthly)

| Service | Configuration | Estimated Cost |
|---------|--------------|----------------|
| EKS Control Plane | 1 cluster | $73 |
| EC2 (App nodes) | 3x t3.xlarge | $450 |
| EC2 (Sim workers) | 2x c5.2xlarge (avg) | $490 |
| EC2 (GPU workers) | 1x g4dn.xlarge (avg) | $380 |
| RDS PostgreSQL | db.r6g.large, Multi-AZ | $350 |
| ElastiCache | cache.r6g.large, 2 nodes | $290 |
| S3 | ~500 GB storage | $12 |
| CloudFront | ~100 GB transfer | $9 |
| ALB | 1 ALB | $25 |
| NAT Gateway | 1 NAT | $45 |
| Secrets Manager | ~10 secrets | $5 |
| **Total** | | **~$2,130/month** |

These costs can be reduced by using Spot Instances for simulation workers (up to 70% savings) and scaling GPU nodes to zero when not in use.

---

## Teardown

```bash
# Remove K8s resources first
helm uninstall poroelasticidade -n poroelasticidade-prod

# Destroy AWS infrastructure
cd infra/terraform
terraform destroy
```

**Warning**: This will delete all data including RDS databases and S3 buckets. Ensure backups are taken before destroying production infrastructure.

---

## References

- Terraform configuration: `infra/terraform/`
- ADR-005: Kubernetes Orchestration
- AWS EKS documentation: https://docs.aws.amazon.com/eks/
