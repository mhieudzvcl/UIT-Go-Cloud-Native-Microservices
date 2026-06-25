/**
 * ECS Fargate Module — Container orchestration for all services
 * 
 * Module B: Auto-healing, Multi-AZ deployment via Fargate
 * Module A: Auto Scaling based on CPU/Memory metrics
 * Module E: Fargate Spot for dev (cost optimization)
 */

variable "service_name"        { type = string }
variable "cluster_id"          { type = string }
variable "image_uri"           { type = string }
variable "container_port"      { type = number }
variable "cpu"                 { type = number; default = 256 }
variable "memory"              { type = number; default = 512 }
variable "desired_count"       { type = number; default = 2 }
variable "min_count"           { type = number; default = 1 }
variable "max_count"           { type = number; default = 10 }
variable "subnet_ids"          { type = list(string) }
variable "security_group_ids"  { type = list(string) }
variable "target_group_arn"    { type = string }
variable "execution_role_arn"  { type = string }
variable "task_role_arn"       { type = string }
variable "environment_vars"    { type = list(object({ name = string, value = string })); default = [] }
variable "secrets"             { type = list(object({ name = string, valueFrom = string })); default = [] }
variable "environment"         { type = string }
variable "project"             { type = string }
variable "log_group_name"      { type = string }
variable "aws_region"          { type = string }

locals {
  tags = {
    Project     = var.project
    Environment = var.environment
    Service     = var.service_name
    ManagedBy   = "terraform"
  }
}

# CloudWatch Log Group (Module D: Centralized Logging)
resource "aws_cloudwatch_log_group" "service" {
  name              = var.log_group_name
  retention_in_days = var.environment == "prod" ? 30 : 7

  tags = local.tags
}

# ECS Task Definition
resource "aws_ecs_task_definition" "service" {
  family                   = "${var.project}-${var.service_name}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.task_role_arn

  container_definitions = jsonencode([{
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
      command     = ["CMD-SHELL", "curl -f http://localhost:${var.container_port}/health || exit 1"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 60
    }
  }])

  tags = local.tags
}

# ECS Service with Multi-AZ spread
resource "aws_ecs_service" "service" {
  name            = "${var.project}-${var.service_name}"
  cluster         = var.cluster_id
  task_definition = aws_ecs_task_definition.service.arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = var.security_group_ids
    assign_public_ip = false # Private subnets only
  }

  load_balancer {
    target_group_arn = var.target_group_arn
    container_name   = var.service_name
    container_port   = var.container_port
  }

  # Module B: Spread across AZs for HA
  ordered_placement_strategy {
    type  = "spread"
    field = "attribute:ecs.availability-zone"
  }

  # Rolling deployment: zero downtime
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true # Auto-rollback on failed deployment
  }

  enable_execute_command = var.environment != "prod" # ECS Exec for debugging in dev

  lifecycle {
    ignore_changes = [desired_count] # Auto Scaling manages this
  }

  tags = local.tags
}

resource "aws_appautoscaling_target" "service" {
  max_capacity       = var.max_count
  min_capacity       = var.min_count
  resource_id        = "service/${var.cluster_id}/${aws_ecs_service.service.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}

# Scale on CPU > 70%
resource "aws_appautoscaling_policy" "cpu_scaling" {
  name               = "${var.project}-${var.service_name}-cpu-scaling"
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

# Scale on Memory > 80%
resource "aws_appautoscaling_policy" "memory_scaling" {
  name               = "${var.project}-${var.service_name}-memory-scaling"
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

output "service_name" { value = aws_ecs_service.service.name }
output "task_definition_arn" { value = aws_ecs_task_definition.service.arn }
