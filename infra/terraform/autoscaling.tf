# Poroelasticidade-3D — ECS Auto Scaling
# Backend CPU-based scaling and Worker custom metric scaling

# ============================================================
# AUTO SCALING — BACKEND (CPU-based, min 2, max 10)
# ============================================================
resource "aws_appautoscaling_target" "backend" {
  max_capacity       = 10
  min_capacity       = 2
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.backend.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}

resource "aws_appautoscaling_policy" "backend_cpu" {
  name               = "poro3d-${var.environment}-backend-cpu-scaling"
  policy_type        = "TargetTrackingScaling"
  resource_id        = aws_appautoscaling_target.backend.resource_id
  scalable_dimension = aws_appautoscaling_target.backend.scalable_dimension
  service_namespace  = aws_appautoscaling_target.backend.service_namespace

  target_tracking_scaling_policy_configuration {
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }

    target_value       = 70.0
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
  }
}

# ============================================================
# AUTO SCALING — WORKER (Custom metric: Celery queue length)
# ============================================================
resource "aws_appautoscaling_target" "worker" {
  max_capacity       = 20
  min_capacity       = 1
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.worker.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}

# Step scaling policy for worker based on Celery queue depth
resource "aws_appautoscaling_policy" "worker_queue_scale_out" {
  name               = "poro3d-${var.environment}-worker-queue-scale-out"
  policy_type        = "StepScaling"
  resource_id        = aws_appautoscaling_target.worker.resource_id
  scalable_dimension = aws_appautoscaling_target.worker.scalable_dimension
  service_namespace  = aws_appautoscaling_target.worker.service_namespace

  step_scaling_policy_configuration {
    adjustment_type         = "ChangeInCapacity"
    cooldown                = 60
    metric_aggregation_type = "Average"

    step_adjustment {
      metric_interval_lower_bound = 0
      metric_interval_upper_bound = 50
      scaling_adjustment          = 2
    }

    step_adjustment {
      metric_interval_lower_bound = 50
      metric_interval_upper_bound = 200
      scaling_adjustment          = 5
    }

    step_adjustment {
      metric_interval_lower_bound = 200
      scaling_adjustment          = 10
    }
  }
}

resource "aws_appautoscaling_policy" "worker_queue_scale_in" {
  name               = "poro3d-${var.environment}-worker-queue-scale-in"
  policy_type        = "StepScaling"
  resource_id        = aws_appautoscaling_target.worker.resource_id
  scalable_dimension = aws_appautoscaling_target.worker.scalable_dimension
  service_namespace  = aws_appautoscaling_target.worker.service_namespace

  step_scaling_policy_configuration {
    adjustment_type         = "ChangeInCapacity"
    cooldown                = 300
    metric_aggregation_type = "Average"

    step_adjustment {
      metric_interval_upper_bound = 0
      scaling_adjustment          = -1
    }
  }
}

# CloudWatch alarm for Celery queue length — scale out
resource "aws_cloudwatch_metric_alarm" "celery_queue_high" {
  alarm_name          = "poro3d-${var.environment}-celery-queue-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "CeleryQueueLength"
  namespace           = "Poro3D/${var.environment}"
  period              = 60
  statistic           = "Average"
  threshold           = 10
  alarm_description   = "Celery queue length is high, scale out workers"

  alarm_actions = [aws_appautoscaling_policy.worker_queue_scale_out.arn]

  dimensions = {
    ClusterName = aws_ecs_cluster.main.name
    ServiceName = aws_ecs_service.worker.name
  }

  tags = {
    Name = "poro3d-${var.environment}-celery-queue-high"
  }
}

# CloudWatch alarm for Celery queue length — scale in
resource "aws_cloudwatch_metric_alarm" "celery_queue_low" {
  alarm_name          = "poro3d-${var.environment}-celery-queue-low"
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 5
  metric_name         = "CeleryQueueLength"
  namespace           = "Poro3D/${var.environment}"
  period              = 60
  statistic           = "Average"
  threshold           = 5
  alarm_description   = "Celery queue length is low, scale in workers"

  alarm_actions = [aws_appautoscaling_policy.worker_queue_scale_in.arn]

  dimensions = {
    ClusterName = aws_ecs_cluster.main.name
    ServiceName = aws_ecs_service.worker.name
  }

  tags = {
    Name = "poro3d-${var.environment}-celery-queue-low"
  }
}
