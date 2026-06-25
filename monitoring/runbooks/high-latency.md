# Runbook: High Latency — TripService

**Severity**: P2 (SLO at risk)  
**Trigger**: `uitgo-trip-latency-high` alarm fires  
**SLO**: Trip creation p95 < 200ms

---

## Immediate Triage (5 minutes)

### 1. Check X-Ray Service Map
```
AWS Console → X-Ray → Service Map
Look for: Red/orange nodes indicating high latency services
```

### 2. Check CloudWatch Dashboard
```
Dashboard: uitgo-main
Panel: "TripService — p95 Latency"
Look for: Latency spike start time, affected operations
```

### 3. Check Error Rate
```bash
# AWS CLI query
aws cloudwatch get-metric-statistics \
  --namespace UIT-Go/TripService \
  --metric-name 5xxErrorRate \
  --start-time $(date -u -d '1 hour ago' '+%Y-%m-%dT%H:%M:%S') \
  --end-time $(date -u '+%Y-%m-%dT%H:%M:%S') \
  --period 300 \
  --statistics Average
```

---

## Investigation (15 minutes)

### A. Database Slow Queries
```bash
# Check RDS Performance Insights
aws pi get-resource-metrics \
  --service-type RDS \
  --identifier db-XXXXXXXXX \
  --metric-queries '[{"Metric":"db.load.avg","GroupBy":{"Group":"db.sql"}}]' \
  --start-time $(date -u -d '1 hour ago' '+%Y-%m-%dT%H:%M:%S') \
  --end-time $(date -u '+%Y-%m-%dT%H:%M:%S') \
  --period-in-seconds 60
```

Common causes:
- Missing index on `trips.status` or `trips.passenger_id` → Add index
- N+1 query in trip listing → Add Prisma `include` optimization
- Connection pool exhausted → Increase `connection_limit` in DATABASE_URL

### B. RabbitMQ Queue Backup
```bash
# Check queue depth (if high, messages backing up)
curl -u guest:guest http://rabbitmq:15672/api/queues/%2F/trip-service.trip.accepted
# Look for: messages_ready > 1000 indicates consumer too slow
```

### C. ECS CPU/Memory
```bash
aws ecs describe-services \
  --cluster uitgo-dev \
  --services uitgo-trip-service \
  --query 'services[0].{running:runningCount,desired:desiredCount,status:status}'
```

---

## Mitigation Options

| Root Cause | Fix | Time |
|------------|-----|------|
| DB slow queries | Add missing index | 5 min |
| DB connection pool | Scale RDS or increase pool | 10 min |
| CPU bottleneck | ECS Auto Scaling (manual trigger) | 2 min |
| Memory pressure | Increase task memory in Terraform | 15 min |
| RabbitMQ backup | Scale consumer replicas | 5 min |

### Manual Scale-Out
```bash
aws ecs update-service \
  --cluster uitgo-dev \
  --service uitgo-trip-service \
  --desired-count 5
```

---

## Post-Incident

1. Write incident report within 24h
2. Update error budget tracker
3. Add missing index / fix to backlog
4. Review Auto Scaling policies
