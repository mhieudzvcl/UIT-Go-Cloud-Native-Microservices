# ADR-004: Container Orchestration — AWS ECS Fargate vs EKS vs Self-Managed EC2

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
UIT-Go runs 6 containerized services (5 microservices + Web Demo frontend) requiring Multi-AZ deployment, auto-scaling, rolling updates with auto-rollback, and minimal operational overhead.

## Decision
Deploy on **AWS ECS with Fargate (and Fargate Spot)**, integrated with ALB, AWS Cloud Map, Secrets Manager, and CloudWatch Container Insights.

## Alternatives Considered
- **Amazon EKS (Kubernetes):** Industry-standard portability and rich ecosystem, but incurs a fixed $73/month control plane fee before running a single pod, plus high YAML/Helm/Ingress/IAM-IRSA operational complexity.
- **Self-Managed EC2 + Docker Compose:** Lowest raw compute cost for tiny dev stacks, but lacks native Multi-AZ auto-healing, rolling zero-downtime deployments, and requires OS patching and host security management.

## Trade-offs
- **Gained:** Zero control-plane fee, zero server patching, strong container isolation (Firecracker microVMs), native AWS IAM Task Roles per service, native Deployment Circuit Breaker rollback, and up to 70% savings with Fargate Spot.
- **Paid:** AWS vendor lock-in (ECS Task Definitions instead of portable Kubernetes manifests), slightly higher per-vCPU on-demand cost compared to fully packed EC2 instances.
