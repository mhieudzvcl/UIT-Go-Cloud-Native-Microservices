<#
.SYNOPSIS
  Bootstraps Terraform Remote State (S3 bucket + DynamoDB lock table) on AWS
  and writes backend.tf for the chosen environment (dev or prod).
#>
param(
  [ValidateSet("dev", "prod")]
  [string]$Environment = "dev",
  [string]$Region = "ap-southeast-1"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
$BootstrapDir = Join-Path $RepoRoot "infrastructure\terraform\bootstrap"
$EnvDir = Join-Path $RepoRoot "infrastructure\terraform\environments\$Environment"

Write-Host "==> Checking AWS credentials..." -ForegroundColor Cyan
aws sts get-caller-identity | Out-Null

Write-Host "==> Provisioning Terraform Remote State (S3 + DynamoDB) in $Region..." -ForegroundColor Cyan
Push-Location $BootstrapDir
try {
  terraform init
  terraform apply -auto-approve -var="aws_region=$Region"
  $Bucket = terraform output -raw state_bucket_name
  $LockTable = terraform output -raw lock_table_name
} finally {
  Pop-Location
}

$BackendContent = @"
terraform {
  backend "s3" {
    bucket         = "$Bucket"
    key            = "$Environment/terraform.tfstate"
    region         = "$Region"
    encrypt        = true
    dynamodb_table = "$LockTable"
  }
}
"@

$BackendPath = Join-Path $EnvDir "backend.tf"
Set-Content -Path $BackendPath -Value $BackendContent -Encoding UTF8
Write-Host "==> Wrote $BackendPath" -ForegroundColor Green
Write-Host "    Bucket: $Bucket | Lock Table: $LockTable" -ForegroundColor Green
