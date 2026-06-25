# Module D — SLOs/SLIs/Error Budget Definition

## Service Level Objectives (SLOs)

### UserService
| SLI | Target | Measurement Window |
|-----|--------|-------------------|
| Registration API availability | > 99.9% | 30 days |
| Login API p95 latency | < 200ms | 1 hour rolling |
| Registration API p95 latency | < 300ms | 1 hour rolling |

### TripService (Most Critical)
| SLI | Target | Measurement Window |
|-----|--------|-------------------|
| Trip creation success rate | > 99.5% | 30 days |
| Trip creation p95 latency | < 200ms | 1 hour rolling |
| Trip state update p95 latency | < 100ms | 1 hour rolling |
| Trip cancellation p99 latency | < 500ms | 1 hour rolling |

### DriverService
| SLI | Target | Measurement Window |
|-----|--------|-------------------|
| Location update p95 latency | < 50ms | 1 hour rolling |
| Driver search p95 latency | < 150ms | 1 hour rolling |
| Location update success rate | > 99.9% | 30 days |

### NotificationService
| SLI | Target | Measurement Window |
|-----|--------|-------------------|
| WebSocket message delivery latency | < 500ms | 1 hour rolling |
| Connected client count | N/A — informational | Real-time |

### PaymentService
| SLI | Target | Measurement Window |
|-----|--------|-------------------|
| Payment processing success rate | > 99.5% | 30 days |
| Payment API p95 latency | < 500ms | 1 hour rolling |

---

## Error Budget Calculation

### TripService (99.5% SLO)
```
Error Budget = 100% - 99.5% = 0.5%
Per 30 days = 0.5% × 30 × 24 × 60 = 216 minutes of downtime allowed
Per week = 50.4 minutes

Alert threshold: Burn rate > 5x (burn through budget in 6 days instead of 30)
```

### DriverService Location (99.9% SLO)
```
Error Budget = 0.1%
Per 30 days = 43.2 minutes
Alert: Burn rate > 10x for 5 min window
```

---

## CloudWatch Alarms (Terraform)

```hcl
# Trip creation success rate alarm
resource "aws_cloudwatch_metric_alarm" "trip_error_rate" {
  alarm_name          = "uitgo-trip-error-rate-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "5xxErrorRate"
  namespace           = "UIT-Go/TripService"
  period              = 300
  statistic           = "Average"
  threshold           = 0.5  # 0.5% = SLO violation threshold
  alarm_description   = "Trip service 5xx error rate exceeds SLO"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# Driver location latency alarm
resource "aws_cloudwatch_metric_alarm" "driver_latency" {
  alarm_name          = "uitgo-driver-latency-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "p95_latency"
  namespace           = "UIT-Go/DriverService"
  period              = 60
  statistic           = "p95"
  threshold           = 50  # 50ms SLO
  alarm_description   = "Driver location update p95 latency exceeds 50ms SLO"
}
```

---

## X-Ray Distributed Tracing Setup

```typescript
// Add to each Node.js service entry point:
import AWSXRay from 'aws-xray-sdk-core';
import AWSXRayExpress from 'aws-xray-sdk-express';

AWSXRay.config([AWSXRay.plugins.ECSPlugin]);

app.use(AWSXRayExpress.openSegment('user-service'));
// ... routes ...
app.use(AWSXRayExpress.closeSegment());
```

```go
// Add to Go DriverService:
// Use aws-xray-sdk-go
xray.Configure(xray.Config{
  ServiceVersion: "1.0.0",
  LogLevel:       "warn",
})
router.Use(xray.Handler(xray.NewFixedSegmentNamer("driver-service"), router))
```

---

## Dashboard JSON (CloudWatch)

Import `monitoring/dashboards/uitgo-main.json` into CloudWatch.

Widgets:
1. Trip creation rate + error rate
2. Driver search latency (p50, p95, p99)
3. Active WebSocket connections
4. Payment success rate
5. SLO burn rate per service
6. X-Ray service map
