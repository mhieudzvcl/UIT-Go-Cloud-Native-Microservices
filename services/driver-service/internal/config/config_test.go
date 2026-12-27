package config

import (
	"os"
	"testing"
)

func TestLoadDefaults(t *testing.T) {
	os.Unsetenv("PORT")
	os.Unsetenv("REDIS_TLS")
	os.Unsetenv("DRIVER_OFFER_TIMEOUT_SEC")

	cfg := Load()
	if cfg.Port != "8003" {
		t.Fatalf("expected default port 8003, got %s", cfg.Port)
	}
	if cfg.RedisTLS {
		t.Fatalf("expected RedisTLS false by default")
	}
	if cfg.DriverOfferTimeout != 15 {
		t.Fatalf("expected 15s offer timeout, got %d", cfg.DriverOfferTimeout)
	}
}

func TestLoadRedisTLS(t *testing.T) {
	t.Setenv("REDIS_TLS", "true")
	cfg := Load()
	if !cfg.RedisTLS {
		t.Fatalf("expected RedisTLS true when env set")
	}
}
