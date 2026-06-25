# Module C — Security Threat Model (STRIDE)

## Data Flow Diagram (DFD)

```
[Passenger App] ──HTTPS──► [ALB] ──HTTP──► [UserService]  ──SQL──► [PostgreSQL Users DB]
                                     │
                                     ├──────────────────► [TripService]  ──SQL──► [PostgreSQL Trips DB]
                                     │                         │
                                     │                    [RabbitMQ]
                                     │                    /    |    \
                                     ├──────────────────►[DriverSvc] [NotifSvc] [PaymentSvc]
                                     │                    └──Redis──┘
                                     │
[Driver App] ──HTTPS──────────────────┘

Trust Boundaries:
  [Internet] ──ALB──► [Public] — only HTTPS
  [Public] → [Private] — only from SG rules
  [Private] → [Database] — only PostgreSQL/Redis ports
```

---

## STRIDE Threat Analysis

### S — Spoofing

| Threat | Component | Risk | Mitigation |
|--------|-----------|------|------------|
| JWT token forgery | All services | High | Strong secret, RS256 in prod |
| Driver spoofs passenger location | DriverService | Medium | Bind driverID to JWT claim |
| API replay attack | UserService /login | Medium | Rate limiting (10 req/15min) |

**Controls implemented:**
- JWT with expiry (7 days)
- Rate limiting on auth endpoints
- bcrypt with cost=12 for password hashing

### T — Tampering

| Threat | Component | Risk | Mitigation |
|--------|-----------|------|------------|
| Modify fare in transit | TripService | High | TLS (in transit), server-side fare calc |
| Tamper RabbitMQ messages | Event Bus | Medium | Message signature (HMAC) in prod |
| SQL Injection | All DB services | High | Prisma ORM (parameterized queries) |

**Controls implemented:**
- Prisma ORM: all queries parameterized
- TLS for all inter-service communication
- KMS encryption at rest for RDS

### R — Repudiation

| Threat | Component | Risk | Mitigation |
|--------|-----------|------|------------|
| Driver denies accepting trip | TripService | Medium | Audit log of all state transitions |
| Dispute over fare amount | PaymentService | Medium | Immutable payment records in DB |

**Controls implemented:**
- Immutable trip status history
- Payment records with timestamp and amount

### I — Information Disclosure

| Threat | Component | Risk | Mitigation |
|--------|-----------|------|------------|
| Password in logs | UserService | Critical | Never log passwords, use bcrypt |
| DB connection string in env | All services | High | AWS Secrets Manager in prod |
| Passenger sees other passengers | TripService | High | Row-level authorization checks |

**Controls implemented:**
- Secrets via AWS Secrets Manager
- No PII in CloudWatch logs
- Auth checks on all passenger-specific routes

### D — Denial of Service

| Threat | Component | Risk | Mitigation |
|--------|-----------|------|------------|
| API flood | UserService | Medium | Rate limiting, WAF |
| Location spam from fake drivers | DriverService | Medium | JWT auth on location updates |
| RabbitMQ flood | All services | Medium | prefetch=1, dead-letter queue |

**Controls implemented:**
- express-rate-limit on all public endpoints
- Stricter rate limit on /sessions (auth brute force)
- AWS WAF on ALB (production)

### E — Elevation of Privilege

| Threat | Component | Risk | Mitigation |
|--------|-----------|------|------------|
| Passenger accesses driver endpoints | All services | High | Role-based authorization |
| Task role escalation | ECS | Medium | Least-privilege IAM per service |
| Container escape | ECS Fargate | Low | Fargate: no host access |

**Controls implemented:**
- JWT role claims: PASSENGER, DRIVER, ADMIN
- Role-based `authorize()` middleware
- Separate IAM task roles per service
- Non-root containers (UID 1001)

---

## Network Security Design

```
Internet
   │ (443 only)
   ▼
[AWS WAF] ──filter── [ALB]
                       │
           ┌───────────┴────────────┐
           │    PRIVATE SUBNET       │
           │  [ECS Fargate Tasks]    │
           │  Security Group: ecs-sg │
           │  Only receives from ALB │
           └───────────┬────────────┘
                       │ (5432, 6379 only)
           ┌───────────┴────────────┐
           │   DATABASE SUBNET       │
           │   RDS + ElastiCache     │
           │   No outbound internet  │
           └────────────────────────┘
```

### IAM Principle of Least Privilege

Each ECS task has its own IAM role with ONLY what it needs:

```json
// user-service task role
{
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "secretsmanager:GetSecretValue"
      ],
      "Resource": "arn:aws:secretsmanager:*:*:secret:uitgo/user-service/*"
    },
    {
      "Effect": "Allow",
      "Action": ["xray:PutTraceSegments"],
      "Resource": "*"
    }
  ]
}
```

---

## Trade-offs

| Decision | Security Benefit | Operational Cost |
|----------|-----------------|-----------------|
| All DBs in private subnet | No direct internet access | Need bastion host or SSM for debugging |
| KMS encryption at rest | Data protected if disk stolen | ~1-2ms added write latency |
| Secrets Manager rotation | Rotating credentials | Lambda + code handling rotation |
| WAF on ALB | Blocks common attacks | $20/month + $0.60/million requests |
| Multi-AZ RDS | HA + data durability | 2x cost |

**Decision: Bastion Host vs SSM Session Manager**
- Bastion host: Familiar, but is itself an attack surface
- SSM Session Manager: No open ports, audit trail in CloudTrail, no SSH key management
- **Choice: SSM Session Manager** — zero open ports, better audit trail
