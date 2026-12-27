/**
 * Reusable ECS Fargate Service Module
 *
 * Module A: CPU + Memory Target Tracking Auto Scaling
 * Module B: Multi-AZ Fargate tasks + Zero-Downtime Rolling Deploy + Circuit Breaker Auto-Rollback
 * Module D: Centralized CloudWatch Logs + Optional AWS X-Ray Daemon Sidecar
 * Module E: Fargate Spot + Fargate On-Demand Capacity Provider Strategy (up to 70% compute savings)
 */

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "service_name"                { type = string }
variable "cluster_id"                  { type = string }
variable "cluster_name"                { type = string }
variable "image_uri"                   { type = string }
variable "container_port"              { type = number }
variable "cpu"                         { type = number; default = 256 }
variable "memory"                      { type = number; default = 512 }
variable "desired_count"               { type = number; default = 1 }
variable "min_count"                   { type = number; default = 1 }
variable "max_count"                   { type = number; default = 6 }
variable "subnet_ids"                  { type = list(string) }
variable "security_group_ids"          { type = list(string) }
variable "target_group_arn"            { type = string }
variable "execution_role_arn"          { type = string }
variable "task_role_arn"               { type = string }
variable "environment_vars"            { type = list(object({ name = string, value = string })); default = [] }
variable "secrets"                     { type = list(object({ name = string, valueFrom = string })); default = [] }
variable "environment"                 { type = string }
variable "project"                     { type = string }
variable "aws_region"                  { type = string }
variable "service_discovery_namespace_id" { type = string; default = "" }
variable "use_fargate_spot"            { type = bool; default = true }
variable "enable_xray"                 { type = bool; default = false }

locals {
  full_name = "${var.project}-${var.environment}-${var.service_name}"
  tags = {
    Project     = var.project
    Environment = var.environment
    Service     = var.service_name
    ManagedBy   = "terraform"
  }

  app_container = {
    name      = var.service_name
    image     = var.image_uri
    essential = true

    portMappings = [{
      containerPort = var.container_port
      protocol      = "tcp"
    }]

    environment = var.environment_vars
    secrets     = var.secrets

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.service.name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "ecs"
      }
    }

    healthCheck = {
      command     = ["CMD-SHELL", "curl -fsS http://localhost:${var.container_port}/health || exit 1"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 60
    }
  }

  xray_container = {
    name      = "xray-daemon"
    image     = "public.ecr.aws/xray/aws-xray-daemon:latest"
    essential = false
    cpu       = 32
    memoryReservation = 64
    portMappings = [{
      containerPort = 2000
      protocol      = "udp"
    }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.service.name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "xray"
      }
    }
  }

  containers = var.enable_xray ? [local.app_container, local.xray_container] : [local.app_container]
}

resource "aws_cloudwatch_log_group" "service" {
  name              = "/ecs/${local.full_name}"
  retention_in_days = var.environment == "prod" ? 30 : 7
  tags              = local.tags
}

# AWS Cloud Map Private DNS registration (e.g. user-service.uitgo-dev.local)
resource "aws_service_discovery_service" "this" {
  count = var.service_discovery_namespace_id != "" ? 1 : 0
  name  = var.service_name

  dns_config {
    namespace_id = var.service_discovery_namespace_id
    dns_records {
      ttl  = 10
      type = "A"
    }
    routing_policy = "MULTIVALUE"
  }

  health_check_custom_config {
    failure_threshold = 1
  }

  tags = local.tags
}

resource "aws_ecs_task_definition" "service" {
  family                   = local.full_name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.task_role_arn
  container_definitions    = jsonencode(local.containers)

  tags = local.tags
}

resource "aws_ecs_service" "service" {
  name            = local.full_name
  cluster         = var.cluster_id
  task_definition = aws_ecs_task_definition.service.arn
  desired_count   = var.desired_count

  # Module E FinOps: Fargate Spot mixed with On-Demand base
  capacity_provider_strategy {
    capacity_provider = "FARGATE"
    base              = var.environment == "prod" ? 1 : 0
    weight            = var.use_fargate_spot ? 30 : 100
  }

  dynamic "capacity_provider_strategy" {
    for_each = var.use_fargate_spot ? [1] : []
    content {
      capacity_provider = "FARGATE_SPOT"
      weight            = 70
    }
  }

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = var.security_group_ids
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = var.target_group_arn
    container_name   = var.service_name
    container_port   = var.container_port
  }

  dynamic "service_registries" {
    for_each = var.service_discovery_namespace_id != "" ? [1] : []
    content {
      registry_arn = aws_service_discovery_service.this[0].arn
    }
  }

  health_check_grace_period_seconds  = 90
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  enable_execute_command = true # SSM Exec (Zero Trust debugging without Bastion Host!)

  lifecycle {
    ignore_changes = [desired_count]
  }

  tags = local.tags
}

# Module A: Auto Scaling (uses cluster_name, not ARN!)
resource "aws_appautoscaling_target" "service" {
  max_capacity       = var.max_count
  min_capacity       = var.min_count
  resource_id        = "service/${var.cluster_name}/${aws_ecs_service.service.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}

resource "aws_appautoscaling_policy" "cpu_scaling" {
  name               = "${local.full_name}-cpu-scaling"
  policy_type        = "TargetTrackingScaling"
  resource_id        = aws_appautoscaling_target.service.resource_id
  scalable_dimension = aws_appautoscaling_target.service.scalable_dimension
  service_namespace  = aws_appautoscaling_target.service.service_namespace

  target_tracking_scaling_policy_configuration {
    target_value       = 70.0
    scale_in_cooldown  = 300
    scale_out_cooldown = 60

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

resource "aws_appautoscaling_policy" "memory_scaling" {
  name               = "${local.full_name}-memory-scaling"
  policy_type        = "TargetTrackingScaling"
  resource_id        = aws_appautoscaling_target.service.resource_id
  scalable_dimension = aws_appautoscaling_target.service.scalable_dimension
  service_namespace  = aws_appautoscaling_target.service.service_namespace

  target_tracking_scaling_policy_configuration {
    target_value       = 80.0
    scale_in_cooldown  = 300
    scale_out_cooldown = 60

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageMemoryUtilization"
    }
  }
}

output "service_name"        { value = aws_ecs_service.service.name }
output "service_arn"         { value = aws_ecs_service.service.id }
output "task_definition_arn" { value = aws_ecs_task_definition.service.arn }
output "log_group_name"      { value = aws_cloudwatch_log_group.service.name }
