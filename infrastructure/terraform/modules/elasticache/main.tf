/**
 * ElastiCache Redis 7 Module — Real-Time Geospatial Index for DriverService
 *
 * Module A: Speed-first Redis Geo — O(N+log(M)) search, <2ms latency
 * Module B: Optional Multi-AZ automatic failover in prod
 * Module C: Encryption at rest (KMS) + encryption in transit (TLS)
 * Module E: AWS Graviton (cache.t4g.micro) for cost efficiency
 */

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "cluster_id"         { type = string }
variable "subnet_ids"         { type = list(string) }
variable "security_group_ids" { type = list(string) }
variable "environment"        { type = string }
variable "project"            { type = string }
variable "node_type"          { type = string; default = "cache.t4g.micro" }
variable "num_cache_nodes"    { type = number; default = 1 }
variable "automatic_failover" { type = bool; default = false }
variable "kms_key_arn"        { type = string; default = null }

locals {
  name_prefix = "${var.project}-${var.environment}-${var.cluster_id}"
  tags = {
    Project     = var.project
    Environment = var.environment
    Service     = "driver-service"
    ManagedBy   = "terraform"
  }
}

resource "aws_cloudwatch_log_group" "slow_logs" {
  name              = "/aws/elasticache/${local.name_prefix}-slow-logs"
  retention_in_days = var.environment == "prod" ? 30 : 7
  tags              = local.tags
}

resource "aws_elasticache_subnet_group" "main" {
  name       = "${local.name_prefix}-subnet-group"
  subnet_ids = var.subnet_ids
  tags       = merge(local.tags, { Name = "${local.name_prefix}-subnet-group" })
}

resource "aws_elasticache_parameter_group" "main" {
  family = "redis7"
  name   = "${local.name_prefix}-params"

  parameter {
    name  = "maxmemory-policy"
    value = "allkeys-lru"
  }

  tags = local.tags
}

resource "aws_elasticache_replication_group" "main" {
  replication_group_id = local.name_prefix
  description          = "Redis 7 Geospatial cluster for ${local.name_prefix}"

  engine             = "redis"
  engine_version     = "7.0"
  node_type          = var.node_type
  num_cache_clusters = var.num_cache_nodes
  port               = 6379

  subnet_group_name  = aws_elasticache_subnet_group.main.name
  security_group_ids = var.security_group_ids

  automatic_failover_enabled = var.automatic_failover && var.num_cache_nodes > 1
  multi_az_enabled           = var.automatic_failover && var.num_cache_nodes > 1
  at_rest_encryption_enabled = true
  kms_key_id                 = var.kms_key_arn
  transit_encryption_enabled = true

  parameter_group_name     = aws_elasticache_parameter_group.main.name
  snapshot_retention_limit = var.environment == "prod" ? 5 : 1
  snapshot_window          = "05:00-06:00"

  log_delivery_configuration {
    destination      = aws_cloudwatch_log_group.slow_logs.name
    destination_type = "cloudwatch-logs"
    log_format       = "json"
    log_type         = "slow-log"
  }

  depends_on = [aws_cloudwatch_log_group.slow_logs]

  tags = merge(local.tags, { Name = "${local.name_prefix}-redis" })
}

output "primary_endpoint" { value = aws_elasticache_replication_group.main.primary_endpoint_address }
output "reader_endpoint"  { value = aws_elasticache_replication_group.main.reader_endpoint_address }
output "port"             { value = 6379 }
output "redis_addr"       { value = "${aws_elasticache_replication_group.main.primary_endpoint_address}:6379" }
