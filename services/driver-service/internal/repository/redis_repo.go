package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/go-redis/redis/v8"
	"github.com/uit-go/driver-service/internal/models"
)

const (
	driverKeyPrefix   = "driver:"
	geoKey            = "drivers:geo"       // Redis Geo index for all ONLINE drivers
	offerKeyPrefix    = "offer:"            // Pending trip offers
	driverTTL         = 5 * time.Minute     // If no location update, mark stale
)

// RedisRepository handles all driver data in Redis
type RedisRepository struct {
	client *redis.Client
}

// NewRedisRepository creates a new Redis repository
func NewRedisRepository(client *redis.Client) *RedisRepository {
	return &RedisRepository{client: client}
}

// ─── DRIVER CRUD ──────────────────────────────────────────────────────────────

// UpsertDriver saves driver state to Redis
func (r *RedisRepository) UpsertDriver(ctx context.Context, driver *models.Driver) error {
	data, err := json.Marshal(driver)
	if err != nil {
		return fmt.Errorf("marshal driver: %w", err)
	}

	key := driverKeyPrefix + driver.ID
	return r.client.Set(ctx, key, data, driverTTL).Err()
}

// GetDriver retrieves driver state from Redis
func (r *RedisRepository) GetDriver(ctx context.Context, driverID string) (*models.Driver, error) {
	key := driverKeyPrefix + driverID
	data, err := r.client.Get(ctx, key).Bytes()
	if err == redis.Nil {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get driver: %w", err)
	}

	var driver models.Driver
	if err := json.Unmarshal(data, &driver); err != nil {
		return nil, fmt.Errorf("unmarshal driver: %w", err)
	}

	return &driver, nil
}

// ─── GEOSPATIAL ───────────────────────────────────────────────────────────────

// UpdateLocation updates driver position in Redis Geo index
// Time complexity: O(log(N)) where N = number of online drivers
func (r *RedisRepository) UpdateLocation(ctx context.Context, driverID string, lat, lng float64) error {
	return r.client.GeoAdd(ctx, geoKey, &redis.GeoLocation{
		Name:      driverID,
		Longitude: lng,
		Latitude:  lat,
	}).Err()
}

// RemoveFromGeo removes driver from geospatial index (when going OFFLINE)
func (r *RedisRepository) RemoveFromGeo(ctx context.Context, driverID string) error {
	return r.client.ZRem(ctx, geoKey, driverID).Err()
}

// SearchNearbyDrivers finds ONLINE drivers within radius
// Returns slice of (driverID, distanceKm) sorted by distance
// Time complexity: O(N+log(M)) — extremely fast for real-time use
func (r *RedisRepository) SearchNearbyDrivers(
	ctx context.Context,
	lat, lng, radiusKm float64,
) ([]*models.SearchResult, error) {
	results, err := r.client.GeoRadius(ctx, geoKey, lng, lat, &redis.GeoRadiusQuery{
		Radius:      radiusKm,
		Unit:        "km",
		WithCoord:   true,
		WithDist:    true,
		Count:       20, // Limit to top 20 closest
		Sort:        "ASC",
	}).Result()

	if err != nil {
		return nil, fmt.Errorf("geo radius search: %w", err)
	}

	drivers := make([]*models.SearchResult, 0, len(results))
	for _, r := range results {
		drivers = append(drivers, &models.SearchResult{
			DriverID: r.Name,
			Lat:      r.Latitude,
			Lng:      r.Longitude,
			Distance: r.Dist,
		})
	}

	return drivers, nil
}

// ─── TRIP OFFERS ──────────────────────────────────────────────────────────────

// CreateOffer stores a pending trip offer for a driver with 15-second TTL
func (r *RedisRepository) CreateOffer(ctx context.Context, driverID string, offer *models.TripOffer, ttl time.Duration) error {
	data, err := json.Marshal(offer)
	if err != nil {
		return err
	}

	key := offerKeyPrefix + driverID
	return r.client.Set(ctx, key, data, ttl).Err()
}

// GetOffer retrieves a pending offer for a driver
func (r *RedisRepository) GetOffer(ctx context.Context, driverID string) (*models.TripOffer, error) {
	key := offerKeyPrefix + driverID
	data, err := r.client.Get(ctx, key).Bytes()
	if err == redis.Nil {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var offer models.TripOffer
	if err := json.Unmarshal(data, &offer); err != nil {
		return nil, err
	}

	return &offer, nil
}

// DeleteOffer removes an offer (after accept/reject)
func (r *RedisRepository) DeleteOffer(ctx context.Context, driverID string) error {
	return r.client.Del(ctx, offerKeyPrefix+driverID).Err()
}
