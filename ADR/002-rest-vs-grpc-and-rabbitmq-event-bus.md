# ADR-002: Hybrid Communication — REST + Asynchronous RabbitMQ/Amazon MQ + WebSocket

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
Services need both low-latency request/response APIs (client-facing & driver metadata lookup) and resilient asynchronous workflows (trip matching, payment processing, live notifications) that survive traffic spikes without cascading failures.

## Decision
Adopt a **hybrid communication model**:
- **REST over HTTP/JSON** via AWS ALB (external) and AWS Cloud Map private DNS (internal) with Circuit Breaker + Retry.
- **Asynchronous Event Bus (RabbitMQ locally, Amazon MQ for RabbitMQ on AWS)** using a durable Topic Exchange (`uitgo.events`) wrapped behind an `IEventBus` abstraction (Kafka-ready).
- **WebSocket (`ws`)** via `NotificationService` for sub-second push to passengers and drivers.

## Alternatives Considered
- **Pure Synchronous REST/gRPC:** Easier to debug initially, but a spike in trip requests or slow `PaymentService` directly blocks `TripService` and cascades failures.
- **gRPC for all internal calls:** Lower serialization overhead and strict Protobuf contracts, but adds build-pipeline complexity (proto codegen across Go & TS) and requires HTTP/2 ALB configuration with marginal latency gain given our internal calls are minimal (most inter-service flows are async events).
- **Amazon MSK (Managed Kafka):** Higher throughput for millions of events/sec, but costs ~$150+/month minimum even idle, whereas Amazon MQ `mq.t3.micro` is ~$20/month and fits SE360's budget while preserving the `IEventBus` migration path.

## Trade-offs
- **Gained:** Traffic burst absorption, loose coupling, automatic retry/idempotency, easy local dev parity.
- **Paid:** Eventual consistency (~50–200ms propagation delay between trip creation and driver offer), requires idempotent consumers (`payment-service` deduplicates by `tripId`; `trip-service` uses optimistic state transition).
