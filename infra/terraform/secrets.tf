# Poroelasticidade-3D — Secrets Manager
# Secrets for database credentials, JWT key, and MinIO access keys

# ============================================================
# DATABASE CREDENTIALS SECRET
# ============================================================
resource "aws_secretsmanager_secret" "db_credentials" {
  name        = "poro3d/${var.environment}/db-credentials"
  description = "Database credentials for Poroelasticidade-3D ${var.environment}"

  tags = {
    Name = "poro3d-${var.environment}-db-credentials"
  }
}

resource "aws_secretsmanager_secret_version" "db_credentials" {
  secret_id = aws_secretsmanager_secret.db_credentials.id

  secret_string = jsonencode({
    username = var.db_username
    password = var.db_password
    host     = aws_db_instance.main.address
    port     = aws_db_instance.main.port
    dbname   = var.db_name
    engine   = "postgresql"
  })
}

# Auto-rotation for database credentials
resource "aws_secretsmanager_secret_rotation" "db_credentials" {
  secret_id           = aws_secretsmanager_secret.db_credentials.id
  rotation_lambda_arn = var.secrets_rotation_lambda_arn

  rotation_rules {
    automatically_after_days = 30
  }
}

# ============================================================
# JWT SIGNING KEY SECRET
# ============================================================
resource "aws_secretsmanager_secret" "jwt_signing_key" {
  name        = "poro3d/${var.environment}/jwt-signing-key"
  description = "JWT signing key for Poroelasticidade-3D ${var.environment}"

  tags = {
    Name = "poro3d-${var.environment}-jwt-signing-key"
  }
}

resource "aws_secretsmanager_secret_version" "jwt_signing_key" {
  secret_id = aws_secretsmanager_secret.jwt_signing_key.id

  secret_string = jsonencode({
    signing_key = var.jwt_signing_key
  })
}

# ============================================================
# MINIO ACCESS KEYS SECRET
# ============================================================
resource "aws_secretsmanager_secret" "minio_access_keys" {
  name        = "poro3d/${var.environment}/minio-access-keys"
  description = "MinIO access keys for Poroelasticidade-3D ${var.environment}"

  tags = {
    Name = "poro3d-${var.environment}-minio-access-keys"
  }
}

resource "aws_secretsmanager_secret_version" "minio_access_keys" {
  secret_id = aws_secretsmanager_secret.minio_access_keys.id

  secret_string = jsonencode({
    access_key = var.minio_access_key
    secret_key = var.minio_secret_key
  })
}

# ============================================================
# IAM POLICY — ECS TASKS READ SECRETS
# ============================================================
resource "aws_iam_policy" "ecs_secrets_read" {
  name        = "poro3d-${var.environment}-ecs-secrets-read"
  description = "Allow ECS tasks to read Secrets Manager secrets"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "secretsmanager:GetSecretValue",
          "secretsmanager:DescribeSecret"
        ]
        Resource = [
          aws_secretsmanager_secret.db_credentials.arn,
          aws_secretsmanager_secret.jwt_signing_key.arn,
          aws_secretsmanager_secret.minio_access_keys.arn
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ecs_task_secrets" {
  role       = aws_iam_role.ecs_task.name
  policy_arn = aws_iam_policy.ecs_secrets_read.arn
}

resource "aws_iam_role_policy_attachment" "ecs_execution_secrets" {
  role       = aws_iam_role.ecs_execution.name
  policy_arn = aws_iam_policy.ecs_secrets_read.arn
}
