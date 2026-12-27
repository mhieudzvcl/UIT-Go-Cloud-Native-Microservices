/**
 * Application Load Balancer (ALB) Module — Unified API Gateway & WebSocket Entrypoint
 *
 * Mirrors gateway/nginx.conf path-based routing 1:1:
 *   /api/v1/users*, /api/v1/sessions*, /api/v1/driver-profiles* -> user-service:8001
 *   /api/v1/trips*                                              -> trip-service:8002
 *   /api/v1/drivers*                                            -> driver-service:8003
 *   /api/v1/notifications*, /ws*                                -> notification-service:8004
 *   /api/v1/payments*                                           -> payment-service:8005
 *   /* (default)                                                -> frontend:80
 */

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "project"             { type = string }
variable "environment"         { type = string }
variable "vpc_id"              { type = string }
variable "public_subnet_ids"   { type = list(string) }
variable "security_group_id"   { type = string }
variable "acm_certificate_arn" { type = string; default = "" }

locals {
  name_prefix = "${var.project}-${var.environment}"
  tags = {
    Project     = var.project
    Environment = var.environment
    ManagedBy   = "terraform"
  }

  services = {
    user         = { port = 8001, health = "/health", sticky = false }
    trip         = { port = 8002, health = "/health", sticky = false }
    driver       = { port = 8003, health = "/health", sticky = false }
    notification = { port = 8004, health = "/health", sticky = true } # Sticky sessions for WebSockets
    payment      = { port = 8005, health = "/health", sticky = false }
    frontend     = { port = 80,   health = "/health", sticky = false }
  }
}

resource "aws_lb" "main" {
  name               = "${local.name_prefix}-alb"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [var.security_group_id]
  subnets            = var.public_subnet_ids
  idle_timeout       = 300 # Supports long-lived WebSocket connections

  enable_deletion_protection = var.environment == "prod"

  tags = merge(local.tags, { Name = "${local.name_prefix}-alb" })
}

resource "aws_lb_target_group" "services" {
  for_each = local.services

  name        = "${local.name_prefix}-${each.key}-tg"
  port        = each.value.port
  protocol    = "HTTP"
  vpc_id      = var.vpc_id
  target_type = "ip"

  deregistration_delay = 30

  health_check {
    enabled             = true
    path                = each.value.health
    protocol            = "HTTP"
    matcher             = "200"
    interval            = 30
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }

  stickiness {
    enabled         = each.value.sticky
    type            = "lb_cookie"
    cookie_duration = 3600
  }

  tags = merge(local.tags, { Service = each.key })
}

# HTTP Listener (Port 80) — forwards directly (or redirects to HTTPS if ACM cert is supplied)
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = var.acm_certificate_arn != "" ? "redirect" : "forward"
    target_group_arn = var.acm_certificate_arn != "" ? null : aws_lb_target_group.services["frontend"].arn

    dynamic "redirect" {
      for_each = var.acm_certificate_arn != "" ? [1] : []
      content {
        port        = "443"
        protocol    = "HTTPS"
        status_code = "HTTP_301"
      }
    }
  }
}

# Optional HTTPS Listener (Port 443) when domain + ACM cert configured
resource "aws_lb_listener" "https" {
  count             = var.acm_certificate_arn != "" ? 1 : 0
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.acm_certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.services["frontend"].arn
  }
}

locals {
  active_listener_arn = var.acm_certificate_arn != "" ? aws_lb_listener.https[0].arn : aws_lb_listener.http.arn
}

resource "aws_lb_listener_rule" "user_service" {
  listener_arn = local.active_listener_arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.services["user"].arn
  }
  condition {
    path_pattern {
      values = ["/api/v1/users*", "/api/v1/sessions*", "/api/v1/driver-profiles*"]
    }
  }
}

resource "aws_lb_listener_rule" "trip_service" {
  listener_arn = local.active_listener_arn
  priority     = 20
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.services["trip"].arn
  }
  condition {
    path_pattern {
      values = ["/api/v1/trips*"]
    }
  }
}

resource "aws_lb_listener_rule" "driver_service" {
  listener_arn = local.active_listener_arn
  priority     = 30
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.services["driver"].arn
  }
  condition {
    path_pattern {
      values = ["/api/v1/drivers*"]
    }
  }
}

resource "aws_lb_listener_rule" "notification_service" {
  listener_arn = local.active_listener_arn
  priority     = 40
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.services["notification"].arn
  }
  condition {
    path_pattern {
      values = ["/api/v1/notifications*", "/ws*"]
    }
  }
}

resource "aws_lb_listener_rule" "payment_service" {
  listener_arn = local.active_listener_arn
  priority     = 50
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.services["payment"].arn
  }
  condition {
    path_pattern {
      values = ["/api/v1/payments*"]
    }
  }
}

output "alb_arn"          { value = aws_lb.main.arn }
output "alb_arn_suffix"   { value = aws_lb.main.arn_suffix }
output "alb_dns_name"     { value = aws_lb.main.dns_name }
output "target_group_arns" {
  value = { for k, v in aws_lb_target_group.services : k => v.arn }
}
output "target_group_arn_suffixes" {
  value = { for k, v in aws_lb_target_group.services : k => v.arn_suffix }
}
