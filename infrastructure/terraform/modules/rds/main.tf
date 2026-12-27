/**
 * RDS PostgreSQL Module — Database-per-Service (UserService, TripService, PaymentService)
 *
 * Module A: Optional Read Replica for read scaling
 * Module B: Multi-AZ automatic failover (RTO ~60-120s, 99.99% SLA)
 * Module C: KMS encryption at rest, isolated DB subnets, no public IP
 * Module E: AWS Graviton (db.t4g.micro) for ~20% better price-performance
 */

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "identifier"          { type = string }
variable "db_name"             { type = string }
variable "username"            { type = string }
variable "password"            { type = string; sensitive = true }
variable "instance_class"      { type = string; default = "db.t4g.micro" }
variable "subnet_ids"          { type = list(string) }
variable "security_group_ids"  { type = list(string) }
variable "environment"         { type = string }
variable "project"             { type = string }
variable "kms_key_arn"         { type = string; default = null }
variable "multi_az"            { type = bool; default = false }
variable "backup_retention"    { type = number; default = 7 }
variable "enable_read_replica" { type = bool; default = false }

locals {
  name_prefix = "${var.project}-${var.environment}-${var.identifier}"
  tags = {
    Project     = var.project
    Environment = var.environment
    Service     = var.identifier
    ManagedBy   = "terraform"
  }
}

resource "aws_db_subnet_group" "main" {
  name       = "${local.name_prefix}-subnet-group"
  subnet_ids = var.subnet_ids
  tags       = merge(local.tags, { Name = "${local.name_prefix}-subnet-group" })
}

resource "aws_db_parameter_group" "main" {
  family = "postgres15"
  name   = "${local.name_prefix}-params"

  parameter {
    name  = "log_connections"
    value = "1"
  }

  parameter {
    name  = "log_disconnections"
    value = "1"
  }

  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements"
    apply_method = "pending-reboot"
  }

  tags = local.tags
}

resource "aws_iam_role" "rds_monitoring" {
  name = "${local.name_prefix}-rds-monitoring"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "monitoring.rds.amazonaws.com" }
    }]
  })

  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "rds_monitoring" {
  role       = aws_iam_role.rds_monitoring.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

resource "aws_db_instance" "main" {
  identifier     = local.name_prefix
  engine         = "postgres"
  engine_version = "15"
  instance_class = var.instance_class
  db_name        = var.db_name
  username       = var.username
  password       = var.password

  allocated_storage     = 20
  max_allocated_storage = 100
  storage_type          = "gp3"
  storage_encrypted     = true
  kms_key_id            = var.kms_key_arn

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = var.security_group_ids
  publicly_accessible    = false

  multi_az = var.multi_az

  backup_retention_period   = var.backup_retention
  backup_window             = "03:00-04:00"
  maintenance_window        = "Mon:04:00-Mon:05:00"
  skip_final_snapshot       = var.environment != "prod"
  final_snapshot_identifier = var.environment == "prod" ? "${local.name_prefix}-final-snapshot" : null
  delete_automated_backups  = var.environment != "prod"
  deletion_protection       = var.environment == "prod"

  monitoring_interval             = 60
  monitoring_role_arn             = aws_iam_role.rds_monitoring.arn
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]
  parameter_group_name            = aws_db_parameter_group.main.name

  tags = merge(local.tags, { Name = "${local.name_prefix}-db" })
}

resource "aws_db_instance" "read_replica" {
  count = var.enable_read_replica ? 1 : 0

  identifier          = "${local.name_prefix}-replica"
  replicate_source_db = aws_db_instance.main.identifier
  instance_class      = var.instance_class
  publicly_accessible = false
  skip_final_snapshot = true
  storage_encrypted   = true
  kms_key_id          = var.kms_key_arn

  monitoring_interval = 60
  monitoring_role_arn = aws_iam_role.rds_monitoring.arn

  tags = merge(local.tags, { Name = "${local.name_prefix}-replica", Role = "read-replica" })
}

output "address"          { value = aws_db_instance.main.address }
output "port"             { value = aws_db_instance.main.port }
output "endpoint"         { value = aws_db_instance.main.endpoint }
output "instance_id"      { value = aws_db_instance.main.id }
output "replica_endpoint" { value = var.enable_read_replica ? aws_db_instance.read_replica[0].endpoint : null }
output "connection_url" {
  sensitive = true
  value     = "postgresql://${var.username}:${var.password}@${aws_db_instance.main.address}:${aws_db_instance.main.port}/${var.db_name}?sslmode=require&sslaccept=accept_invalid_certs"
}
