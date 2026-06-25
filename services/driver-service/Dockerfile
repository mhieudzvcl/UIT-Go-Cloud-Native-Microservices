# Build stage
FROM golang:1.21-alpine AS builder

WORKDIR /app

# Install build dependencies
RUN apk add --no-cache git ca-certificates

# Copy go.mod first (go.sum will be generated if missing)
COPY go.mod ./
# Copy all source then generate go.sum + download deps in one step
COPY . .
RUN go mod tidy && go mod download

# Build with optimizations
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -ldflags="-w -s" -o /driver-service ./cmd/main.go

# Production stage (distroless for minimal attack surface)
FROM alpine:3.19 AS production

RUN apk add --no-cache ca-certificates curl

# Non-root user
RUN addgroup -g 1001 -S appgroup && \
    adduser -u 1001 -S appuser -G appgroup

COPY --from=builder /driver-service /driver-service

USER appuser

ENV GIN_MODE=release

EXPOSE 8003

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD curl -f http://localhost:8003/health || exit 1

ENTRYPOINT ["/driver-service"]
