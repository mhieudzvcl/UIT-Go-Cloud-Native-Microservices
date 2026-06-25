/**
 * Dev Environment — UIT-Go Cloud-Native Platform
 * 
 * Cost-optimized settings for development:
 * - Single-AZ RDS (cheaper, acceptable RTO for dev)
 * - Single Redis node
 * - Fargate Spot instances
 * - Shorter backup retention
 * 
 * Module E: FinOps — consistent resource tagging for cost tracking
 */

terraform {
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  # Remote state for team collaboration
  backend "s3" {
    bucket         = "uitgo-terraform-state"
    key            = "dev/terraform.tfstate"
    region         = "ap-southeast-1"
    encrypt        = true
    dynamodb_table = "uitgo-terraform-locks"
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "uitgo"
      Environment = "dev"
      ManagedBy   = "terraform"
      Team        = "platform"
      CostCenter  = "engineering" # Module E: FinOps tagging
    }
  }
}

module "vpc" {
  source = "../../modules/vpc"

  vpc_cidr    = "10.0.0.0/16"
  environment = "dev"
  project     = "uitgo"
  aws_region  = var.aws_region
}

resource "aws_ecs_cluster" "main" {
  name = "uitgo-dev"

  setting {
    name  = "containerInsights"
    value = "enabled" # Module D: Container-level metrics
  }

  tags = { Name = "uitgo-dev-cluster" }
}

resource "aws_ecr_repository" "services" {
  for_each = toset(["user-service", "trip-service", "driver-service", "notification-service", "payment-service"])

  name                 = "uitgo/${each.key}"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true # Module C: Vulnerability scanning
  }

  tags = { Service = each.key }
}

module "rds_user" {
  source = "../../modules/rds"

  identifier         = "user-db"
  db_name            = "uitgo_users"
  username           = var.db_username
  password           = var.db_password
  instance_class     = "db.t3.micro"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.rds_security_group_id]
  environment        = "dev"
  project            = "uitgo"
  multi_az           = false # Single-AZ for dev cost saving
  backup_retention   = 3
}

module "rds_trip" {
  source = "../../modules/rds"

  identifier         = "trip-db"
  db_name            = "uitgo_trips"
  username           = var.db_username
  password           = var.db_password
  instance_class     = "db.t3.micro"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.rds_security_group_id]
  environment        = "dev"
  project            = "uitgo"
  multi_az           = false
  backup_retention   = 3
}

module "rds_payment" {
  source = "../../modules/rds"

  identifier         = "payment-db"
  db_name            = "uitgo_payments"
  username           = var.db_username
  password           = var.db_password
  instance_class     = "db.t3.micro"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.rds_security_group_id]
  environment        = "dev"
  project            = "uitgo"
  multi_az           = false
  backup_retention   = 3
}

module "redis" {
  source = "../../modules/elasticache"

  cluster_id         = "driver-cache"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.elasticache_security_group_id]
  environment        = "dev"
  project            = "uitgo"
  node_type          = "cache.t3.micro"
  num_cache_nodes    = 1
  automatic_failover = false
}

resource "aws_budgets_budget" "dev_monthly" {
  name         = "uitgo-dev-monthly-budget"
  budget_type  = "COST"
  limit_amount = "50"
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

output "vpc_id"             { value = module.vpc.vpc_id }
output "ecs_cluster_name"   { value = aws_ecs_cluster.main.name }
output "user_db_endpoint"   { value = module.rds_user.endpoint }
output "trip_db_endpoint"   { value = module.rds_trip.endpoint }
output "payment_db_endpoint" { value = module.rds_payment.endpoint }
output "redis_endpoint"     { value = module.redis.primary_endpoint }

output "ecr_urls" {
  value = { for k, v in aws_ecr_repository.services : k => v.repository_url }
}
