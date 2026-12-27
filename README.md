# UIT-Go — Cloud-Native Microservices Platform (SE360)

Nền tảng backend + giao diện demo trực quan cho ứng dụng gọi xe **UIT-Go**, được thiết kế chuẩn **Cloud-Native Microservices**, chạy hoàn chỉnh trên **Docker Compose (Local)** và sẵn sàng triển khai thực tế toàn bộ hạ tầng trên **AWS bằng Terraform**.

---

## Điểm nổi bật của Dự án

- **5 Microservices hoàn chỉnh + Database-per-Service:**
  - `UserService` (Node.js/TS + PostgreSQL): Đăng ký, đăng nhập JWT, hồ sơ hành khách & tài xế, tự động cập nhật điểm đánh giá qua event `trip.rated`.
  - `TripService` (Node.js/TS + PostgreSQL): Ước tính cước, đặt xe, máy trạng thái đầy đủ (`SEARCHING → ACCEPTED → DRIVER_ARRIVED → IN_PROGRESS → COMPLETED / CANCELLED`), `TripAuditLog` chống chối bỏ, **Circuit Breaker + Exponential Backoff Retry** khi gọi `UserService`.
  - `DriverService` (**Go + Gin + Redis 7 Geospatial + TLS**): Cập nhật GPS tốc độ cao, tìm tài xế gần `O(N+log M)`, gửi offer TTL **15 giây** và tự động chuyển sang tài xế gần tiếp theo khi bị từ chối.
  - `NotificationService` (Node.js/TS + **WebSocket**): Đẩy thông báo thời gian thực (Offer 15s, trạng thái chuyến, biên lai thanh toán, và **vị trí tài xế di chuyển live trên bản đồ**).
  - `PaymentService` (Node.js/TS + PostgreSQL): Thanh toán bất đồng bộ **idempotent** (chống trừ tiền trùng), chia doanh thu 80% tài xế / 20% nền tảng, API thống kê doanh thu tài xế.
- **Unified API Gateway & Interactive Web Demo Console (`http://localhost:8080` & Live AWS ALB):**
  - Bản đồ Leaflet TP.HCM trực quan chia đôi màn hình **Hành khách** & **Tài xế**, hỗ trợ 1-Click Demo Setup, mô phỏng xe di chuyển GPS real-time, đồng hồ đếm ngược 15 giây nhận chuyến và bảng log sự kiện WebSocket trực tiếp.
- **Triển khai thực tế 100% trên AWS bằng Terraform (Modules A–E):**
  - Multi-AZ Zero Trust VPC (Public/Private/Isolated DB subnets, NACLs, Flow Logs, Free S3 Gateway Endpoint)
  - 3× RDS PostgreSQL 15 **AWS Graviton (`db.t4g.micro`)** + ElastiCache Redis 7 **Graviton (`cache.t4g.micro`, TLS)** + **Amazon MQ for RabbitMQ (`amqps://`)**
  - AWS ALB (Path-based routing + WebSocket stickiness) + **ECS Fargate & Fargate Spot** + AWS Cloud Map Private DNS + Auto Scaling
  - **KMS + Secrets Manager + Least-Privilege IAM (6 Task Roles) + Cognito + Optional WAFv2**
  - **CloudWatch SLO Dashboard + Alarms + AWS X-Ray Sidecar + AWS Budgets + AWS FIS Chaos Engineering**

---

## Cấu trúc Thư mục

```text
UIT-Go-Cloud-Native-Microservices/
├── services/
│   ├── user-service/            # Node.js + TS + Prisma (PostgreSQL) + Jest tests
│   ├── trip-service/            # Node.js + TS + Prisma (PostgreSQL) + Circuit Breaker + Jest tests
│   ├── driver-service/          # Go + Gin + Redis Geo (TLS) + AMQPS + Go tests
│   ├── notification-service/    # Node.js + TS + WebSocket + AMQPS
│   └── payment-service/         # Node.js + TS + Prisma (PostgreSQL) + Jest tests
├── gateway/                     # Nginx API Gateway (mô phỏng 1:1 AWS ALB routing)
├── frontend/                    # Interactive Live Demo Web UI (Leaflet Map + WebSocket)
├── shared/event-bus/            # Abstraction layer IEventBus (RabbitMQ / Kafka-ready)
├── infrastructure/terraform/
│   ├── bootstrap/               # S3 Remote State + DynamoDB Lock Table
│   ├── modules/                 # vpc, security, rds, elasticache, mq, alb, ecs, observability
│   └── environments/
│       ├── dev/                 # Tối ưu chi phí FinOps (Graviton + Fargate Spot + 1 NAT)
│       └── prod/                # Full Multi-AZ HA + Read Replica + WAFv2
├── scripts/                     # aws-bootstrap.ps1, aws-deploy.ps1/.sh, aws-destroy.ps1, smoke-test.ps1
├── .github/workflows/           # CI (Test/Build/Terraform/Trivy) + CD Matrix Deploy to ECS
├── load-testing/k6/             # full-flow.js & driver-location.js
├── monitoring/                  # slos.md, dashboards/uitgo-main.json, runbooks/
├── security/threat-model/       # STRIDE.md
├── ADR/                         # 7 Architectural Decision Records (ADR-001 -> ADR-007)
├── ARCHITECTURE.md              # Sơ đồ kiến trúc tổng quan & 5 Modules chuyên sâu
├── REPORT.md                    # Báo cáo chuyên sâu theo chuẩn SE360
└── docker-compose.yml
```

---

## 1. Chạy Hệ thống trên Máy Local (Docker Compose)

### Yêu cầu
- Docker Desktop (đang chạy)

### Khởi chạy
```powershell
Copy-Item .env.example .env
docker compose up --build -d
```

### Truy cập
- **Web Demo & Bản đồ trực quan:** http://localhost:8080
- **API Gateway thống nhất:** http://localhost:8080/api/v1/...
- **RabbitMQ Management UI:** http://localhost:15672 (`guest` / `guest`)

### Chạy kiểm thử tự động toàn bộ 10 User Stories
```powershell
.\scripts\smoke-test.ps1 -BaseUrl http://localhost:8080
```

---

## 2. Triển khai Hạ tầng Thực tế lên AWS

### Yêu cầu trước khi tạo hạ tầng AWS
1. Tài khoản AWS có quyền Administrator/PowerUser.
2. Cài đặt trên máy:
   - **AWS CLI v2** (`winget install Amazon.AWSCLI`) và chạy `aws configure` (nhập Access Key, Secret Key, Region `ap-southeast-1`).
   - **Terraform >= 1.6** (`winget install Hashicorp.Terraform`).
   - **Docker Desktop** (đang bật để build & push container lên ECR).

### Bước 1 (Tùy chọn — Khuyến nghị): Tạo S3 Remote State & DynamoDB Lock
```powershell
.\scripts\aws-bootstrap.ps1 -Environment dev -Region ap-southeast-1
```

### Bước 2: Triển khai trọn gói lên AWS bằng 1 lệnh duy nhất
```powershell
.\scripts\aws-deploy.ps1 -Environment dev -Region ap-southeast-1 -AlertEmail "your-email@uit.edu.vn"
```
> Script sẽ tự động: (1) Tạo 6 ECR repositories → (2) Build & push 6 Docker images (`linux/amd64`) lên ECR → (3) Chạy `terraform apply` tạo VPC, 3 RDS PostgreSQL, ElastiCache Redis, Amazon MQ RabbitMQ, ALB, ECS Fargate Services, CloudWatch SLO Dashboard, Alarms, AWS Budgets và AWS FIS Chaos Template. Thời gian chạy lần đầu khoảng **12–15 phút** (do AWS tạo RDS + ElastiCache + Amazon MQ).

### Bước 3: Kiểm thử & Trình diễn trực tiếp trên AWS
Sau khi deploy xong, script sẽ in ra **Live App URL** (`http://uitgo-dev-alb-xxxx.ap-southeast-1.elb.amazonaws.com`):
1. Mở URL đó trên trình duyệt → Bấm **⚡ 1-Click Demo Init** → đặt xe và xem toàn bộ luồng chạy thực tế trên AWS!
2. Chạy smoke test tự động trực tiếp vào AWS ALB:
   ```powershell
   .\scripts\smoke-test.ps1 -BaseUrl http://<ALB_DNS>
   ```
3. Chạy kiểm tải **k6 Load Test** (Module A):
   ```bash
   k6 run --env BASE_URL=http://<ALB_DNS> load-testing/k6/full-flow.js
   ```
4. Chạy diễn tập **Chaos Engineering (AWS FIS)** (Module B):
   ```powershell
   # Scale lên 2 task trước khi tiêm lỗi để chứng minh zero-downtime
   .\scripts\aws-deploy.ps1 -Environment dev -DesiredCount 2 -AlertEmail "your-email@uit.edu.vn"
   aws fis start-experiment --experiment-template-id <FIS_TEMPLATE_ID> --region ap-southeast-1
   ```

### Bước 4: Xóa hạ tầng sau khi Demo xong để ngừng tính phí AWS
```powershell
.\scripts\aws-destroy.ps1 -Environment dev -Region ap-southeast-1
```

### Ước tính chi phí AWS (`dev` environment)
- Nếu chạy liên tục 24/7: ~$4.8/ngày (~$145/tháng — đã giảm 36% nhờ Graviton + Fargate Spot + 1 NAT GW + S3 Endpoint).
- **Mẹo tiết kiệm tối đa cho đồ án:** Chỉ cần `aws-deploy.ps1` khi test/quay video/báo cáo (~2–4 tiếng = **~$0.50–$1.00**), sau đó chạy `aws-destroy.ps1`! Ngoài ra AWS Budgets đã tự động cài ngưỡng cảnh báo `$50/tháng`.

---

## 3. Đối chiếu Sản phẩm Nộp bài SE360

| Yêu cầu Đề tài (`SE360 - UIT-Go.pdf`) | Trạng thái | Tài liệu / Đường dẫn |
|----------------------------------------|------------|----------------------|
| 10 User Stories (Hành khách + Tài xế) | Hoàn thiện | `services/*`, `frontend/`, `scripts/smoke-test.ps1` |
| Microservices + Docker Compose + DB-per-Service | Hoàn thiện | `docker-compose.yml`, Prisma SQL migrations |
| Terraform IaC + Triển khai thực tế trên AWS | Hoàn thiện | `infrastructure/terraform/` (`dev` & `prod`) |
| `README.md` | Hoàn thiện | [README.md](./README.md) |
| `ARCHITECTURE.md` | Hoàn thiện | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| Thư mục `ADR/` (Architectural Decision Records) | Hoàn thiện | [ADR/](./ADR/) (7 ADRs) |
| `REPORT.md` (Báo cáo 5 phần theo chuẩn) | Hoàn thiện | [REPORT.md](./REPORT.md) |
| 5 Modules Chuyên sâu (A–E) | Hoàn thiện | k6, FIS/DR, STRIDE/WAF/KMS, CloudWatch/X-Ray, FinOps/CI-CD |
