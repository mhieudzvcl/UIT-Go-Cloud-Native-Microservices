variable "aws_region"   { default = "ap-southeast-1" }
variable "db_username"  { sensitive = true }
variable "db_password"  { sensitive = true }
variable "alert_email"  { default = "team@uitgo.example.com" }
