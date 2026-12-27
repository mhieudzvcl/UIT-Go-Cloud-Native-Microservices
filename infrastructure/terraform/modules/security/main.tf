/**
 * Security Module (Module C — DevSecOps & Zero Trust)
 *
 * Provisions:
 *   - KMS Customer Managed Key (encryption at rest for RDS, ElastiCache, Secrets Manager)
 *   - AWS Secrets Manager (JWT secret, DB URLs, RabbitMQ AMQPS URL)
 *   - Least-privilege IAM Execution Role & per-service Task Roles
 *   - Optional AWS Cognito User Pool (Identity Perimeter)
 *   - Optional AWS WAFv2 Web ACL (OWASP Top 10 + Rate Limiting on ALB)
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

variable "project"        { type = string }
variable "environment"    { type = string }
variable "alb_arn"        { type = string }
variable "enable_waf"     { type = bool; default = false }
variable "enable_cognito" { type = bool; default = true }

variable "user_db_url"    { type = string; sensitive = true }
variable "trip_db_url"    { type = string; sensitive = true }
variable "payment_db_url" { type = string; sensitive = true }
variable "rabbitmq_url"   { type = string; sensitive = true }

locals {
  services = toset(["user-service", "trip-service", "driver-service", "notification-service", "payment-service", "frontend"])
  tags = {
    Project     = var.project
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}

# ─── KMS Key (Encryption at Rest) ─────────────────────────────────────────────

resource "aws_kms_key" "main" {
  description             = "${var.project}-${var.environment} encryption key"
  deletion_window_in_days = 7
  enable_key_rotation     = true
  tags                    = merge(local.tags, { Name = "${var.project}-${var.environment}-kms" })
}

resource "aws_kms_alias" "main" {
  name          = "alias/${var.project}-${var.environment}"
  target_key_id = aws_kms_key.main.key_id
}

# ─── Secrets Manager ──────────────────────────────────────────────────────────

resource "random_password" "jwt_secret" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "app_secrets" {
  name                    = "${var.project}/${var.environment}/app-secrets"
  description             = "Runtime secrets for UIT-Go microservices"
  kms_key_id              = aws_kms_key.main.arn
  recovery_window_in_days = var.environment == "prod" ? 30 : 0
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "app_secrets" {
  secret_id = aws_secretsmanager_secret.app_secrets.id
  secret_string = jsonencode({
    JWT_SECRET     = random_password.jwt_secret.result
    USER_DB_URL    = var.user_db_url
    TRIP_DB_URL    = var.trip_db_url
    PAYMENT_DB_URL = var.payment_db_url
    RABBITMQ_URL   = var.rabbitmq_url
  })
}

# ─── ECS Execution Role (Pull ECR, Write Logs, Inject Secrets) ────────────────

resource "aws_iam_role" "ecs_execution" {
  name = "${var.project}-${var.environment}-ecs-execution-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })

  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "ecs_execution_managed" {
  role       = aws_iam_role.ecs_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "ecs_execution_secrets" {
  name = "${var.project}-${var.environment}-ecs-secrets-read"
  role = aws_iam_role.ecs_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [aws_secretsmanager_secret.app_secrets.arn]
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = [aws_kms_key.main.arn]
      }
    ]
  })
}

# ─── Per-Service Least-Privilege Task Roles ───────────────────────────────────

resource "aws_iam_role" "task_role" {
  for_each = local.services
  name     = "${var.project}-${var.environment}-${each.key}-task-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })

  tags = merge(local.tags, { Service = each.key })
}

resource "aws_iam_role_policy" "task_observability" {
  for_each = local.services
  name     = "${var.project}-${var.environment}-${each.key}-observability"
  role     = aws_iam_role.task_role[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "xray:PutTraceSegments",
          "xray:PutTelemetryRecords",
          "xray:GetSamplingRules",
          "xray:GetSamplingTargets"
        ]
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = [
          "ssmmessages:CreateControlChannel",
          "ssmmessages:CreateDataChannel",
          "ssmmessages:OpenControlChannel",
          "ssmmessages:OpenDataChannel"
        ]
        Resource = "*"
      }
    ]
  })
}

# ─── Optional AWS Cognito User Pool (Module C) ────────────────────────────────

resource "aws_cognito_user_pool" "main" {
  count = var.enable_cognito ? 1 : 0
  name  = "${var.project}-${var.environment}-users"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length    = 8
    require_lowercase = true
    require_numbers   = true
    require_symbols   = true
    require_uppercase = true
  }

  tags = local.tags
}

resource "aws_cognito_user_pool_client" "app" {
  count        = var.enable_cognito ? 1 : 0
  name         = "${var.project}-${var.environment}-client"
  user_pool_id = aws_cognito_user_pool.main[0].id

  explicit_auth_flows = [
    "ALLOW_USER_PASSWORD_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
    "ALLOW_USER_SRP_AUTH"
  ]
}

# ─── Optional AWS WAFv2 on ALB (Module C) ─────────────────────────────────────

resource "aws_wafv2_web_acl" "alb" {
  count       = var.enable_waf ? 1 : 0
  name        = "${var.project}-${var.environment}-waf"
  description = "OWASP & Rate-Limiting protection for UIT-Go ALB"
  scope       = "REGIONAL"

  default_action {
    allow {}
  }

  rule {
    name     = "RateLimitPerIP"
    priority = 1
    action {
      block {}
    }
    statement {
      rate_based_statement {
        limit              = 2000
        aggregate_key_type = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.project}-${var.environment}-rate-limit"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "AWSManagedRulesCommonRuleSet"
    priority = 2
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.project}-${var.environment}-common-rules"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${var.project}-${var.environment}-waf"
    sampled_requests_enabled   = true
  }

  tags = local.tags
}

resource "aws_wafv2_web_acl_association" "alb" {
  count        = var.enable_waf ? 1 : 0
  resource_arn = var.alb_arn
  web_acl_arn  = aws_wafv2_web_acl.alb[0].arn
}

output "kms_key_arn"             { value = aws_kms_key.main.arn }
output "app_secrets_arn"         { value = aws_secretsmanager_secret.app_secrets.arn }
output "ecs_execution_role_arn"  { value = aws_iam_role.ecs_execution.arn }
output "task_role_arns"          { value = { for k, v in aws_iam_role.task_role : k => v.arn } }
output "cognito_user_pool_id"    { value = var.enable_cognito ? aws_cognito_user_pool.main[0].id : null }
output "cognito_client_id"       { value = var.enable_cognito ? aws_cognito_user_pool_client.app[0].id : null }
