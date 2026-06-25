/**
 * ElastiCache Redis Module — for DriverService Geospatial
 * 
 * Module A Trade-off:
 *   Speed-first: Redis Geospatial — O(N+log(M)) search, ~1ms latency, costs more
 *   Scale-first: DynamoDB + Geohash — write-optimized, cheaper at scale, ~10ms latency
 * 
 * Decision: Redis for MVP (tốc độ phản hồi critical for UX), 
 *           DynamoDB when >10,000 concurrent drivers
 */

variable "cluster_id"           { type = string }
variable "subnet_ids"           { type = list(string) }
variable "security_group_ids"   { type = list(string) }
variable "environment"          { type = string }
variable "project"              { type = string }
variable "node_type"            { type = string; default = "cache.t3.micro" }
variable "num_cache_nodes"      { type = number; default = 1 }
variable "automatic_failover"   { type = bool; default = false }

resource "aws_elasticache_subnet_group" "main" {
  name       = "${var.project}-${var.cluster_id}-subnet-group"
  subnet_ids = var.subnet_ids

  tags = {
    Name        = "${var.project}-${var.cluster_id}-subnet-group"
    Environment = var.environment
    Project     = var.project
    ManagedBy   = "terraform"
  }
}

resource "aws_elasticache_parameter_group" "main" {
  family = "redis7"
  name   = "${var.project}-${var.cluster_id}-params"

  parameter {
    name  = "maxmemory-policy"
    value = "allkeys-lru" # Evict least recently used when memory full
  }
}

resource "aws_elasticache_replication_group" "main" {
  replication_group_id = "${var.project}-${var.cluster_id}"
  description          = "Redis cluster for ${var.project} ${var.cluster_id}"

  node_type            = var.node_type
  num_cache_clusters   = var.num_cache_nodes
  port                 = 6379

  subnet_group_name    = aws_elasticache_subnet_group.main.name
  security_group_ids   = var.security_group_ids

  automatic_failover_enabled = var.automatic_failover && var.num_cache_nodes > 1
  at_rest_encryption_enabled = true  # Module C: encrypt at rest
  transit_encryption_enabled = true  # Module C: encrypt in transit (TLS)

  parameter_group_name = aws_elasticache_parameter_group.main.name

  snapshot_retention_limit = var.environment == "prod" ? 5 : 1
  snapshot_window          = "05:00-06:00"

  log_delivery_configuration {
    destination      = "${var.project}-${var.cluster_id}-slow-logs"
    destination_type = "cloudwatch-logs"
    log_format       = "json"
    log_type         = "slow-log"
  }

  tags = {
    Name        = "${var.project}-${var.cluster_id}-redis"
    Environment = var.environment
    Project     = var.project
    ManagedBy   = "terraform"
    Service     = "driver-service"
  }
}

output "primary_endpoint" {
  value = aws_elasticache_replication_group.main.primary_endpoint_address
}

output "reader_endpoint" {
  value = aws_elasticache_replication_group.main.reader_endpoint_address
}

output "port" {
  value = 6379
}
