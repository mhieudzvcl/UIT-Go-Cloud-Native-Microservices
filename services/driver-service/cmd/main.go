package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"

	"github.com/uit-go/driver-service/internal/config"
	"github.com/uit-go/driver-service/internal/events"
	"github.com/uit-go/driver-service/internal/handlers"
	"github.com/uit-go/driver-service/internal/repository"
	"github.com/uit-go/driver-service/internal/service"
)

func main() {
	cfg := config.Load()

	redisOpts := &redis.Options{
		Addr:         cfg.RedisAddr,
		Password:     cfg.RedisPassword,
		DB:           cfg.RedisDB,
		DialTimeout:  5 * time.Second,
		ReadTimeout:  3 * time.Second,
		WriteTimeout: 3 * time.Second,
	}
	if cfg.RedisTLS {
		redisOpts.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		log.Println("[DriverService] Redis TLS enabled (ElastiCache encryption in transit)")
	}

	redisClient := redis.NewClient(redisOpts)

	ctx := context.Background()
	var pingErr error
	for i := 0; i < 10; i++ {
		if pingErr = redisClient.Ping(ctx).Err(); pingErr == nil {
			break
		}
		log.Printf("[DriverService] Waiting for Redis (%d/10): %v", i+1, pingErr)
		time.Sleep(2 * time.Second)
	}
	if pingErr != nil {
		log.Fatalf("[DriverService] Failed to connect to Redis: %v", pingErr)
	}
	log.Println("[DriverService] Connected to Redis ✓")

	eventBus := events.NewEventBus(cfg.RabbitMQURL)
	if err := eventBus.Connect(); err != nil {
		log.Fatalf("[DriverService] Failed to connect to RabbitMQ: %v", err)
	}
	defer eventBus.Close()

	repo := repository.NewRedisRepository(redisClient)
	svc := service.NewDriverService(repo, eventBus, cfg.SearchRadiusKm, cfg.DriverOfferTimeout)

	if err := events.SetupConsumers(eventBus, svc); err != nil {
		log.Fatalf("[DriverService] Failed to setup consumers: %v", err)
	}

	if os.Getenv("GIN_MODE") == "release" {
		gin.SetMode(gin.ReleaseMode)
	}

	router := gin.New()
	router.Use(gin.Recovery())

	// CORS middleware for direct/ALB access
	router.Use(func(c *gin.Context) {
		c.Writer.Header().Set("Access-Control-Allow-Origin", "*")
		c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		c.Writer.Header().Set("Access-Control-Allow-Headers", "Origin, Content-Type, Authorization, X-Amzn-Trace-Id")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	})

	// CloudWatch EMF Latency & Error SLI middleware
	router.Use(func(c *gin.Context) {
		start := time.Now()
		c.Next()
		if cfg.EnableCloudWatchEMF && c.Request.URL.Path != "/health" {
			latencyMs := float64(time.Since(start).Microseconds()) / 1000.0
			errCount := 0
			if c.Writer.Status() >= 500 {
				errCount = 1
			}
			emf := map[string]interface{}{
				"_aws": map[string]interface{}{
					"Timestamp": time.Now().UnixMilli(),
					"CloudWatchMetrics": []map[string]interface{}{{
						"Namespace":  "UIT-Go/DriverService",
						"Dimensions": [][]string{{"Service", "Method"}},
						"Metrics": []map[string]string{
							{"Name": "Latency", "Unit": "Milliseconds"},
							{"Name": "5xxError", "Unit": "Count"},
						},
					}},
				},
				"Service":    "driver-service",
				"Method":     c.Request.Method,
				"Path":       c.Request.URL.Path,
				"StatusCode": c.Writer.Status(),
				"Latency":    latencyMs,
				"5xxError":   errCount,
				"TraceId":    c.GetHeader("X-Amzn-Trace-Id"),
			}
			if b, err := json.Marshal(emf); err == nil {
				fmt.Println(string(b))
			}
		}
	})

	// Health check (checks Redis readiness too)
	router.GET("/health", func(c *gin.Context) {
		if err := redisClient.Ping(c.Request.Context()).Err(); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"status": "unhealthy", "service": "driver-service", "error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{
			"status":    "healthy",
			"service":   "driver-service",
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
	})

	h := handlers.NewDriverHandler(svc)
	v1 := router.Group("/api/v1")
	{
		drivers := v1.Group("/drivers")
		{
			drivers.GET("/search", h.SearchDrivers)
			drivers.GET("/:id", h.GetDriver)
			drivers.GET("/:id/offer", h.GetActiveOffer)
			drivers.PUT("/:id/location", h.UpdateLocation)
			drivers.PUT("/:id/status", h.UpdateStatus)
			drivers.POST("/:id/trips/:tripId/accept", h.AcceptTrip)
			drivers.POST("/:id/trips/:tripId/reject", h.RejectTrip)
		}
	}

	srv := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      router,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	go func() {
		log.Printf("[DriverService] Running on port %s ✓", cfg.Port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("[DriverService] Server error: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Println("[DriverService] Shutting down gracefully...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Fatalf("[DriverService] Forced shutdown: %v", err)
	}
	log.Println("[DriverService] Stopped ✓")
}
