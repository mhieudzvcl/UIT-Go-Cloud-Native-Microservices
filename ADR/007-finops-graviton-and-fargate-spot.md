# ADR-007: FinOps Cost Optimization — Graviton, Fargate Spot & S3 Gateway Endpoint

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
Running a full microservices platform on AWS (VPC, NAT, 3 RDS instances, Redis, RabbitMQ, ALB, 6 ECS services) can quickly exceed student/startup budgets if provisioned naively with default x86 On-Demand instances and Multi-AZ NAT Gateways in dev.

## Decision
Implement four measurable FinOps optimizations directly in Terraform:
1. **AWS Graviton (ARM64) for Data Tier:** Use `db.t4g.micro` (RDS) and `cache.t4g.micro` (ElastiCache) instead of `t3.micro`.
2. **ECS Fargate Spot Capacity Provider:** 70% `FARGATE_SPOT` / 30% `FARGATE` in dev (and 40% Spot for stateless `driver-service` in prod).
3. **Single NAT Gateway in Dev + Free S3 Gateway VPC Endpoint:** Eliminates a second ~$32/mo NAT Gateway in dev and routes ECR image pulls over the free S3 Gateway Endpoint (zero NAT data-processing fees).
4. **Consistent Cost Allocation Tags + AWS Budgets:** Every resource tagged with `Project`, `Environment`, `Service`, `CostCenter`; automatic email alert at 80% actual / 100% forecasted of `$50/mo` (dev).

## Quantified Impact (Estimated Monthly Dev Cost)
| Component | Naive Setup (x86 / 2 NAT / On-Demand) | Optimized Setup (Graviton / Spot / 1 NAT) | Savings |
|-----------|---------------------------------------|-------------------------------------------|---------|
| NAT Gateways | 2 × $32.85 = $65.70 | 1 × $32.85 = $32.85 | **-50%** |
| 3× RDS PostgreSQL | 3 × `db.t3.micro` ($43.80) | 3 × `db.t4g.micro` ($35.04) | **-20%** |
| ElastiCache Redis | `cache.t3.micro` ($12.41) | `cache.t4g.micro` ($10.95) | **-12%** |
| 6× ECS Fargate (0.25vCPU/0.5GB) | On-Demand (~$65.00) | 70% Spot / 30% On-Demand (~$32.00) | **-51%** |
| **Total (if left running 24/7)** | **~$225/month** | **~$145/month (~$4.80/day)** | **~36%** |

*Note: Using `scripts/aws-destroy.ps1` after demo/testing sessions reduces real student out-of-pocket spend to ~$2–$5 total for the entire semester!*

## Trade-offs
- **Gained:** Substantial cloud bill reduction with zero architectural compromise; full observability of cost per microservice.
- **Paid:** Fargate Spot tasks can receive a 2-minute interruption notice from AWS (mitigated by graceful `SIGTERM` handlers, ALB draining, and 30% On-Demand baseline); single NAT Gateway in dev creates an AZ dependency (acceptable for dev, disabled in `prod`).
