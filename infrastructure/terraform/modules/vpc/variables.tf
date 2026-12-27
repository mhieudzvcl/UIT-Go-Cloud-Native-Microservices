variable "vpc_cidr" {
  type        = string
  default     = "10.0.0.0/16"
  description = "VPC CIDR block"
}

variable "environment" {
  type        = string
  description = "Environment name (dev, prod)"
}

variable "project" {
  type        = string
  default     = "uitgo"
}

variable "aws_region" {
  type        = string
  default     = "ap-southeast-1"
}

variable "single_nat_gateway" {
  type        = bool
  default     = true
  description = "Use 1 NAT Gateway in dev to save ~$32/month; set false in prod for Multi-AZ NAT HA"
}

variable "enable_flow_logs" {
  type        = bool
  default     = true
  description = "Enable VPC Flow Logs to CloudWatch (Module C/D)"
}
