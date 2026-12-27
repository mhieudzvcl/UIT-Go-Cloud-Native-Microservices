# Disaster Recovery (DR) & Chaos Engineering Runbook (Module B)

## 1. Recovery Objectives (RTO & RPO)

| Failure Scenario | Architecture Mechanism | Target RTO | Target RPO |
|------------------|------------------------|------------|------------|
| Single ECS Task Crash | ALB HealthCheck + ECS Service Scheduler Auto-Healing | **< 45 seconds** | **0 (Stateless)** |
| Single Availability Zone Outage (Prod) | Multi-AZ ALB + Multi-AZ ECS + RDS Multi-AZ Failover + Multi-AZ Redis | **60 – 120 seconds** | **0 seconds** |
| Accidental Bad Deployment | ECS Deployment Circuit Breaker Automatic Rollback | **< 2 minutes** | **0** |
| Full AWS Region Outage (`ap-southeast-1`) | Cross-Region RDS Automated Snapshot Copy + Terraform IaC Rebuild in `ap-northeast-1` | **≤ 30 minutes** | **≤ 15 minutes** |

---

## 2. Executing Chaos Engineering Experiment (AWS FIS)

Terraform provisions an **AWS Fault Injection Simulator (FIS)** experiment template (`fis_chaos_template` output) that stops 1 running `trip-service` task while enforcing an automatic stop condition on ALB 5XX errors.

### Prerequisites
Deploy with `desired_count = 2` so at least 1 healthy task serves live traffic during task termination:
```powershell
.\scripts\aws-deploy.ps1 -Environment dev -DesiredCount 2
```

### Run the Chaos Drill
1. Start continuous k6 traffic against the live ALB:
   ```bash
   k6 run --env BASE_URL=http://<ALB_DNS> load-testing/k6/full-flow.js
   ```
2. Trigger the AWS FIS experiment:
   ```bash
   aws fis start-experiment --experiment-template-id <FIS_TEMPLATE_ID> --region ap-southeast-1
   ```
3. Observe in AWS Console (ECS Events + CloudWatch SLO Dashboard):
   - ALB drains the stopped task and routes 100% traffic to the surviving AZ task.
   - ECS Service Scheduler detects `runningCount < desiredCount` and launches a replacement Fargate task within ~45 seconds.
   - k6 error rate stays `< 0.5%` (within Error Budget).

---

## 3. Cross-Region Disaster Recovery Drill (`ap-southeast-1` → `ap-northeast-1`)

### Step 1: Copy Latest RDS Snapshots to DR Region (`ap-northeast-1`)
```bash
for DB in uitgo-prod-user-db uitgo-prod-trip-db uitgo-prod-payment-db; do
  SNAP_ARN=$(aws rds describe-db-snapshots \
    --region ap-southeast-1 \
    --db-instance-identifier "$DB" \
    --snapshot-type automated \
    --query 'reverse(sort_by(DBSnapshots, &SnapshotCreateTime))[0].DBSnapshotArn' \
    --output text)

  aws rds copy-db-snapshot \
    --region ap-northeast-1 \
    --source-region ap-southeast-1 \
    --source-db-snapshot-identifier "$SNAP_ARN" \
    --target-db-snapshot-identifier "${DB}-dr-$(date +%Y%m%d%H%M)" \
    --copy-tags
done
```

### Step 2: Provision Full Infrastructure in DR Region via Terraform IaC
```powershell
.\scripts\aws-deploy.ps1 -Environment prod -Region ap-northeast-1 -AlertEmail ops@uitgo.example.com
```

### Step 3: Restore Data & Cutover DNS
1. Restore the copied snapshots (or import SQL dumps) into the newly provisioned RDS instances in `ap-northeast-1`.
2. Run end-to-end verification:
   ```powershell
   .\scripts\smoke-test.ps1 -BaseUrl http://<DR_ALB_DNS>
   ```
3. Update Route 53 DNS record to point to the `ap-northeast-1` ALB DNS name.
