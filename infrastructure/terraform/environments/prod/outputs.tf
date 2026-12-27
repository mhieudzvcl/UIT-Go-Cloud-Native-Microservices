output "app_url"              { value = var.acm_certificate_arn != "" ? "https://${module.alb.alb_dns_name}" : "http://${module.alb.alb_dns_name}" }
output "alb_dns_name"         { value = module.alb.alb_dns_name }
output "ecs_cluster_name"     { value = aws_ecs_cluster.main.name }
output "ecr_urls"             { value = { for k, v in aws_ecr_repository.services : k => v.repository_url } }
output "trip_replica_endpoint" { value = module.rds_trip.replica_endpoint }
output "cloudwatch_dashboard" { value = module.observability.dashboard_url }
output "fis_chaos_template"   { value = module.observability.fis_experiment_template_id }
