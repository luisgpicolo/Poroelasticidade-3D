# Poroelasticidade-3D — Terraform Variables

# ============================================================
# GENERAL
# ============================================================
variable "aws_region" {
  description = "AWS region for all resources"
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Deployment environment (development, staging, production)"
  type        = string
  default     = "development"

  validation {
    condition     = contains(["development", "staging", "production"], var.environment)
    error_message = "Environment must be one of: development, staging, production."
  }
}

variable "ecr_repository_url" {
  description = "ECR repository URL for container images"
  type        = string
}

# ============================================================
# ECS — BACKEND
# ============================================================
variable "backend_cpu" {
  description = "CPU units for backend task (1024 = 1 vCPU)"
  type        = number
  default     = 512
}

variable "backend_memory" {
  description = "Memory (MiB) for backend task"
  type        = number
  default     = 1024
}

variable "backend_desired_count" {
  description = "Number of backend task instances"
  type        = number
  default     = 2
}

# ============================================================
# ECS — WORKER
# ============================================================
variable "worker_cpu" {
  description = "CPU units for worker task (1024 = 1 vCPU)"
  type        = number
  default     = 2048
}

variable "worker_memory" {
  description = "Memory (MiB) for worker task"
  type        = number
  default     = 4096
}

variable "worker_desired_count" {
  description = "Number of Celery worker task instances"
  type        = number
  default     = 2
}

# ============================================================
# RDS POSTGRESQL
# ============================================================
variable "db_instance_class" {
  description = "RDS instance class"
  type        = string
  default     = "db.t3.medium"
}

variable "db_engine_version" {
  description = "PostgreSQL engine version"
  type        = string
  default     = "16.2"
}

variable "db_allocated_storage" {
  description = "Initial allocated storage in GB"
  type        = number
  default     = 20
}

variable "db_max_allocated_storage" {
  description = "Maximum autoscaling storage in GB"
  type        = number
  default     = 100
}

variable "db_name" {
  description = "Name of the PostgreSQL database"
  type        = string
  default     = "poroelastic"
}

variable "db_username" {
  description = "Master database username"
  type        = string
  default     = "poro3d_admin"
  sensitive   = true
}

variable "db_password" {
  description = "Master database password"
  type        = string
  sensitive   = true
}

# ============================================================
# ELASTICACHE REDIS
# ============================================================
variable "redis_node_type" {
  description = "ElastiCache node type"
  type        = string
  default     = "cache.t3.small"
}

# ============================================================
# DOMAIN & CERTIFICATES
# ============================================================
variable "domain_name" {
  description = "Domain name for the application (e.g., poro3d.example.com)"
  type        = string
}

variable "acm_certificate_arn" {
  description = "ARN of the ACM certificate for HTTPS (must be in us-east-1 for CloudFront)"
  type        = string
}

# ============================================================
# SECRETS
# ============================================================
variable "jwt_signing_key" {
  description = "JWT signing key for authentication"
  type        = string
  sensitive   = true
}

variable "minio_access_key" {
  description = "MinIO access key"
  type        = string
  sensitive   = true
}

variable "minio_secret_key" {
  description = "MinIO secret key"
  type        = string
  sensitive   = true
}

variable "secrets_rotation_lambda_arn" {
  description = "ARN of the Lambda function for Secrets Manager rotation"
  type        = string
  default     = ""
}
