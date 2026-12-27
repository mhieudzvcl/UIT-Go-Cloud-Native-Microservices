#!/usr/bin/env bash
set -euo pipefail

ENVIRONMENT="${1:-dev}"
REGION="${2:-ap-southeast-1}"
ALERT_EMAIL="${3:-team@uitgo.example.com}"
IMAGE_TAG="${4:-latest}"

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_DIR="$REPO_ROOT/infrastructure/terraform/environments/$ENVIRONMENT"

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com"

echo "[1/4] Creating ECR repositories via Terraform..."
(cd "$ENV_DIR" && terraform init -upgrade && terraform apply -auto-approve -target=aws_ecr_repository.services -var="aws_region=$REGION" -var="alert_email=$ALERT_EMAIL")

echo "[2/4] Logging into Amazon ECR..."
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"

echo "[3/4] Building & pushing Docker images (linux/amd64)..."
for pair in "user-service:services/user-service" "trip-service:services/trip-service" "driver-service:services/driver-service" "notification-service:services/notification-service" "payment-service:services/payment-service" "frontend:frontend"; do
  NAME="${pair%%:*}"
  DIR="${pair##*:}"
  URI="$REGISTRY/uitgo-$ENVIRONMENT/$NAME:$IMAGE_TAG"
  docker build --platform linux/amd64 -t "$URI" "$REPO_ROOT/$DIR"
  docker push "$URI"
done

echo "[4/4] Applying full Terraform stack..."
(cd "$ENV_DIR" && terraform apply -auto-approve -var="aws_region=$REGION" -var="alert_email=$ALERT_EMAIL" -var="image_tag=$IMAGE_TAG")
(cd "$ENV_DIR" && echo "Live App URL: $(terraform output -raw app_url)")
