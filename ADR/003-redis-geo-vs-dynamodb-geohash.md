# ADR-003: Driver Location Storage — ElastiCache Redis Geospatial vs DynamoDB + Geohash

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
DriverService receives continuous GPS pings every few seconds and executes radius queries (`GET /drivers/search?lat=...&lng=...`) on every trip request. Latency directly determines matching UX (SLO: p95 < 150ms, location write p95 < 50ms).

## Decision
Select the **Speed-First approach: ElastiCache Redis 7 with native Geospatial commands (`GEOADD`, `GEORADIUS`)** combined with Go's lightweight goroutines.

## Alternatives Considered
- **Scale/Cost-First (DynamoDB + Geohashing):** Serverless auto-scaling for millions of writes/sec with pay-per-request pricing and durable persistence, but radius queries require scanning multiple neighboring geohash partitions (9-cell query fan-out) yielding ~10–30ms latency and added query complexity.
- **PostgreSQL + PostGIS:** Rich geospatial analytics, but heavy disk write amplification from GPS updates every 3 seconds degrades OLTP performance.

## Trade-offs
- **Gained:** Sub-millisecond reads/writes (`O(log N)` write, `O(N + log M)` radius search), native TTL keys (`offer:<driverId>` expires cleanly in exactly 15 seconds!).
- **Paid:** In-memory RAM cost scales with active driver count; data is ephemeral (acceptable because stale GPS locations older than 30 minutes have zero business value). If UIT-Go scales beyond 50,000+ concurrent drivers, Redis Cluster sharding or DynamoDB + Geohash can replace the `RedisRepository` interface without changing business logic.
