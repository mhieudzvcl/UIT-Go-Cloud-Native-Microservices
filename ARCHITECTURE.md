# Kiến trúc Hệ thống — UIT-Go Cloud-Native Platform

Tài liệu này mô tả chi tiết kiến trúc tổng quan, kiến trúc mạng AWS Zero Trust, luồng giao tiếp bất đồng bộ hướng sự kiện (Event-Driven Architecture), và thiết kế chi tiết cho 5 Module Chuyên sâu của đồ án SE360.

---

## 1. Tổng quan Kiến trúc Hệ thống (High-Level Architecture)

Hệ thống UIT-Go được thiết kế theo mô hình **Microservices Cloud-Native** chạy trên **AWS ECS Fargate**, tuân thủ nguyên tắc **Database-per-Service** và kết hợp giao tiếp đồng bộ (REST) + bất đồng bộ (RabbitMQ / Amazon MQ) + thời gian thực (WebSocket).

```mermaid
flowchart TB
    subgraph Clients["Clients (Internet)"]
        P[Passenger Web/Mobile]
        D[Driver Web/Mobile]
    end

    subgraph PublicTier["AWS Public Subnets (Multi-AZ)"]
        WAF[AWS WAFv2 - Optional]
        ALB[Application Load Balancer\nPath Routing + WebSocket]
        NAT[NAT Gateway]
    end

    subgraph PrivateTier["AWS Private Subnets (ECS Fargate + Cloud Map)"]
        FE[Frontend Demo UI :80]
        US[UserService :8001\nNode.js + TS]
        TS[TripService :8002\nNode.js + TS]
        DS[DriverService :8003\nGo + Gin]
        NS[NotificationService :8004\nNode.js + WebSocket]
        PS[PaymentService :8005\nNode.js + TS]
        MQ[(Amazon MQ\nRabbitMQ AMQPS :5671)]
    end

    subgraph DataTier["AWS Isolated Database Subnets (Zero Outbound Internet)"]
        DBU[(RDS PostgreSQL\nuitgo_users)]
        DBT[(RDS PostgreSQL\nuitgo_trips + Read Replica)]
        DBP[(RDS PostgreSQL\nuitgo_payments)]
        REDIS[(ElastiCache Redis 7\nGeospatial TLS :6379)]
    end

    subgraph SecObs["Security, Observability & FinOps"]
        SM[AWS Secrets Manager + KMS]
        COG[AWS Cognito]
        CW[CloudWatch Logs, EMF Metrics & SLO Dashboard]
        XRAY[AWS X-Ray Tracing]
        FIS[AWS FIS Chaos Engineering]
        BUD[AWS Budgets]
    end

    P --> WAF --> ALB
    D --> WAF
    ALB -->|"/"| FE
    ALB -->|"/api/v1/users*, /sessions*, /driver-profiles*"| US
    ALB -->|"/api/v1/trips*"| TS
    ALB -->|"/api/v1/drivers*"| DS
    ALB -->|"/ws*, /api/v1/notifications*"| NS
    ALB -->|"/api/v1/payments*"| PS

    US --> DBU
    TS --> DBT
    PS --> DBP
    DS --> REDIS

    TS -.->|"REST + Circuit Breaker\n(Cloud Map DNS)"| US
    US <--> MQ
    TS <--> MQ
    DS <--> MQ
    NS <--> MQ
    PS <--> MQ
```

---

## 2. Luồng Nghiệp vụ Hướng Sự kiện (End-to-End Event Sequence)

Toàn bộ luồng đặt xe, ghép tài xế 15 giây (có tự động chuyển sang tài xế tiếp theo nếu bị từ chối), theo dõi GPS trực tiếp trên bản đồ, thanh toán bất đồng bộ và đánh giá tài xế được tách rời (decoupled) qua Topic Exchange `uitgo.events`:

```mermaid
sequenceDiagram
    actor Passenger
    participant ALB as API Gateway / ALB
    participant Trip as TripService
    participant MQ as RabbitMQ / Amazon MQ
    participant DriverSvc as DriverService (Go)
    participant Redis as Redis Geo
    participant Notif as NotificationService (WS)
    participant Pay as PaymentService
    participant User as UserService
    actor Driver

    Driver->>ALB: PUT /api/v1/drivers/:id/status (ONLINE) & /location
    ALB->>DriverSvc: Update GPS
    DriverSvc->>Redis: GEOADD drivers:geo

    Passenger->>ALB: POST /api/v1/trips (UIT -> Ben Thanh)
    ALB->>Trip: Create Trip (status=SEARCHING) + TripAuditLog
    Trip->>MQ: Publish trip.created
    MQ->>DriverSvc: Consume trip.created
    DriverSvc->>Redis: GEORADIUS (O(N+log M), <2ms)
    DriverSvc->>Redis: SET offer:<driverId> (TTL 15s)
    DriverSvc->>MQ: Publish driver.offer.sent
    MQ->>Notif: Consume driver.offer.sent
    Notif-->>Driver: WebSocket TRIP_OFFER (15s countdown)

    Driver->>ALB: POST /api/v1/drivers/:id/trips/:tripId/accept
    ALB->>DriverSvc: Validate 15s offer & mark BUSY
    DriverSvc->>MQ: Publish driver.trip.accepted
    MQ->>Trip: Atomic update SEARCHING -> ACCEPTED
    Trip->>User: GET /api/v1/users/:driverId (Circuit Breaker + Retry)
    Trip->>MQ: Publish trip.accepted (enriched driver info)
    MQ->>Notif: Push TRIP_ACCEPTED
    Notif-->>Passenger: WebSocket TRIP_ACCEPTED

    loop Real-time GPS Tracking
        Driver->>ALB: PUT /api/v1/drivers/:id/location
        DriverSvc->>MQ: Publish driver.location.updated (with passengerId)
        MQ->>Notif: Forward GPS
        Notif-->>Passenger: WebSocket DRIVER_LOCATION (update map marker)
    end

    Driver->>ALB: POST /api/v1/trips/:id/arrive -> /start -> /complete
    Trip->>MQ: Publish trip.completed
    MQ->>DriverSvc: Free driver -> ONLINE
    MQ->>Pay: Idempotent payment (80% Driver / 20% Platform)
    Pay->>MQ: Publish payment.success
    MQ->>Notif: Push receipt & earnings
    Notif-->>Passenger: WebSocket PAYMENT_SUCCESS
    Notif-->>Driver: WebSocket PAYMENT_SUCCESS

    Passenger->>ALB: POST /api/v1/trips/:id/rate (5 stars)
    Trip->>MQ: Publish trip.rated
    MQ->>User: Update driver average rating & totalTrips
```

---

## 3. Thiết kế 5 Module Chuyên sâu

### Module A — Scalability & Performance
- **Redis 7 Geospatial (`GEORADIUS`)** trên Go DriverService cho tốc độ tìm kiếm tài xế dưới 2ms với độ phức tạp `O(N + log(M))`.
- **Event-driven buffering** qua Amazon MQ / RabbitMQ giúp `TripService` không bị nghẽn khi lưu lượng đặt xe tăng đột biến.
- **ECS Target Tracking Auto Scaling**: tự động scale out khi CPU > 70% hoặc Memory > 80%.
- **RDS Read Replica**: hỗ trợ bật `enable_trip_read_replica = true` để tách tải đọc lịch sử chuyến đi và báo cáo.
- **k6 Load Testing**: kịch bản kiểm tải đầy đủ tại `load-testing/k6/full-flow.js` và `driver-location.js`.

### Module B — Reliability & High Availability
- **Multi-AZ Architecture**: Subnets, ALB, ECS Tasks, RDS Multi-AZ (prod), ElastiCache Multi-AZ (prod), Amazon MQ Multi-AZ (prod).
- **Application Resilience Patterns**: `CircuitBreaker` + `withRetry` (Exponential Backoff + Jitter) + `Timeout` trong `TripService` khi gọi `UserService`, fallback mượt mà nếu downstream lỗi.
- **Deployment Circuit Breaker**: ECS tự động rollback nếu phiên bản deploy mới không pass `/health`.
- **Chaos Engineering**: Terraform tạo sẵn **AWS FIS Experiment Template** (`aws_fis_experiment_template.stop_trip_task`) để dừng chủ động container và kiểm chứng khả năng tự phục hồi (auto-healing) không mất dịch vụ.
- **Disaster Recovery (DR)**: Runbook chi tiết với tính toán RTO/RPO tại `monitoring/runbooks/disaster-recovery.md`.

### Module C — Security (DevSecOps & Zero Trust)
- **Defense-in-Depth VPC**: 3 tầng subnet (Public / Private / Database isolated), Security Group chaining chặt chẽ, Database Network ACL chặn hoàn toàn truy cập ngoài VPC, VPC Flow Logs.
- **Data & Identity Perimeter**: KMS mã hóa dữ liệu lúc nghỉ (RDS, ElastiCache, Secrets Manager), TLS/AMQPS mã hóa trên đường truyền, AWS Secrets Manager tự động sinh mật khẩu & JWT secret, AWS Cognito User Pool, Optional AWS WAFv2 OWASP rules.
- **Least-Privilege IAM**: 6 Task Role riêng biệt cho từng service; container chạy dưới non-root user (`UID 1001`); gỡ lỗi qua ECS Exec (SSM Session Manager) thay vì mở cổng SSH Bastion Host.
- **Shift-Left Security**: Trivy scan tự động trong GitHub Actions CI + ECR `scan_on_push = true` + STRIDE Threat Model tại `security/threat-model/STRIDE.md`.

### Module D — Observability
- **SLOs/SLIs & Error Budget**: Định nghĩa rõ tại `monitoring/slos.md` (Trip creation p95 < 200ms, 5xx < 0.5%, Driver location p95 < 50ms).
- **Three Pillars**:
  - **Logs**: Tập trung tại CloudWatch Logs (`/ecs/uitgo-<env>-<service>`).
  - **Metrics**: CloudWatch Container Insights + Custom Embedded Metric Format (EMF) từ từng microservice + CloudWatch SLO Dashboard tự động tạo bởi Terraform.
  - **Traces**: Sidecar `aws-xray-daemon` + lan truyền header `X-Amzn-Trace-Id`.
- **Alerting & Runbooks**: CloudWatch Alarms gửi SNS Email kèm Runbook xử lý sự cố tại `monitoring/runbooks/`.

### Module E — Automation & Cost Optimization (FinOps)
- **Self-Service IaC & CI/CD**: Toàn bộ hạ tầng đóng gói thành 7 Terraform modules tái sử dụng (`vpc`, `security`, `rds`, `elasticache`, `mq`, `alb`, `ecs`, `observability`) + GitHub Actions CI/CD matrix + 1-command PowerShell/Bash deploy & destroy scripts.
- **FinOps Optimizations Implemented**:
  1. **AWS Graviton (ARM64)**: `db.t4g.micro` và `cache.t4g.micro` (tiết kiệm ~20% so với dòng `t3`).
  2. **ECS Fargate Spot**: Cấu hình 70% Fargate Spot + 30% On-Demand cho môi trường dev (tiết kiệm ~50–70% chi phí compute).
  3. **S3 Gateway VPC Endpoint (miễn phí)**: Kéo Docker image từ ECR không đi qua NAT Gateway, giảm phí NAT data transfer.
  4. **Consistent Cost Allocation Tagging** (`Project`, `Environment`, `Service`, `CostCenter`) + **AWS Budgets** cảnh báo qua email tại 80% thực tế và 100% dự báo.
