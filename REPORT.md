# BÁO CÁO CHUYÊN SÂU ĐỒ ÁN MÔN HỌC SE360
## Xây dựng Nền tảng Gọi xe Cloud-Native "UIT-Go" trên AWS

---

## 1. Tổng quan Kiến trúc Hệ thống

**UIT-Go** là nền tảng backend gọi xe theo kiến trúc **Cloud-Native Microservices**, được xây dựng hoàn chỉnh từ mã nguồn ứng dụng, hạ tầng tự động hóa bằng **Terraform (IaC)**, quy trình **CI/CD (GitHub Actions)**, cho đến giao diện **Web Demo trực quan với bản đồ thời gian thực**.

Hệ thống tách biệt nghiệp vụ thành **5 microservices độc lập** kết hợp **Unified API Gateway / AWS ALB** và **Web Demo Console**:

| Service | Công nghệ | Cơ sở dữ liệu (Database-per-Service) | Vai trò cốt lõi |
|---------|-----------|--------------------------------------|-----------------|
| **UserService** | Node.js 20 + TypeScript + Express + Prisma | PostgreSQL (`uitgo_users`) | Đăng ký, đăng nhập JWT, hồ sơ hành khách & xét duyệt tài xế, cập nhật điểm đánh giá |
| **TripService** | Node.js 20 + TypeScript + Express + Prisma | PostgreSQL (`uitgo_trips`) + `TripAuditLog` | Ước tính cước, tạo chuyến, máy trạng thái (`SEARCHING → ACCEPTED → DRIVER_ARRIVED → IN_PROGRESS → COMPLETED/CANCELLED`), đánh giá |
| **DriverService** | **Go 1.21 + Gin** | **ElastiCache Redis 7 (Geospatial + TLS)** | Quản lý trạng thái ONLINE/OFFLINE/BUSY, cập nhật GPS tần suất cao, tìm tài xế gần `O(N+log M)`, gửi offer TTL 15s & tự động chuyển tài xế khi từ chối |
| **NotificationService** | Node.js 20 + TypeScript + `ws` (WebSocket) | In-memory Socket Registry | Đẩy thông báo thời gian thực (Offer 15s, trạng thái chuyến, biên lai thanh toán, và **vị trí GPS tài xế trực tiếp trên bản đồ**) |
| **PaymentService** | Node.js 20 + TypeScript + Express + Prisma | PostgreSQL (`uitgo_payments`) | Xử lý thanh toán bất đồng bộ có cơ chế chống trùng lặp (Idempotent), chia doanh thu 80% tài xế / 20% nền tảng |
| **Event Bus** | RabbitMQ (Local) / **Amazon MQ (AWS AMQPS)** | Topic Exchange `uitgo.events` | Khử kết nối chặt (decoupling), hấp thụ đột biến lưu lượng, sẵn sàng chuyển đổi sang Kafka qua lớp trừu tượng `IEventBus` |

> Sơ đồ kiến trúc chi tiết và sơ đồ tuần tự sự kiện được trình bày đầy đủ tại [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 2. Phân tích Module Chuyên sâu & Kết quả Hiện thực hóa

Hệ thống được thiết kế để đáp ứng toàn diện yêu cầu "Bộ Xương" (Giai đoạn 1) đồng thời hiện thực hóa đồng bộ các trụ cột của **5 Module Chuyên sâu (Giai đoạn 2)** sẵn sàng triển khai thực tế trên AWS:

### 2.1. Scalability & Performance (Module A)
- **Geospatial tốc độ cao:** Sử dụng Go + Redis Geospatial (`GEOADD` / `GEORADIUS`) thay vì truy vấn SQL địa lý giúp độ trễ tìm kiếm tài xế đạt `< 2ms` ở tầng cache và p95 API `< 150ms`.
- **Giao tiếp bất đồng bộ:** Tách luồng `TripService → DriverService` và `TripService → PaymentService` qua RabbitMQ/Amazon MQ để chịu tải đột biến mà không làm sập dịch vụ đích.
- **Auto Scaling & Read Scaling:** Cấu hình ECS Target Tracking Auto Scaling (CPU > 70%, Memory > 80%) cho cả 6 dịch vụ và hỗ trợ `RDS Read Replica` cho `TripService`.
- **Kiểm chứng bằng k6:** Bộ kịch bản `load-testing/k6/full-flow.js` và `driver-location.js` kiểm chứng đồng thời các ngưỡng SLO (`p95 < 200ms`, `error rate < 1%`) trên cả môi trường local (`http://localhost:8080`) và AWS ALB.

### 2.2. Reliability & High Availability (Module B)
- **Loại bỏ Single Point of Failure (SPOF):** Kiến trúc Multi-AZ cho ALB, ECS Fargate, RDS Multi-AZ (prod), ElastiCache Multi-AZ Failover (prod), Amazon MQ Multi-AZ (prod).
- **Resilience Patterns trong mã nguồn:** Tích hợp **Circuit Breaker + Exponential Backoff Retry + Timeout** (`services/trip-service/src/utils/resilience.ts`) khi `TripService` gọi `UserService`, cùng **Deployment Circuit Breaker (Auto-Rollback)** trên ECS và **Idempotency** trên `PaymentService` / `TripService`.
- **Chaos Engineering thực tế với AWS FIS:** Terraform tự động khởi tạo `aws_fis_experiment_template` để chủ động dừng container `trip-service` và quan sát ALB chuyển tải + ECS tự hồi phục với stop condition gắn vào CloudWatch Alarm 5xx.
- **Disaster Recovery (DR):** Quy trình phục hồi thảm họa liên Region (`ap-southeast-1` → `ap-northeast-1`) với mục tiêu **RTO ≤ 30 phút**, **RPO ≤ 15 phút** được chi tiết hóa tại `monitoring/runbooks/disaster-recovery.md`.

### 2.3. Security — DevSecOps & Zero Trust (Module C)
- **Threat Modeling (STRIDE):** Phân tích đầy đủ 6 nhóm mối đe dọa cùng biện pháp giảm thiểu thực tế tại `security/threat-model/STRIDE.md`, bổ sung bảng `TripAuditLog` chống chối bỏ (Repudiation).
- **Kiến trúc mạng Zero Trust:** 3 tầng subnet (Public / Private / Database isolated), Security Group chỉ mở đúng cổng (`ALB → ECS 8001–8005 → RDS 5432 / Redis 6379 / MQ 5671`), Database Network ACL và VPC Flow Logs.
- **Bảo vệ dữ liệu & định danh:** KMS mã hóa lúc nghỉ, TLS/AMQPS mã hóa trên đường truyền, AWS Secrets Manager tự động sinh và tiêm bí mật vào ECS (không lưu password trong mã nguồn), 6 IAM Task Role theo nguyên tắc đặc quyền tối thiểu, AWS Cognito User Pool, tùy chọn AWS WAFv2, container non-root (`UID 1001`), và Trivy scan tự động trong CI.

### 2.4. Observability (Module D)
- **Định nghĩa SLOs/SLIs & Error Budget:** Chuẩn hóa tại `monitoring/slos.md` (Trip creation availability > 99.5%, p95 < 200ms; Driver location p95 < 50ms).
- **Logging, Metrics & Tracing:** CloudWatch Logs tập trung, CloudWatch Container Insights, Custom **Embedded Metric Format (EMF)** xuất trực tiếp từ Express/Gin, sidecar **AWS X-Ray Daemon** thu thập distributed trace, Dashboard CloudWatch tự động tạo bằng Terraform, cùng hệ thống SNS Alarms & Runbooks (`monitoring/runbooks/`).

### 2.5. Automation & FinOps (Module E)
- **Self-Service Platform:** 7 Terraform modules tái sử dụng (`vpc`, `security`, `rds`, `elasticache`, `mq`, `alb`, `ecs`, `observability`), GitHub Actions CI/CD cho cả 6 container, và bộ script tự động 1 lệnh `scripts/aws-deploy.ps1` / `aws-destroy.ps1`.
- **Tối ưu chi phí có định lượng:**
  - Chuyển RDS & ElastiCache sang chip **AWS Graviton (`t4g.micro`)** → giảm ~12–20% chi phí.
  - Sử dụng **ECS Fargate Spot (70% Spot / 30% On-Demand)** ở môi trường dev → giảm ~50% chi phí compute.
  - Dùng **1 NAT Gateway** ở dev + **S3 Gateway VPC Endpoint (miễn phí)** cho luồng kéo image ECR → tiết kiệm > $32/tháng.
  - Gắn thẻ chi phí đồng bộ (`Project`, `Environment`, `Service`, `CostCenter`) + **AWS Budgets** cảnh báo email tại 80% thực tế và 100% dự báo.

---

## 3. Tổng hợp Các Quyết định Thiết kế & Trade-offs (Cốt lõi)

Toàn bộ quyết định kỹ thuật trọng yếu đã được chuẩn hóa trong thư mục [ADR/](./ADR/):

| ADR | Quyết định Kiến trúc | Lựa chọn thay thế | Đánh đổi (Trade-offs) |
|-----|----------------------|-------------------|-----------------------|
| [ADR-001](./ADR/001-database-per-service.md) | Database-per-Service (3 PostgreSQL + 1 Redis) | Shared Monolith DB | **Được:** Độc lập scale, cô lập lỗi, polyglot persistence. **Đánh đổi:** Eventual consistency thay cho ACID join, chi phí 3 DB cao hơn 1 DB chung. |
| [ADR-002](./ADR/002-rest-vs-grpc-and-rabbitmq-event-bus.md) | Hybrid REST + RabbitMQ/Amazon MQ + WebSocket | Pure gRPC / Amazon MSK | **Được:** Hấp thụ đột biến tải, chi phí Amazon MQ hợp lý (~$20/tháng so với MSK ~$150+/tháng), dễ bảo trì. **Đánh đổi:** Độ trễ lan truyền sự kiện tăng nhẹ (~50–150ms), phải xử lý idempotency. |
| [ADR-003](./ADR/003-redis-geo-vs-dynamodb-geohash.md) | ElastiCache Redis 7 Geospatial (Speed-first) | DynamoDB + Geohash (Scale-first) | **Được:** Truy vấn bán kính `< 2ms`, hỗ trợ TTL 15 giây tự nhiên cho offer tài xế. **Đánh đổi:** Chi phí RAM tăng theo số tài xế online; dữ liệu vị trí tạm thời (ephemeral). |
| [ADR-004](./ADR/004-ecs-fargate-vs-eks-vs-ec2.md) | AWS ECS Fargate (+ Fargate Spot) | Amazon EKS / Self-managed EC2 | **Được:** Không tốn phí $73/tháng control plane như EKS, không phải vá OS như EC2, tích hợp IAM/ALB/Circuit Breaker mượt mà. **Đánh đổi:** Phụ thuộc hệ sinh thái AWS (vendor lock-in). |
| [ADR-005](./ADR/005-rds-single-az-vs-multi-az-and-dr.md) | Single-AZ (dev) vs Multi-AZ + Read Replica (prod) | Multi-AZ mọi môi trường | **Được:** Prod đạt SLA 99.99%, RTO ~1–2 phút; Dev tiết kiệm 50% chi phí RDS. **Đánh đổi:** Multi-AZ tăng gấp đôi chi phí DB và thêm ~3–8ms write latency. |
| [ADR-006](./ADR/006-zero-trust-vpc-and-ssm-vs-bastion.md) | Zero Trust VPC + ECS Exec (SSM Session Manager) | Public Bastion Host (SSH) | **Được:** Không mở cổng 22 ra Internet, toàn bộ phiên thao tác có audit log trên CloudTrail. **Đánh đổi:** Thao tác kết nối DB để gỡ lỗi phức tạp hơn cho lập trình viên mới. |
| [ADR-007](./ADR/007-finops-graviton-and-fargate-spot.md) | Graviton (`t4g`) + Fargate Spot + S3 Endpoint | x86 On-Demand + 2 NAT GW | **Được:** Giảm ~36% tổng chi phí vận hành dev (~$145/tháng thay vì ~$225/tháng, hoặc <$5 cho cả học kỳ khi deploy theo phiên). **Đánh đổi:** Fargate Spot có thể bị AWS thu hồi (báo trước 2 phút), đòi hỏi graceful shutdown `SIGTERM`. |

---

## 4. Thách thức Kỹ thuật & Bài học Kinh nghiệm

1. **Vấn đề định tuyến đường dẫn trên ALB & xung đột Express route:** Ban đầu cả `UserService` và `DriverService` đều dùng prefix `/api/v1/drivers`, gây xung đột khi gộp sau một AWS ALB duy nhất, đồng thời `/users/:id` đặt trước `/users/me` khiến request hồ sơ bị bắt nhầm. **Bài học:** Cần chuẩn hóa API contract thống nhất qua API Gateway (Nginx local mô phỏng 1:1 AWS ALB) ngay từ giai đoạn thiết kế.
2. **Kết nối TLS tới AWS Managed Services (RDS, ElastiCache, Amazon MQ):** Khi chuyển từ Docker Compose sang AWS, ElastiCache bật encryption-in-transit yêu cầu `TLSConfig` trong Go Redis client, Amazon MQ bắt buộc `amqps://:5671`, và RDS PostgreSQL 15 bắt buộc SSL với AWS RDS Root CA. **Bài học:** Thiết kế cấu hình TLS dựa trên biến môi trường (`REDIS_TLS`, `sslmode=require`) và kiểm tra sớm tính tương thích trên Alpine Linux.
3. **Tính an toàn đồng thời trên AMQP channel trong Go & Prisma Migrations:** Thư viện `amqp091-go` không an toàn khi nhiều goroutine đồng thời gọi `Publish` trên cùng một channel; đồng thời `prisma migrate deploy` sẽ không tạo bảng nếu thiếu thư mục `prisma/migrations`. **Bài học:** Bọc mutex quanh thao tác publish trong Go, luôn commit SQL migration chuẩn, và cài `curl` + `openssl` trong Alpine image cho ECS HealthCheck.
4. **Bài toán "Con gà và quả trứng" khi triển khai ECR + ECS bằng Terraform:** ECS Service không thể khởi động nếu Docker image chưa được đẩy lên ECR. **Bài học:** Tách pha deploy trong `scripts/aws-deploy.ps1` (tạo ECR bằng `-target` → build & push `linux/amd64` → `terraform apply` toàn bộ hạ tầng).

---

## 5. Kết quả & Hướng Phát triển

### Kết quả đạt được
- Hoàn thiện 100% 10 User Stories (5 hành khách + 5 tài xế) chạy mượt mà trên cả Docker Compose local và hạ tầng AWS thực tế.
- Tích hợp giao diện **Web Demo Console với bản đồ trực quan** giúp trình diễn trực tiếp đặt xe, đếm ngược offer 15 giây, mô phỏng xe di chuyển GPS real-time qua WebSocket, thanh toán và chấm sao.
- Toàn bộ hạ tầng AWS (VPC, RDS, ElastiCache, Amazon MQ, ALB, ECS, KMS, Secrets Manager, CloudWatch, Budgets, FIS) được định nghĩa sạch sẽ bằng Terraform và triển khai/xóa chỉ với 1 lệnh.

### Hướng phát triển tương lai
- Tích hợp **Redis Pub/Sub Adapter** cho `NotificationService` để đồng bộ WebSocket khi scale nhiều instance `notification-service` đồng thời.
- Chuyển đổi Event Bus sang **Apache Kafka / Amazon MSK** (tận dụng lớp trừu tượng `IEventBus` đã chuẩn bị) khi lưu lượng vượt mức hàng chục nghìn sự kiện/giây.
- Tích hợp **Dynamic Surge Pricing** sử dụng dữ liệu cung-cầu theo vùng Geohash thời gian thực và tích hợp cổng thanh toán thực tế (VNPay / MoMo / Stripe).
- Nâng cấp xác thực người dùng trực tiếp sang **AWS Cognito Hosted UI + JWKS RS256** và gắn tên miền tùy chỉnh với **Route 53 + ACM HTTPS**.
