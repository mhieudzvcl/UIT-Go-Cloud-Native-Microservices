output "app_url" {
  description = "Live UIT-Go Web Demo & Unified API URL (AWS ALB)"
  value       = var.acm_certificate_arn != "" ? "https://${module.alb.alb_dns_name}" : "http://${module.alb.alb_dns_name}"
}

output "alb_dns_name" {
  value = module.alb.alb_dns_name
}

output "vpc_id" {
  value = module.vpc.vpc_id
}

output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "ecr_urls" {
  value = { for k, v in aws_ecr_repository.services : k => v.repository_url }
}

output "user_db_endpoint"    { value = module.rds_user.endpoint }
output "trip_db_endpoint"    { value = module.rds_trip.endpoint }
output "payment_db_endpoint" { value = module.rds_payment.endpoint }
output "redis_endpoint"      { value = module.redis.primary_endpoint }
output "rabbitmq_console"    { value = module.mq.console_url }
output "cognito_user_pool"   { value = module.security.cognito_user_pool_id }
output "cloudwatch_dashboard" { value = module.observability.dashboard_url }
output "fis_chaos_template"   { value = module.observability.fis_experiment_template_id }
