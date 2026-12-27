# ADR-005: RDS High Availability (Single-AZ vs Multi-AZ) & Disaster Recovery Strategy

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
PostgreSQL stores core transactional records (users, trips, ratings, payments). Database downtime halts booking and revenue recording.

## Decision
Use environment-specific HA profiles parameterized in Terraform (`modules/rds`):
- **Production (`environments/prod`):** **Multi-AZ RDS** (`multi_az = true`) + **TripService Read Replica** + 14–30 day automated backups.
- **Development (`environments/dev`):** **Single-AZ RDS** (`multi_az = false`) + 3-day backups for cost efficiency.

## Trade-offs Comparison
| Metric | Single-AZ (`dev`) | Multi-AZ (`prod`) |
|--------|-------------------|-------------------|
| Monthly RDS Cost | 1x (baseline) | ~2x (+100%) |
| Write Latency | Baseline | +3–8ms (synchronous standby replication) |
| Availability SLA | ~99.5% | 99.95% – 99.99% |
| AZ Outage RTO | 15–30 minutes (snapshot restore) | 60–120 seconds (automatic DNS failover) |
| AZ Outage RPO | Up to 5 minutes | ~0 seconds (zero data loss) |

## Disaster Recovery (Cross-Region)
For full AWS Region outage, we use a **Pilot Light / Backup & Restore IaC strategy**: copy automated RDS snapshots cross-region (`ap-southeast-1` → `ap-northeast-1`) and run `terraform apply -var="aws_region=ap-northeast-1"` from version-controlled IaC, achieving **RTO ≤ 30 minutes** and **RPO ≤ 15 minutes** without paying 2x idle multi-region compute costs.
