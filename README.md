# UIT-Go — Cloud-Native Microservices Platform

# Nền tảng ứng dụng gọi xe cloud-native theo kiến trúc microservices

[![CI](https://github.com/your-org/uit-go/actions/workflows/ci.yml/badge.svg)](https://github.com/your-org/uit-go/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Tổng quan Kiến trúc

```
Internet
    │ HTTPS
    ▼
[AWS ALB]
    │
    ├──► UserService        (Node.js + TypeScript + PostgreSQL)  :8001
    ├──► TripService        (Node.js + TypeScript + PostgreSQL)  :8002
    ├──► DriverService      (Go + Gin + Redis Geo)               :8003
    ├──► NotificationService(Node.js + WebSocket)                :8004
    └──► PaymentService     (Node.js + TypeScript + PostgreSQL)  :8005

[RabbitMQ] — Event Bus (Kafka-ready via abstraction layer)
    ├── trip.created        → DriverService
    ├── trip.accepted       → NotificationService
    ├── trip.completed      → PaymentService
    └── payment.success     → NotificationService

[AWS Infrastructure]
    ├── ECS Fargate (container orchestration)
    ├── RDS PostgreSQL Multi-AZ (users, trips, payments)
    ├── ElastiCache Redis (driver geospatial)
    └── VPC (Zero Trust network design)
```

---

## Quick Start — Local Development

### Prerequisites
- Docker Desktop
- Docker Compose

### 1. Clone và setup
```bash
git clone https://github.com/your-org/uit-go.git
cd uit-go
cp .env.example .env
```

### 2. Chạy toàn bộ hệ thống
```bash
docker-compose up --build
```

### 3. Kiểm tra các services

| Service | URL | Mục đích |
|---------|-----|----------|
| UserService | http://localhost:8001/health | Auth & Users |
| TripService | http://localhost:8002/health | Trip management |
| DriverService | http://localhost:8003/health | Driver & Location |
| NotificationService | http://localhost:8004/health | WebSocket notifications |
| PaymentService | http://localhost:8005/health | Payments |
| RabbitMQ UI | http://localhost:15672 | Event bus (guest/guest) |

---

## Test Luồng Đầy Đủ (Happy Path)

```bash
# 1. Đăng ký hành khách
curl -X POST http://localhost:8001/api/v1/users \
  -H "Content-Type: application/json" \
  -d '{"email":"passenger@test.com","password":"Pass123!","fullName":"Nguyen Van A"}'

# 2. Đăng nhập → lấy token
TOKEN=$(curl -s -X POST http://localhost:8001/api/v1/sessions \
  -H "Content-Type: application/json" \
  -d '{"email":"passenger@test.com","password":"Pass123!"}' | jq -r '.data.token')

# 3. Kích hoạt tài xế (online)
curl -X PUT http://localhost:8003/api/v1/drivers/driver-001/status \
  -H "Content-Type: application/json" \
  -d '{"status":"ONLINE"}'

# 4. Tài xế cập nhật vị trí (HCM City)
curl -X PUT http://localhost:8003/api/v1/drivers/driver-001/location \
  -H "Content-Type: application/json" \
  -d '{"lat":10.7756,"lng":106.7019}'

# 5. Tìm tài xế gần (test geospatial)
curl "http://localhost:8003/api/v1/drivers/search?lat=10.776&lng=106.702"

# 6. Tạo chuyến đi
TRIP_ID=$(curl -s -X POST http://localhost:8002/api/v1/trips \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "pickupLat":10.7756,"pickupLng":106.7019,
    "pickupAddress":"UIT, HCM",
    "dropoffLat":10.7769,"dropoffLng":106.7009,
    "dropoffAddress":"Quan 1, HCM"
  }' | jq -r '.data.id')

echo "Trip ID: $TRIP_ID"

# 7. Lấy thông tin chuyến đi
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:8002/api/v1/trips/$TRIP_ID

# 8. Hoàn thành chuyến (driver)
curl -X POST http://localhost:8002/api/v1/trips/$TRIP_ID/complete \
  -H "Authorization: Bearer $TOKEN"

# 9. Đánh giá tài xế
curl -X POST http://localhost:8002/api/v1/trips/$TRIP_ID/rate \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"score":5,"comment":"Tài xế rất nhiệt tình!"}'
```

---

## Cấu trúc Dự án

```
UIT-Go-Cloud-Native-Microservices/
├── services/
│   ├── user-service/           # Node.js + TypeScript + PostgreSQL
│   ├── trip-service/           # Node.js + TypeScript + PostgreSQL
│   ├── driver-service/         # Go + Gin + Redis Geo
│   ├── notification-service/   # Node.js + WebSocket
│   └── payment-service/        # Node.js + TypeScript + PostgreSQL
├── shared/
│   └── event-bus/              # RabbitMQ abstraction (Kafka-ready)
├── infrastructure/
│   └── terraform/
│       ├── modules/             # Reusable Terraform modules
│       │   ├── vpc/             # VPC, Subnets, Security Groups
│       │   ├── rds/             # PostgreSQL (Multi-AZ, Read Replica)
│       │   ├── elasticache/     # Redis (Geospatial)
│       │   └── ecs/             # ECS Fargate + Auto Scaling
│       └── environments/
│           ├── dev/             # Dev: cost-optimized
│           └── prod/            # Prod: HA + Multi-AZ
├── .github/workflows/           # CI/CD pipelines
├── load-testing/k6/             # Performance tests
├── monitoring/                  # SLOs, runbooks, dashboards
├── security/threat-model/       # STRIDE analysis
└── docker-compose.yml
```

---

## Giai đoạn 1: Bộ Xương Microservices

### Kiến trúc Database-per-Service
- **UserService**: PostgreSQL `uitgo_users` — users, drivers
- **TripService**: PostgreSQL `uitgo_trips` — trips, ratings
- **DriverService**: Redis — real-time location (Geospatial)
- **PaymentService**: PostgreSQL `uitgo_payments` — payment records

### Giao tiếp giữa Services
- **Synchronous**: REST HTTP (service calls)
- **Asynchronous**: RabbitMQ Topic Exchange `uitgo.events`
- **Real-time**: WebSocket (NotificationService → Client)

### Event Flow
```
Hành khách tạo trip
    → TripService.POST /trips
    → Publish: trip.created
    → DriverService consumes → tìm tài xế gần
    → Send offer to driver (Redis, 15s TTL)
    → NotificationService: push offer to driver app
    
Driver accept
    → DriverService.POST /drivers/:id/trips/:tripId/accept
    → Publish: trip.accepted
    → TripService: update status → ACCEPTED
    → NotificationService: push to passenger

Trip complete
    → TripService.POST /trips/:id/complete
    → Publish: trip.completed
    → PaymentService: process payment
    → Publish: payment.success
    → NotificationService: send receipt
```

---

## Giai đoạn 2: Modules Chuyên sâu

### Module A — Scalability & Performance
- **Tool**: k6 load testing
- **Results**: `load-testing/results/`
- **Run**: `k6 run load-testing/k6/full-flow.js`
- **Auto Scaling**: ECS scales at CPU >70%, Memory >80%

### Module B — Reliability & High Availability
- Multi-AZ ECS deployment
- Application Load Balancer
- RDS Multi-AZ with automatic failover (RTO ≈ 60-120s)
- Deployment circuit breaker (auto-rollback)

### Module C — Security (DevSecOps)
- VPC Zero Trust: public/private/database subnets
- IAM Least Privilege: per-service task roles
- Encryption: KMS at rest, TLS in transit
- See: `security/threat-model/STRIDE.md`

### Module D — Observability
- SLOs/SLIs defined in `monitoring/slos.md`
- CloudWatch centralized logging
- AWS X-Ray distributed tracing
- Runbooks: `monitoring/runbooks/`

### Module E — Automation & FinOps
- CI/CD: GitHub Actions (`.github/workflows/`)
- IaC: Terraform modules (`infrastructure/terraform/`)
- Cost tracking: resource tagging + AWS Budgets
- Budget alert: $50/month for dev environment

---

## RabbitMQ → Kafka Migration Guide

Khi cần migrate sang Kafka:

1. Install `kafkajs`: `npm install kafkajs`
2. Implement `shared/event-bus/KafkaEventBus.ts`
3. Change `createEventBus('rabbitmq')` → `createEventBus('kafka')`
4. **Zero changes needed** in any service's business logic

---

## Tech Stack

| Component | Technology | Lý do |
|-----------|-----------|-------|
| UserService | Node.js + TypeScript + Express | Ecosystem lớn |
| TripService | Node.js + TypeScript + Express | Nhất quán |
| DriverService | **Go + Gin** | High performance cho real-time |
| NotificationService | Node.js + WebSocket | I/O-bound |
| PaymentService | Node.js + TypeScript | Nhiều thư viện |
| ORM | Prisma | Type-safe, migrations |
| Message Queue | **RabbitMQ** (Kafka-ready) | Abstraction layer |
| Cache | **Redis Geo** | O(N+log(M)) geo search |
| Container | Docker + Docker Compose | Local dev |
| Orchestration | AWS ECS Fargate | Managed, no K8s overhead |
| IaC | Terraform | Infrastructure as Code |
| CI/CD | GitHub Actions | Automation |

---
