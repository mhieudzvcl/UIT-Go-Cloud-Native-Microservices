<#
.SYNOPSIS
  End-to-end automated deployment of UIT-Go onto AWS:
    1. Creates ECR repositories via Terraform
    2. Builds & pushes all 6 Docker images (linux/amd64) to ECR
    3. Provisions full AWS infrastructure (VPC, RDS, Redis, Amazon MQ, ALB, ECS Fargate, CloudWatch, Budgets, FIS)
    4. Prints live Web Demo UI & API Gateway URL
#>
param(
  [ValidateSet("dev", "prod")]
  [string]$Environment = "dev",
  [string]$Region = "ap-southeast-1",
  [string]$AlertEmail = "team@uitgo.example.com",
  [string]$ImageTag = "latest",
  [int]$DesiredCount = 1
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
$EnvDir = Join-Path $RepoRoot "infrastructure\terraform\environments\$Environment"

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  UIT-Go Cloud-Native AWS Deployment ($Environment)" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan

# 1. Verify prerequisites
$Identity = aws sts get-caller-identity --output json | ConvertFrom-Json
$AccountId = $Identity.Account
$Registry = "$AccountId.dkr.ecr.$Region.amazonaws.com"
Write-Host "[1/5] AWS Account: $AccountId | Region: $Region" -ForegroundColor Green

# 2. Initialize Terraform & create ECR repos first (avoids ECS image-not-found race)
Push-Location $EnvDir
try {
  Write-Host "[2/5] Initializing Terraform & creating ECR repositories..." -ForegroundColor Cyan
  terraform init -upgrade
  terraform apply -auto-approve `
    -target=aws_ecr_repository.services `
    -var="aws_region=$Region" `
    -var="alert_email=$AlertEmail" `
    -var="image_tag=$ImageTag"
} finally {
  Pop-Location
}

# 3. Docker login to Amazon ECR
Write-Host "[3/5] Logging into Amazon ECR ($Registry)..." -ForegroundColor Cyan
$EcrPassword = aws ecr get-login-password --region $Region
$EcrPassword | docker login --username AWS --password-stdin $Registry

# 4. Build & push all 6 containers (linux/amd64 for ECS Fargate)
Write-Host "[4/5] Building & pushing Docker images to ECR..." -ForegroundColor Cyan
$Services = @(
  @{ Name = "user-service";         Path = "services\user-service" },
  @{ Name = "trip-service";         Path = "services\trip-service" },
  @{ Name = "driver-service";       Path = "services\driver-service" },
  @{ Name = "notification-service"; Path = "services\notification-service" },
  @{ Name = "payment-service";      Path = "services\payment-service" },
  @{ Name = "frontend";             Path = "frontend" }
)

foreach ($svc in $Services) {
  $RepoUri = "$Registry/uitgo-$Environment/$($svc.Name):$ImageTag"
  $ContextPath = Join-Path $RepoRoot $svc.Path
  Write-Host "  -> Building $($svc.Name) -> $RepoUri" -ForegroundColor Yellow
  docker build --platform linux/amd64 -t $RepoUri $ContextPath
  if ($LASTEXITCODE -ne 0) { throw "Docker build failed for $($svc.Name)" }
  docker push $RepoUri
  if ($LASTEXITCODE -ne 0) { throw "Docker push failed for $($svc.Name)" }
}

# 5. Provision complete AWS infrastructure
Push-Location $EnvDir
try {
  Write-Host "[5/5] Applying complete Terraform stack (VPC, RDS, Redis, Amazon MQ, ALB, ECS, CloudWatch)..." -ForegroundColor Cyan
  Write-Host "      Note: RDS + ElastiCache + Amazon MQ initial creation takes ~10-15 minutes." -ForegroundColor DarkYellow
  terraform apply -auto-approve `
    -var="aws_region=$Region" `
    -var="alert_email=$AlertEmail" `
    -var="image_tag=$ImageTag" `
    -var="desired_count=$DesiredCount"

  $AppUrl = terraform output -raw app_url
  $DashboardUrl = terraform output -raw cloudwatch_dashboard
  $FisId = terraform output -raw fis_chaos_template

  Write-Host ""
  Write-Host "=====================================================" -ForegroundColor Green
  Write-Host "  DEPLOYMENT COMPLETE!" -ForegroundColor Green
  Write-Host "=====================================================" -ForegroundColor Green
  Write-Host "  Live Web Demo & API URL : $AppUrl" -ForegroundColor White
  Write-Host "  CloudWatch SLO Dashboard: $DashboardUrl" -ForegroundColor White
  Write-Host "  AWS FIS Chaos Template  : $FisId" -ForegroundColor White
  Write-Host ""
  Write-Host "  Run smoke test: .\scripts\smoke-test.ps1 -BaseUrl $AppUrl" -ForegroundColor Cyan
  Write-Host "  Destroy when done (stop billing): .\scripts\aws-destroy.ps1 -Environment $Environment" -ForegroundColor Yellow
} finally {
  Pop-Location
}
