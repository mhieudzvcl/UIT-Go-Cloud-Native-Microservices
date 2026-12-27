# ADR-006: Zero Trust Network Design & SSM Session Manager vs Bastion Host

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
Microservices handle PII (emails, phone numbers, GPS history) and financial payment records. Any exposed database or poorly segmented container network is a critical breach vector.

## Decision
Enforce **Zero Trust defense-in-depth**:
1. **3-Tier VPC Segmentation:** Public Subnets (ALB/NAT only), Private Subnets (ECS + Amazon MQ), Isolated Database Subnets (RDS + ElastiCache with zero internet route + restrictive Network ACLs).
2. **Security Group Chaining:** Every tier only accepts traffic from the exact upstream Security Group on exact ports (`ALB -> ECS 8001-8005 -> RDS 5432 / Redis 6379 / MQ 5671`).
3. **AWS Secrets Manager + KMS:** Zero hardcoded credentials in source code or task definitions; injected securely at container start.
4. **ECS Exec (SSM Session Manager)** instead of a public Bastion Host for operational debugging.

## Alternatives Considered
- **Public Bastion Host (EC2 Jump Box):** Familiar SSH workflow, but introduces a publicly reachable attack surface, SSH key rotation burden, and extra EC2 cost.

## Trade-offs
- **Gained:** Zero open SSH ports (`22`), full IAM authorization + CloudTrail audit log of every debug session, minimal blast radius if a single service is compromised.
- **Paid:** Higher developer friction when inspecting private RDS instances locally (requires SSM port forwarding via ECS Exec) and slightly higher initial Terraform complexity.
