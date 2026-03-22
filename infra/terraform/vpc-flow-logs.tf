# Poroelasticidade-3D — VPC Flow Logs
# Flow logs published to CloudWatch Logs

# ============================================================
# CLOUDWATCH LOG GROUP FOR FLOW LOGS
# ============================================================
resource "aws_cloudwatch_log_group" "vpc_flow_logs" {
  name              = "/vpc/poro3d-${var.environment}-flow-logs"
  retention_in_days = var.environment == "production" ? 90 : 30

  tags = {
    Name = "poro3d-${var.environment}-vpc-flow-logs"
  }
}

# ============================================================
# IAM ROLE FOR FLOW LOG PUBLISHING
# ============================================================
resource "aws_iam_role" "vpc_flow_logs" {
  name = "poro3d-${var.environment}-vpc-flow-logs"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "vpc-flow-logs.amazonaws.com"
        }
      }
    ]
  })

  tags = {
    Name = "poro3d-${var.environment}-vpc-flow-logs-role"
  }
}

resource "aws_iam_role_policy" "vpc_flow_logs" {
  name = "poro3d-${var.environment}-vpc-flow-logs-publish"
  role = aws_iam_role.vpc_flow_logs.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
          "logs:DescribeLogGroups",
          "logs:DescribeLogStreams"
        ]
        Resource = "${aws_cloudwatch_log_group.vpc_flow_logs.arn}:*"
      }
    ]
  })
}

# ============================================================
# VPC FLOW LOG
# ============================================================
resource "aws_flow_log" "main" {
  vpc_id                   = module.vpc.vpc_id
  traffic_type             = "ALL"
  log_destination          = aws_cloudwatch_log_group.vpc_flow_logs.arn
  log_destination_type     = "cloud-watch-logs"
  iam_role_arn             = aws_iam_role.vpc_flow_logs.arn
  max_aggregation_interval = 60

  tags = {
    Name = "poro3d-${var.environment}-vpc-flow-log"
  }
}
