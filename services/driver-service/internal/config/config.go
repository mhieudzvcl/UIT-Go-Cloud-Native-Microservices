package config

import (
	"os"
	"strconv"
)

// Config holds all configuration for DriverService
type Config struct {
	Port                string
	RedisAddr           string
	RedisPassword       string
	RedisDB             int
	RabbitMQURL         string
	JWTSecret           string
	SearchRadiusKm      float64
	DriverOfferTimeout  int // seconds
	TripServiceURL      string
}

// Load reads configuration from environment variables with sensible defaults
func Load() *Config {
	return &Config{
		Port:               getEnv("PORT", "8003"),
		RedisAddr:          getEnv("REDIS_ADDR", "localhost:6379"),
		RedisPassword:      getEnv("REDIS_PASSWORD", ""),
		RedisDB:            getEnvInt("REDIS_DB", 0),
		RabbitMQURL:        getEnv("RABBITMQ_URL", "amqp://guest:guest@localhost:5672/"),
		JWTSecret:          getEnv("JWT_SECRET", "fallback-secret"),
		SearchRadiusKm:     getEnvFloat("SEARCH_RADIUS_KM", 5.0),
		DriverOfferTimeout: getEnvInt("DRIVER_OFFER_TIMEOUT_SEC", 15),
		TripServiceURL:     getEnv("TRIP_SERVICE_URL", "http://localhost:8002"),
	}
}

func getEnv(key, defaultVal string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return defaultVal
}

func getEnvInt(key string, defaultVal int) int {
	if val := os.Getenv(key); val != "" {
		if i, err := strconv.Atoi(val); err == nil {
			return i
		}
	}
	return defaultVal
}

func getEnvFloat(key string, defaultVal float64) float64 {
	if val := os.Getenv(key); val != "" {
		if f, err := strconv.ParseFloat(val, 64); err == nil {
			return f
		}
	}
	return defaultVal
}
