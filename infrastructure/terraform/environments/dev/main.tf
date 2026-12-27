/**
 * UIT-Go AWS Dev Environment (Complete, Deployable Stack)
 *
 * Balances full SE360 feature coverage with FinOps cost optimization:
 *   - 1 NAT Gateway + Free S3 Gateway Endpoint (~$32/mo savings vs 2 NATs)
 *   - AWS Graviton RDS (db.t4g.micro) & ElastiCache (cache.t4g.micro)
 *   - Amazon MQ RabbitMQ (mq.t3.micro) in Private Subnet (AMQPS TLS)
 *   - ECS Fargate Spot (70%) + On-Demand (30%) + Cloud Map Service Discovery
 *   - KMS + Secrets Manager + Least-Privilege IAM + Cognito
 *   - CloudWatch SLO Dashboard + Alarms + AWS Budgets ($50/mo) + AWS FIS Chaos Template
 */

terraform {
  required_version = ">= 1.6.0"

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

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = var.project
      Environment = "dev"
      ManagedBy   = "terraform"
      Team        = "platform"
      CostCenter  = "se360-uitgo"
    }
  }
}

locals {
  env       = "dev"
  all_repos = toset(["user-service", "trip-service", "driver-service", "notification-service", "payment-service", "frontend"])
}

# ─── Container Registry (ECR) ─────────────────────────────────────────────────

resource "aws_ecr_repository" "services" {
  for_each = local.all_repos

  name                 = "${var.project}-${local.env}/${each.key}"
  image_tag_mutability = "MUTABLE"
  force_delete         = true # Allows clean `terraform destroy` in dev

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = { Service = each.key }
}

resource "aws_ecr_lifecycle_policy" "keep_recent" {
  for_each   = aws_ecr_repository.services
  repository = each.value.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep last 5 images to save ECR storage cost"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 5
      }
      action = { type = "expire" }
    }]
  })
}

# ─── Networking (Zero Trust Multi-AZ VPC) ─────────────────────────────────────

module "vpc" {
  source = "../../modules/vpc"

  project            = var.project
  environment        = local.env
  vpc_cidr           = "10.0.0.0/16"
  aws_region         = var.aws_region
  single_nat_gateway = true # FinOps: 1 NAT in dev
  enable_flow_logs   = true
}

# ─── Application Load Balancer ────────────────────────────────────────────────

module "alb" {
  source = "../../modules/alb"

  project             = var.project
  environment         = local.env
  vpc_id              = module.vpc.vpc_id
  public_subnet_ids   = module.vpc.public_subnet_ids
  security_group_id   = module.vpc.alb_security_group_id
  acm_certificate_arn = var.acm_certificate_arn
}

# ─── Auto-Generated Strong DB Password (if not supplied) ──────────────────────

resource "random_password" "db_password" {
  length  = 24
  special = false
}

locals {
  db_password = var.db_password != "" ? var.db_password : random_password.db_password.result
}

# ─── Data Tier: Database-per-Service (RDS PostgreSQL Graviton) ────────────────

module "rds_user" {
  source = "../../modules/rds"

  project            = var.project
  environment        = local.env
  identifier         = "user-db"
  db_name            = "uitgo_users"
  username           = var.db_username
  password           = local.db_password
  instance_class     = "db.t4g.micro"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.rds_security_group_id]
  multi_az           = false
  backup_retention   = 3
}

module "rds_trip" {
  source = "../../modules/rds"

  project             = var.project
  environment         = local.env
  identifier          = "trip-db"
  db_name             = "uitgo_trips"
  username            = var.db_username
  password            = local.db_password
  instance_class      = "db.t4g.micro"
  subnet_ids          = module.vpc.database_subnet_ids
  security_group_ids  = [module.vpc.rds_security_group_id]
  multi_az            = false
  backup_retention    = 3
  enable_read_replica = var.enable_trip_read_replica
}

module "rds_payment" {
  source = "../../modules/rds"

  project            = var.project
  environment        = local.env
  identifier         = "payment-db"
  db_name            = "uitgo_payments"
  username           = var.db_username
  password           = local.db_password
  instance_class     = "db.t4g.micro"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.rds_security_group_id]
  multi_az           = false
  backup_retention   = 3
}

# ─── Geospatial Cache (ElastiCache Redis 7 Graviton) ──────────────────────────

module "redis" {
  source = "../../modules/elasticache"

  project            = var.project
  environment        = local.env
  cluster_id         = "driver-cache"
  subnet_ids         = module.vpc.database_subnet_ids
  security_group_ids = [module.vpc.elasticache_security_group_id]
  node_type          = "cache.t4g.micro"
  num_cache_nodes    = 1
  automatic_failover = false
}

# ─── Managed Event Bus (Amazon MQ for RabbitMQ) ───────────────────────────────

module "mq" {
  source = "../../modules/mq"

  project            = var.project
  environment        = local.env
  subnet_ids         = module.vpc.private_subnet_ids
  security_group_ids = [module.vpc.mq_security_group_id]
  host_instance_type = "mq.t3.micro"
  deployment_mode    = "SINGLE_INSTANCE"
}

# ─── Security Perimeter (KMS, Secrets Manager, IAM, Cognito, Optional WAF) ────

module "security" {
  source = "../../modules/security"

  project        = var.project
  environment    = local.env
  alb_arn        = module.alb.alb_arn
  enable_waf     = var.enable_waf
  enable_cognito = true

  user_db_url    = module.rds_user.connection_url
  trip_db_url    = module.rds_trip.connection_url
  payment_db_url = module.rds_payment.connection_url
  rabbitmq_url   = module.mq.amqps_url
}

# ─── ECS Fargate Cluster + Capacity Providers + Cloud Map ─────────────────────

resource "aws_ecs_cluster" "main" {
  name = "${var.project}-${local.env}"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }

  tags = { Name = "${var.project}-${local.env}-cluster" }
}

resource "aws_ecs_cluster_capacity_providers" "main" {
  cluster_name       = aws_ecs_cluster.main.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]

  default_capacity_provider_strategy {
    capacity_provider = "FARGATE_SPOT"
    weight            = 70
  }

  default_capacity_provider_strategy {
    capacity_provider = "FARGATE"
    weight            = 30
  }
}

resource "aws_service_discovery_private_dns_namespace" "main" {
  name        = "${var.project}-${local.env}.local"
  description = "Private service discovery namespace for UIT-Go microservices"
  vpc         = module.vpc.vpc_id
}

# ─── 6 ECS Fargate Services ───────────────────────────────────────────────────

locals {
  secret_arn = module.security.app_secrets_arn
  dns_ns     = aws_service_discovery_private_dns_namespace.main.name
}

module "ecs_user_service" {
  source = "../../modules/ecs"

  project                        = var.project
  environment                    = local.env
  aws_region                     = var.aws_region
  service_name                   = "user-service"
  cluster_id                     = aws_ecs_cluster.main.id
  cluster_name                   = aws_ecs_cluster.main.name
  image_uri                      = "${aws_ecr_repository.services["user-service"].repository_url}:${var.image_tag}"
  container_port                 = 8001
  cpu                            = 256
  memory                         = 512
  desired_count                  = var.desired_count
  min_count                      = 1
  max_count                      = 6
  subnet_ids                     = module.vpc.private_subnet_ids
  security_group_ids             = [module.vpc.ecs_security_group_id]
  target_group_arn               = module.alb.target_group_arns["user"]
  execution_role_arn             = module.security.ecs_execution_role_arn
  task_role_arn                  = module.security.task_role_arns["user-service"]
  service_discovery_namespace_id = aws_service_discovery_private_dns_namespace.main.id
  use_fargate_spot               = true
  enable_xray                    = var.enable_xray

  environment_vars = [
    { name = "NODE_ENV", value = "production" },
    { name = "PORT", value = "8001" },
    { name = "JWT_EXPIRES_IN", value = "7d" },
    { name = "AUTO_APPROVE_DRIVERS", value = "true" },
    { name = "ENABLE_CLOUDWATCH_EMF", value = "true" },
    { name = "RATE_LIMIT_MAX", value = "5000" },
    { name = "AUTH_RATE_LIMIT_MAX", value = "1000" }
  ]

  secrets = [
    { name = "DATABASE_URL", valueFrom = "${local.secret_arn}:USER_DB_URL::" },
    { name = "JWT_SECRET", valueFrom = "${local.secret_arn}:JWT_SECRET::" },
    { name = "RABBITMQ_URL", valueFrom = "${local.secret_arn}:RABBITMQ_URL::" }
  ]
}

module "ecs_trip_service" {
  source = "../../modules/ecs"

  project                        = var.project
  environment                    = local.env
  aws_region                     = var.aws_region
  service_name                   = "trip-service"
  cluster_id                     = aws_ecs_cluster.main.id
  cluster_name                   = aws_ecs_cluster.main.name
  image_uri                      = "${aws_ecr_repository.services["trip-service"].repository_url}:${var.image_tag}"
  container_port                 = 8002
  cpu                            = 256
  memory                         = 512
  desired_count                  = var.desired_count
  min_count                      = 1
  max_count                      = 8
  subnet_ids                     = module.vpc.private_subnet_ids
  security_group_ids             = [module.vpc.ecs_security_group_id]
  target_group_arn               = module.alb.target_group_arns["trip"]
  execution_role_arn             = module.security.ecs_execution_role_arn
  task_role_arn                  = module.security.task_role_arns["trip-service"]
  service_discovery_namespace_id = aws_service_discovery_private_dns_namespace.main.id
  use_fargate_spot               = true
  enable_xray                    = var.enable_xray

  environment_vars = [
    { name = "NODE_ENV", value = "production" },
    { name = "PORT", value = "8002" },
    { name = "USER_SERVICE_URL", value = "http://user-service.${local.dns_ns}:8001" },
    { name = "DRIVER_SERVICE_URL", value = "http://driver-service.${local.dns_ns}:8003" },
    { name = "BASE_FARE", value = "10000" },
    { name = "PER_KM_RATE", value = "5000" },
    { name = "MINIMUM_FARE", value = "15000" },
    { name = "ENABLE_CLOUDWATCH_EMF", value = "true" }
  ]

  secrets = [
    { name = "DATABASE_URL", valueFrom = "${local.secret_arn}:TRIP_DB_URL::" },
    { name = "JWT_SECRET", valueFrom = "${local.secret_arn}:JWT_SECRET::" },
    { name = "RABBITMQ_URL", valueFrom = "${local.secret_arn}:RABBITMQ_URL::" }
  ]
}

module "ecs_driver_service" {
  source = "../../modules/ecs"

  project                        = var.project
  environment                    = local.env
  aws_region                     = var.aws_region
  service_name                   = "driver-service"
  cluster_id                     = aws_ecs_cluster.main.id
  cluster_name                   = aws_ecs_cluster.main.name
  image_uri                      = "${aws_ecr_repository.services["driver-service"].repository_url}:${var.image_tag}"
  container_port                 = 8003
  cpu                            = 256
  memory                         = 512
  desired_count                  = var.desired_count
  min_count                      = 1
  max_count                      = 10
  subnet_ids                     = module.vpc.private_subnet_ids
  security_group_ids             = [module.vpc.ecs_security_group_id]
  target_group_arn               = module.alb.target_group_arns["driver"]
  execution_role_arn             = module.security.ecs_execution_role_arn
  task_role_arn                  = module.security.task_role_arns["driver-service"]
  service_discovery_namespace_id = aws_service_discovery_private_dns_namespace.main.id
  use_fargate_spot               = true
  enable_xray                    = var.enable_xray

  environment_vars = [
    { name = "GIN_MODE", value = "release" },
    { name = "PORT", value = "8003" },
    { name = "REDIS_ADDR", value = module.redis.redis_addr },
    { name = "REDIS_TLS", value = "true" },
    { name = "SEARCH_RADIUS_KM", value = "10" },
    { name = "DRIVER_OFFER_TIMEOUT_SEC", value = "15" },
    { name = "TRIP_SERVICE_URL", value = "http://trip-service.${local.dns_ns}:8002" },
    { name = "ENABLE_CLOUDWATCH_EMF", value = "true" }
  ]

  secrets = [
    { name = "JWT_SECRET", valueFrom = "${local.secret_arn}:JWT_SECRET::" },
    { name = "RABBITMQ_URL", valueFrom = "${local.secret_arn}:RABBITMQ_URL::" }
  ]
}

module "ecs_notification_service" {
  source = "../../modules/ecs"

  project                        = var.project
  environment                    = local.env
  aws_region                     = var.aws_region
  service_name                   = "notification-service"
  cluster_id                     = aws_ecs_cluster.main.id
  cluster_name                   = aws_ecs_cluster.main.name
  image_uri                      = "${aws_ecr_repository.services["notification-service"].repository_url}:${var.image_tag}"
  container_port                 = 8004
  cpu                            = 256
  memory                         = 512
  desired_count                  = 1
  min_count                      = 1
  max_count                      = 4
  subnet_ids                     = module.vpc.private_subnet_ids
  security_group_ids             = [module.vpc.ecs_security_group_id]
  target_group_arn               = module.alb.target_group_arns["notification"]
  execution_role_arn             = module.security.ecs_execution_role_arn
  task_role_arn                  = module.security.task_role_arns["notification-service"]
  service_discovery_namespace_id = aws_service_discovery_private_dns_namespace.main.id
  use_fargate_spot               = true
  enable_xray                    = false

  environment_vars = [
    { name = "NODE_ENV", value = "production" },
    { name = "PORT", value = "8004" }
  ]

  secrets = [
    { name = "JWT_SECRET", valueFrom = "${local.secret_arn}:JWT_SECRET::" },
    { name = "RABBITMQ_URL", valueFrom = "${local.secret_arn}:RABBITMQ_URL::" }
  ]
}

module "ecs_payment_service" {
  source = "../../modules/ecs"

  project                        = var.project
  environment                    = local.env
  aws_region                     = var.aws_region
  service_name                   = "payment-service"
  cluster_id                     = aws_ecs_cluster.main.id
  cluster_name                   = aws_ecs_cluster.main.name
  image_uri                      = "${aws_ecr_repository.services["payment-service"].repository_url}:${var.image_tag}"
  container_port                 = 8005
  cpu                            = 256
  memory                         = 512
  desired_count                  = var.desired_count
  min_count                      = 1
  max_count                      = 4
  subnet_ids                     = module.vpc.private_subnet_ids
  security_group_ids             = [module.vpc.ecs_security_group_id]
  target_group_arn               = module.alb.target_group_arns["payment"]
  execution_role_arn             = module.security.ecs_execution_role_arn
  task_role_arn                  = module.security.task_role_arns["payment-service"]
  service_discovery_namespace_id = aws_service_discovery_private_dns_namespace.main.id
  use_fargate_spot               = true
  enable_xray                    = var.enable_xray

  environment_vars = [
    { name = "NODE_ENV", value = "production" },
    { name = "PORT", value = "8005" },
    { name = "BASE_FARE", value = "10000" },
    { name = "PER_KM_RATE", value = "5000" },
    { name = "MINIMUM_FARE", value = "15000" },
    { name = "PAYMENT_FAILURE_RATE", value = "0" }
  ]

  secrets = [
    { name = "DATABASE_URL", valueFrom = "${local.secret_arn}:PAYMENT_DB_URL::" },
    { name = "JWT_SECRET", valueFrom = "${local.secret_arn}:JWT_SECRET::" },
    { name = "RABBITMQ_URL", valueFrom = "${local.secret_arn}:RABBITMQ_URL::" }
  ]
}

module "ecs_frontend" {
  source = "../../modules/ecs"

  project            = var.project
  environment        = local.env
  aws_region         = var.aws_region
  service_name       = "frontend"
  cluster_id         = aws_ecs_cluster.main.id
  cluster_name       = aws_ecs_cluster.main.name
  image_uri          = "${aws_ecr_repository.services["frontend"].repository_url}:${var.image_tag}"
  container_port     = 80
  cpu                = 256
  memory             = 512
  desired_count      = 1
  min_count          = 1
  max_count          = 4
  subnet_ids         = module.vpc.private_subnet_ids
  security_group_ids = [module.vpc.ecs_security_group_id]
  target_group_arn   = module.alb.target_group_arns["frontend"]
  execution_role_arn = module.security.ecs_execution_role_arn
  task_role_arn      = module.security.task_role_arns["frontend"]
  use_fargate_spot   = true
  enable_xray        = false
}

# ─── Observability, SLO Alarms, Budgets & FIS Chaos Engineering ───────────────

module "observability" {
  source = "../../modules/observability"

  project            = var.project
  environment        = local.env
  aws_region         = var.aws_region
  alert_email        = var.alert_email
  monthly_budget_usd = "50"
  alb_arn_suffix     = module.alb.alb_arn_suffix
  ecs_cluster_name   = aws_ecs_cluster.main.name
  ecs_cluster_arn    = aws_ecs_cluster.main.arn
  trip_service_name  = module.ecs_trip_service.service_name
  rds_instance_ids   = [module.rds_user.instance_id, module.rds_trip.instance_id, module.rds_payment.instance_id]
}
