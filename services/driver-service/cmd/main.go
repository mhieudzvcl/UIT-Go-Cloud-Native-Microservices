package main

import (
	"context"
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

	redisClient := redis.NewClient(&redis.Options{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
		DB:       cfg.RedisDB,
	})

	ctx := context.Background()
	if err := redisClient.Ping(ctx).Err(); err != nil {
		log.Fatalf("[DriverService] Failed to connect to Redis: %v", err)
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

	if cfg.Port != "8003" || os.Getenv("GIN_MODE") == "release" {
		gin.SetMode(gin.ReleaseMode)
	}

	router := gin.New()
	router.Use(gin.Logger(), gin.Recovery())

	// Health check
	router.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":    "healthy",
			"service":   "driver-service",
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
	})

	// API routes
	h := handlers.NewDriverHandler(svc)
	v1 := router.Group("/api/v1")
	{
		drivers := v1.Group("/drivers")
		{
			drivers.GET("/search", h.SearchDrivers)
			drivers.GET("/:id", h.GetDriver)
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
