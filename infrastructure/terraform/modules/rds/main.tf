/**
 * RDS Module — PostgreSQL for UserService, TripService, PaymentService
 * 
 * Module B Trade-off Analysis:
 *   Single-AZ: Lower cost (-50%), lower write latency (-5-10ms), RTO = 15-30 min
 *   Multi-AZ:  Higher cost (+100%), slightly higher write latency, RTO ≈ 0 min, 99.99% availability
 * 
 * Decision: Multi-AZ for prod (core business service), Single-AZ for dev (cost saving)
 */

variable "identifier"          { type = string }
variable "db_name"             { type = string }
variable "username"            { type = string }
variable "password"            { type = string; sensitive = true }
variable "instance_class"      { type = string; default = "db.t3.micro" }
variable "subnet_ids"          { type = list(string) }
variable "security_group_ids"  { type = list(string) }
variable "environment"         { type = string }
variable "project"             { type = string }
variable "multi_az"            { type = bool; default = false }
variable "backup_retention"    { type = number; default = 7 }
variable "enable_read_replica" { type = bool; default = false }

# Subnet group for RDS (spans database subnets)
resource "aws_db_subnet_group" "main" {
  name       = "${var.project}-${var.identifier}-subnet-group"
  subnet_ids = var.subnet_ids

  tags = {
    Name        = "${var.project}-${var.identifier}-subnet-group"
    Environment = var.environment
    Project     = var.project
    ManagedBy   = "terraform"
  }
}

# Parameter group (PostgreSQL tuning)
resource "aws_db_parameter_group" "main" {
  family = "postgres15"
  name   = "${var.project}-${var.identifier}-params"

  parameter {
    name  = "log_connections"
    value = "1"
  }

  parameter {
    name  = "log_disconnections"
    value = "1"
  }

  parameter {
    name  = "shared_preload_libraries"
    value = "pg_stat_statements"
  }
}

# Primary RDS Instance
resource "aws_db_instance" "main" {
  identifier        = "${var.project}-${var.identifier}"
  engine            = "postgres"
  engine_version    = "15.4"
  instance_class    = var.instance_class
  db_name           = var.db_name
  username          = var.username
  password          = var.password

  # Storage
  allocated_storage     = 20
  max_allocated_storage = 100 # Auto-scaling storage
  storage_type          = "gp3"
  storage_encrypted     = true # Module C: encryption at rest

  # Network
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = var.security_group_ids
  publicly_accessible    = false # Zero Trust: never expose DB publicly

  # High Availability (Module B)
  multi_az = var.multi_az

  # Backup & Recovery (DR)
  backup_retention_period = var.backup_retention
  backup_window           = "03:00-04:00"
  maintenance_window      = "Mon:04:00-Mon:05:00"
  skip_final_snapshot     = var.environment == "dev"
  final_snapshot_identifier = var.environment != "dev" ? "${var.project}-${var.identifier}-final-snapshot" : null
  delete_automated_backups  = var.environment == "dev"
  deletion_protection       = var.environment == "prod"

  # Monitoring (Module D)
  monitoring_interval = 60 # Enhanced monitoring every 60s
  monitoring_role_arn = aws_iam_role.rds_monitoring.arn
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]

  parameter_group_name = aws_db_parameter_group.main.name

  tags = {
    Name        = "${var.project}-${var.identifier}-db"
    Environment = var.environment
    Project     = var.project
    ManagedBy   = "terraform"
    Service     = var.identifier
  }
}

# Read Replica (Module A: Scale reads, offload analytics queries)
resource "aws_db_instance" "read_replica" {
  count = var.enable_read_replica ? 1 : 0

  identifier          = "${var.project}-${var.identifier}-replica"
  replicate_source_db = aws_db_instance.main.identifier
  instance_class      = var.instance_class
  publicly_accessible = false
  skip_final_snapshot = true

  monitoring_interval = 60
  monitoring_role_arn = aws_iam_role.rds_monitoring.arn

  tags = {
    Name        = "${var.project}-${var.identifier}-replica"
    Environment = var.environment
    Project     = var.project
    ManagedBy   = "terraform"
    Role        = "read-replica"
  }
}

# IAM role for RDS Enhanced Monitoring
resource "aws_iam_role" "rds_monitoring" {
  name = "${var.project}-${var.identifier}-rds-monitoring"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "monitoring.rds.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "rds_monitoring" {
  role       = aws_iam_role.rds_monitoring.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

output "endpoint"         { value = aws_db_instance.main.endpoint }
output "instance_id"      { value = aws_db_instance.main.id }
output "replica_endpoint" { value = var.enable_read_replica ? aws_db_instance.read_replica[0].endpoint : null }
