variable "project" {
  type    = string
  default = "uitgo"
}

variable "aws_region" {
  type    = string
  default = "ap-southeast-1"
}

variable "db_username" {
  type    = string
  default = "uitgo_admin"
}

variable "db_password" {
  type        = string
  sensitive   = true
  default     = ""
  description = "Leave empty to auto-generate a secure 24-character password stored in AWS Secrets Manager"
}

variable "alert_email" {
  type        = string
  default     = "team@uitgo.example.com"
  description = "Email address for CloudWatch SLO & AWS Budget alerts"
}

variable "image_tag" {
  type    = string
  default = "latest"
}

variable "desired_count" {
  type        = number
  default     = 1
  description = "Tasks per microservice (set to 2 when testing Module B Chaos/FIS zero-downtime failover)"
}

variable "enable_waf" {
  type        = bool
  default     = false
  description = "Attach AWS WAFv2 Web ACL to ALB (~$6/mo + rules)"
}

variable "enable_xray" {
  type        = bool
  default     = true
  description = "Run AWS X-Ray daemon sidecar for distributed tracing (Module D)"
}

variable "enable_trip_read_replica" {
  type        = bool
  default     = false
  description = "Provision PostgreSQL Read Replica for TripService (Module A)"
}

variable "acm_certificate_arn" {
  type        = string
  default     = ""
  description = "Optional ACM TLS Certificate ARN for HTTPS listener on ALB"
}
