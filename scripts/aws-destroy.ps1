<#
.SYNOPSIS
  Safely destroys all UIT-Go AWS resources in the target environment to stop billing immediately.
#>
param(
  [ValidateSet("dev", "prod")]
  [string]$Environment = "dev",
  [string]$Region = "ap-southeast-1"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\.."
$EnvDir = Join-Path $RepoRoot "infrastructure\terraform\environments\$Environment"

Write-Host "WARNING: This will DESTROY all AWS resources for uitgo-$Environment in $Region!" -ForegroundColor Red
$Confirm = Read-Host "Type 'DESTROY' to confirm"
if ($Confirm -ne "DESTROY") {
  Write-Host "Aborted." -ForegroundColor Yellow
  exit 0
}

Push-Location $EnvDir
try {
  terraform destroy -auto-approve -var="aws_region=$Region"
  Write-Host "==> All AWS resources for uitgo-$Environment destroyed successfully!" -ForegroundColor Green
} finally {
  Pop-Location
}
