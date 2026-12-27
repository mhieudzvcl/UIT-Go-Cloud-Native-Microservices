/**
 * Observability, Chaos Engineering & FinOps Module
 *
 * Module D (Observability):
 *   - CloudWatch Dashboard tracking SLIs/SLOs (ALB latency p50/p95/p99, 5XX errors, ECS CPU/Mem, RDS)
 *   - CloudWatch Metric Alarms + SNS Alert Topic
 * Module B (Chaos Engineering):
 *   - AWS Fault Injection Simulator (FIS) Experiment Template to terminate ECS tasks and validate HA
 * Module E (FinOps):
 *   - AWS Budgets Monthly Cost Alert (80% actual, 100% forecasted)
 */

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "project"               { type = string }
variable "environment"           { type = string }
variable "aws_region"            { type = string }
variable "alert_email"           { type = string }
variable "monthly_budget_usd"    { type = string; default = "50" }
variable "alb_arn_suffix"        { type = string }
variable "ecs_cluster_name"      { type = string }
variable "ecs_cluster_arn"       { type = string }
variable "trip_service_name"     { type = string }
variable "rds_instance_ids"      { type = list(string) }

locals {
  name_prefix = "${var.project}-${var.environment}"
  tags = {
    Project     = var.project
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}

# ─── SNS Topic for Alerts ─────────────────────────────────────────────────────

resource "aws_sns_topic" "alerts" {
  name = "${local.name_prefix}-slo-alerts"
  tags = local.tags
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# ─── CloudWatch SLO Alarms (Module D) ─────────────────────────────────────────

resource "aws_cloudwatch_metric_alarm" "alb_5xx" {
  alarm_name          = "${local.name_prefix}-alb-5xx-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "HTTPCode_Target_5XX_Count"
  namespace           = "AWS/ApplicationELB"
  period              = 60
  statistic           = "Sum"
  threshold           = 5
  treat_missing_data  = "notBreaching"
  alarm_description   = "SLO Alert: Target 5XX errors exceeded threshold"
  alarm_actions       = [aws_sns_topic.alerts.arn]

  dimensions = {
    LoadBalancer = var.alb_arn_suffix
  }

  tags = local.tags
}

resource "aws_cloudwatch_metric_alarm" "alb_latency_p95" {
  alarm_name          = "${local.name_prefix}-alb-p95-latency-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "TargetResponseTime"
  namespace           = "AWS/ApplicationELB"
  period              = 60
  extended_statistic  = "p95"
  threshold           = 0.2 # 200ms SLO
  treat_missing_data  = "notBreaching"
  alarm_description   = "SLO Alert: API p95 latency exceeded 200ms"
  alarm_actions       = [aws_sns_topic.alerts.arn]

  dimensions = {
    LoadBalancer = var.alb_arn_suffix
  }

  tags = local.tags
}

resource "aws_cloudwatch_metric_alarm" "rds_cpu_high" {
  count               = length(var.rds_instance_ids)
  alarm_name          = "${local.name_prefix}-rds-cpu-high-${count.index}"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "CPUUtilization"
  namespace           = "AWS/RDS"
  period              = 300
  statistic           = "Average"
  threshold           = 80
  alarm_description   = "RDS instance CPU utilization exceeded 80%"
  alarm_actions       = [aws_sns_topic.alerts.arn]

  dimensions = {
    DBInstanceIdentifier = var.rds_instance_ids[count.index]
  }

  tags = local.tags
}

# ─── CloudWatch SLO Dashboard (Module D) ──────────────────────────────────────

resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = "${local.name_prefix}-slo-dashboard"

  dashboard_body = jsonencode({
    widgets = [
      {
        type   = "metric"
        x      = 0
        y      = 0
        width  = 12
        height = 6
        properties = {
          title  = "API Latency (p50 / p95 / p99) — SLO < 200ms"
          region = var.aws_region
          stat   = "Average"
          period = 60
          metrics = [
            ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix, { stat = "p50", label = "p50" }],
            ["...", { stat = "p95", label = "p95 (SLO 200ms)" }],
            ["...", { stat = "p99", label = "p99" }]
          ]
          annotations = {
            horizontal = [{ label = "SLO p95 = 200ms", value = 0.2, color = "#d62728" }]
          }
        }
      },
      {
        type   = "metric"
        x      = 12
        y      = 0
        width  = 12
        height = 6
        properties = {
          title  = "Throughput & Error Rate (2XX / 4XX / 5XX)"
          region = var.aws_region
          stat   = "Sum"
          period = 60
          metrics = [
            ["AWS/ApplicationELB", "RequestCount", "LoadBalancer", var.alb_arn_suffix, { label = "Total Requests" }],
            [".", "HTTPCode_Target_2XX_Count", ".", ".", { label = "2XX Success" }],
            [".", "HTTPCode_Target_4XX_Count", ".", ".", { label = "4XX Client Error" }],
            [".", "HTTPCode_Target_5XX_Count", ".", ".", { label = "5XX Server Error", color = "#d62728" }]
          ]
        }
      },
      {
        type   = "metric"
        x      = 0
        y      = 6
        width  = 12
        height = 6
        properties = {
          title  = "ECS Cluster CPU & Memory Utilization"
          region = var.aws_region
          stat   = "Average"
          period = 60
          metrics = [
            ["AWS/ECS", "CPUUtilization", "ClusterName", var.ecs_cluster_name, { label = "Cluster CPU %" }],
            [".", "MemoryUtilization", ".", ".", { label = "Cluster Memory %" }]
          ]
          annotations = {
            horizontal = [{ label = "Auto-Scale Threshold 70%", value = 70, color = "#ff7f0e" }]
          }
        }
      },
      {
        type   = "metric"
        x      = 12
        y      = 6
        width  = 12
        height = 6
        properties = {
          title  = "RDS PostgreSQL CPU Utilization (Database-per-Service)"
          region = var.aws_region
          stat   = "Average"
          period = 60
          metrics = [
            for db_id in var.rds_instance_ids :
            ["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", db_id]
          ]
        }
      }
    ]
  })
}

# ─── AWS Budgets (Module E FinOps) ────────────────────────────────────────────

resource "aws_budgets_budget" "monthly" {
  name         = "${local.name_prefix}-monthly-budget"
  budget_type  = "COST"
  limit_amount = var.monthly_budget_usd
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}

# ─── AWS Fault Injection Simulator (Module B Chaos Engineering) ───────────────

resource "aws_iam_role" "fis" {
  name = "${local.name_prefix}-fis-chaos-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "fis.amazonaws.com" }
    }]
  })

  tags = local.tags
}

resource "aws_iam_role_policy" "fis" {
  name = "${local.name_prefix}-fis-ecs-stop-policy"
  role = aws_iam_role.fis.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ecs:ListTasks", "ecs:DescribeTasks", "ecs:StopTask"]
      Resource = "*"
    }]
  })
}

resource "aws_fis_experiment_template" "stop_trip_task" {
  description = "Chaos Experiment: Stop 1 TripService ECS task to verify ALB failover and ECS auto-healing"
  role_arn    = aws_iam_role.fis.arn

  stop_condition {
    source = "aws:cloudwatch:alarm"
    value  = aws_cloudwatch_metric_alarm.alb_5xx.arn
  }

  action {
    name      = "stop-trip-service-task"
    action_id = "aws:ecs:stop-task"
    target {
      key   = "Tasks"
      value = "trip-service-tasks"
    }
  }

  target {
    name           = "trip-service-tasks"
    resource_type  = "aws:ecs:task"
    selection_mode = "COUNT(1)"

    parameters = {
      cluster = var.ecs_cluster_arn
      service = var.trip_service_name
    }
  }

  tags = merge(local.tags, { Name = "${local.name_prefix}-chaos-stop-trip-task" })
}

output "dashboard_url" {
  value = "https://${var.aws_region}.console.aws.amazon.com/cloudwatch/home?region=${var.aws_region}#dashboards:name=${aws_cloudwatch_dashboard.main.dashboard_name}"
}

output "sns_topic_arn" {
  value = aws_sns_topic.alerts.arn
}

output "fis_experiment_template_id" {
  value = aws_fis_experiment_template.stop_trip_task.id
}
