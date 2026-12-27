variable "project"             { type = string; default = "uitgo" }
variable "aws_region"          { type = string; default = "ap-southeast-1" }
variable "db_username"         { type = string; default = "uitgo_admin" }
variable "db_password"         { type = string; sensitive = true; default = "" }
variable "alert_email"         { type = string; default = "ops@uitgo.example.com" }
variable "image_tag"           { type = string; default = "v1.0.0" }
variable "acm_certificate_arn" { type = string; default = "" }
