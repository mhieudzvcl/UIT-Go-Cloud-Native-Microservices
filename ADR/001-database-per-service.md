# ADR-001: Microservices Decomposition & Database-per-Service

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
UIT-Go requires independent scaling of high-frequency real-time workloads (GPS tracking, nearby driver search) alongside strongly consistent transactional workloads (user accounts, trips, payments).

## Decision
Decompose the backend into **5 cohesive microservices**, each owning an isolated datastore:
1. `UserService` (Node.js/TypeScript) → PostgreSQL `uitgo_users`
2. `TripService` (Node.js/TypeScript) → PostgreSQL `uitgo_trips`
3. `DriverService` (Go/Gin) → Redis 7 (Geospatial + ephemeral driver/offer state)
4. `NotificationService` (Node.js/WebSocket) → In-memory active socket registry
5. `PaymentService` (Node.js/TypeScript) → PostgreSQL `uitgo_payments`

## Alternatives Considered
- **Shared Database Monolith:** Simpler transactions and lower initial RDS cost, but tight schema coupling prevents independent deployments and creates a single database bottleneck and blast radius.

## Trade-offs
- **Gained:** Independent deployments, fault isolation, polyglot persistence (PostgreSQL ACID + Redis Geo sub-ms reads), and language optimization (Go for high-concurrency GPS ingestion).
- **Paid:** Distributed transactions replaced by Eventual Consistency (Saga/Event-driven), higher operational overhead (3 RDS instances + Redis), and cross-service joins replaced by API calls / event payload enrichment.
