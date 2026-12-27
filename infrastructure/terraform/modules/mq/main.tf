/**
 * Amazon MQ (Managed RabbitMQ) Module — Asynchronous Event Bus on AWS
 *
 * Deployed in private subnets with AMQPS (TLS on port 5671) only accessible from ECS tasks.
 * Supports SINGLE_INSTANCE (dev) and CLUSTER_MULTI_AZ (prod).
 */

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

variable "project"            { type = string }
variable "environment"        { type = string }
variable "subnet_ids"         { type = list(string) }
variable "security_group_ids" { type = list(string) }
variable "host_instance_type" { type = string; default = "mq.t3.micro" }
variable "deployment_mode"    { type = string; default = "SINGLE_INSTANCE" } # SINGLE_INSTANCE or CLUSTER_MULTI_AZ

locals {
  name_prefix = "${var.project}-${var.environment}-rabbitmq"
  # SINGLE_INSTANCE requires exactly 1 subnet; CLUSTER_MULTI_AZ uses multiple subnets
  broker_subnets = var.deployment_mode == "SINGLE_INSTANCE" ? [var.subnet_ids[0]] : var.subnet_ids
  tags = {
    Project     = var.project
    Environment = var.environment
    Service     = "event-bus"
    ManagedBy   = "terraform"
  }
}

resource "random_password" "mq_password" {
  length  = 24
  special = false # Alphanumeric avoids AMQPS URL encoding & Amazon MQ forbidden char issues
}

resource "aws_mq_broker" "rabbitmq" {
  broker_name                = local.name_prefix
  engine_type                = "RabbitMQ"
  engine_version             = "3.13"
  host_instance_type         = var.host_instance_type
  deployment_mode            = var.deployment_mode
  auto_minor_version_upgrade = true
  publicly_accessible        = false

  subnet_ids      = local.broker_subnets
  security_groups = var.security_group_ids

  logs {
    general = true
  }

  user {
    username = "uitgo_mq"
    password = random_password.mq_password.result
  }

  tags = merge(local.tags, { Name = local.name_prefix })
}

locals {
  # Amazon MQ endpoint format is: amqps://<broker-id>.mq.<region>.amazonaws.com:5671
  raw_endpoint  = aws_mq_broker.rabbitmq.instances[0].endpoints[0]
  host_and_port = replace(local.raw_endpoint, "amqps://", "")
}

output "broker_id"   { value = aws_mq_broker.rabbitmq.id }
output "console_url" { value = aws_mq_broker.rabbitmq.instances[0].console_url }
output "amqps_url" {
  sensitive = true
  value     = "amqps://uitgo_mq:${random_password.mq_password.result}@${local.host_and_port}/"
}
