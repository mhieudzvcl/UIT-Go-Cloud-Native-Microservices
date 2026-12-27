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
	geoKey            = "drivers:geo" // Redis Geo index for all ONLINE drivers
	offerKeyPrefix    = "offer:"      // Pending trip offers (15s TTL)
	tripMetaPrefix    = "tripmeta:"   // Active trip offer metadata for cascade retries
	rejectedKeyPrefix = "rejected:"   // Drivers who already rejected a given trip
	driverTTL         = 30 * time.Minute
)

// RedisRepository handles all driver data in Redis
type RedisRepository struct {
	client *redis.Client
}

// NewRedisRepository creates a new Redis repository
func NewRedisRepository(client *redis.Client) *RedisRepository {
	return &RedisRepository{client: client}
}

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

// UpdateLocation updates driver position in Redis Geo index — O(log(N))
func (r *RedisRepository) UpdateLocation(ctx context.Context, driverID string, lat, lng float64) error {
	return r.client.GeoAdd(ctx, geoKey, &redis.GeoLocation{
		Name:      driverID,
		Longitude: lng,
		Latitude:  lat,
	}).Err()
}

// RemoveFromGeo removes driver from geospatial index (when going OFFLINE or BUSY)
func (r *RedisRepository) RemoveFromGeo(ctx context.Context, driverID string) error {
	return r.client.ZRem(ctx, geoKey, driverID).Err()
}

// SearchNearbyDrivers finds drivers within radius sorted ASC by distance — O(N+log(M))
func (r *RedisRepository) SearchNearbyDrivers(
	ctx context.Context,
	lat, lng, radiusKm float64,
) ([]*models.SearchResult, error) {
	results, err := r.client.GeoRadius(ctx, geoKey, lng, lat, &redis.GeoRadiusQuery{
		Radius:    radiusKm,
		Unit:      "km",
		WithCoord: true,
		WithDist:  true,
		Count:     20,
		Sort:      "ASC",
	}).Result()

	if err != nil {
		return nil, fmt.Errorf("geo radius search: %w", err)
	}

	drivers := make([]*models.SearchResult, 0, len(results))
	for _, item := range results {
		drivers = append(drivers, &models.SearchResult{
			DriverID: item.Name,
			Lat:      item.Latitude,
			Lng:      item.Longitude,
			Distance: item.Dist,
		})
	}

	return drivers, nil
}

// CreateOffer stores a pending trip offer for a driver with TTL (15s)
func (r *RedisRepository) CreateOffer(ctx context.Context, driverID string, offer *models.TripOffer, ttl time.Duration) error {
	data, err := json.Marshal(offer)
	if err != nil {
		return err
	}
	return r.client.Set(ctx, offerKeyPrefix+driverID, data, ttl).Err()
}

// GetOffer retrieves a pending offer for a driver
func (r *RedisRepository) GetOffer(ctx context.Context, driverID string) (*models.TripOffer, error) {
	data, err := r.client.Get(ctx, offerKeyPrefix+driverID).Bytes()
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

// SaveTripOfferMeta persists trip offer details briefly so cascade retries can dispatch to the next driver
func (r *RedisRepository) SaveTripOfferMeta(ctx context.Context, offer *models.TripOffer) error {
	data, err := json.Marshal(offer)
	if err != nil {
		return err
	}
	return r.client.Set(ctx, tripMetaPrefix+offer.TripID, data, 5*time.Minute).Err()
}

// GetTripOfferMeta retrieves cached trip offer metadata
func (r *RedisRepository) GetTripOfferMeta(ctx context.Context, tripID string) (*models.TripOffer, error) {
	data, err := r.client.Get(ctx, tripMetaPrefix+tripID).Bytes()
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

// MarkDriverRejected records that driverID declined tripID so cascade matching skips them
func (r *RedisRepository) MarkDriverRejected(ctx context.Context, tripID, driverID string) error {
	key := rejectedKeyPrefix + tripID
	if err := r.client.SAdd(ctx, key, driverID).Err(); err != nil {
		return err
	}
	return r.client.Expire(ctx, key, 5*time.Minute).Err()
}

// IsDriverRejected checks whether driverID already rejected tripID
func (r *RedisRepository) IsDriverRejected(ctx context.Context, tripID, driverID string) bool {
	res, err := r.client.SIsMember(ctx, rejectedKeyPrefix+tripID, driverID).Result()
	return err == nil && res
}
