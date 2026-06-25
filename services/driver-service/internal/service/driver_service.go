package service

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/uit-go/driver-service/internal/events"
	"github.com/uit-go/driver-service/internal/models"
	"github.com/uit-go/driver-service/internal/repository"
)

// DriverService contains business logic for driver management
type DriverService struct {
	repo       *repository.RedisRepository
	eventBus   *events.EventBus
	radiusKm   float64
	offerTTL   time.Duration
}

// NewDriverService creates a new DriverService
func NewDriverService(repo *repository.RedisRepository, eb *events.EventBus, radiusKm float64, offerTimeoutSec int) *DriverService {
	return &DriverService{
		repo:     repo,
		eventBus: eb,
		radiusKm: radiusKm,
		offerTTL: time.Duration(offerTimeoutSec) * time.Second,
	}
}

// UpdateLocation updates driver's GPS position in Redis Geo
func (s *DriverService) UpdateLocation(ctx context.Context, driverID string, lat, lng float64) error {
	// Update geo index
	if err := s.repo.UpdateLocation(ctx, driverID, lat, lng); err != nil {
		return fmt.Errorf("update location: %w", err)
	}

	// Update driver record
	driver, err := s.repo.GetDriver(ctx, driverID)
	if err != nil || driver == nil {
		driver = &models.Driver{ID: driverID, Status: models.StatusOnline}
	}

	driver.Lat = lat
	driver.Lng = lng
	driver.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	if err := s.repo.UpsertDriver(ctx, driver); err != nil {
		return fmt.Errorf("upsert driver: %w", err)
	}

	// Publish location event for real-time tracking via NotificationService
	return s.eventBus.Publish("uitgo.events", "driver.location.updated", map[string]interface{}{
		"driverId":  driverID,
		"tripId":    driver.TripID,
		"lat":       lat,
		"lng":       lng,
		"timestamp": driver.UpdatedAt,
	})
}

// UpdateStatus sets driver online/offline
func (s *DriverService) UpdateStatus(ctx context.Context, driverID string, status models.DriverStatus) error {
	driver, err := s.repo.GetDriver(ctx, driverID)
	if err != nil || driver == nil {
		driver = &models.Driver{ID: driverID}
	}

	driver.Status = status
	driver.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	// Remove from geo index when going offline
	if status == models.StatusOffline {
		if err := s.repo.RemoveFromGeo(ctx, driverID); err != nil {
			return fmt.Errorf("remove from geo: %w", err)
		}
	}

	return s.repo.UpsertDriver(ctx, driver)
}

// GetDriver retrieves driver state
func (s *DriverService) GetDriver(ctx context.Context, driverID string) (*models.Driver, error) {
	return s.repo.GetDriver(ctx, driverID)
}

// SearchNearbyDrivers finds available drivers within radius
func (s *DriverService) SearchNearbyDrivers(ctx context.Context, lat, lng float64) ([]*models.SearchResult, error) {
	results, err := s.repo.SearchNearbyDrivers(ctx, lat, lng, s.radiusKm)
	if err != nil {
		return nil, fmt.Errorf("search drivers: %w", err)
	}

	// Filter: only ONLINE drivers
	available := make([]*models.SearchResult, 0, len(results))
	for _, r := range results {
		driver, err := s.repo.GetDriver(ctx, r.DriverID)
		if err != nil || driver == nil {
			continue
		}
		if driver.Status == models.StatusOnline {
			available = append(available, r)
		}
	}

	return available, nil
}

// SendTripOffer dispatches a trip offer to a driver with TTL
func (s *DriverService) SendTripOffer(ctx context.Context, driverID string, offer *models.TripOffer) error {
	offer.ExpiresAt = time.Now().Add(s.offerTTL).UTC().Format(time.RFC3339)

	if err := s.repo.CreateOffer(ctx, driverID, offer, s.offerTTL); err != nil {
		return fmt.Errorf("create offer: %w", err)
	}

	// Publish so NotificationService can push to driver's app
	return s.eventBus.Publish("uitgo.events", "driver.offer.sent", map[string]interface{}{
		"driverId": driverID,
		"offer":    offer,
	})
}

// AcceptTrip handles driver accepting a trip offer
func (s *DriverService) AcceptTrip(ctx context.Context, driverID, tripID string) error {
	offer, err := s.repo.GetOffer(ctx, driverID)
	if err != nil {
		return fmt.Errorf("get offer: %w", err)
	}
	if offer == nil || offer.TripID != tripID {
		return fmt.Errorf("offer expired or not found")
	}

	// Mark driver as busy
	driver, _ := s.repo.GetDriver(ctx, driverID)
	if driver == nil {
		driver = &models.Driver{ID: driverID}
	}
	driver.Status = models.StatusBusy
	driver.TripID = tripID
	driver.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	if err := s.repo.UpsertDriver(ctx, driver); err != nil {
		return err
	}
	if err := s.repo.RemoveFromGeo(ctx, driverID); err != nil {
		return err
	}
	if err := s.repo.DeleteOffer(ctx, driverID); err != nil {
		return err
	}

	// Notify TripService
	return s.eventBus.Publish("uitgo.events", "trip.accepted", map[string]interface{}{
		"tripId":    tripID,
		"driverId":  driverID,
		"eventId":   uuid.New().String(),
	})
}

// RejectTrip handles driver rejecting a trip offer
func (s *DriverService) RejectTrip(ctx context.Context, driverID, tripID string) error {
	if err := s.repo.DeleteOffer(ctx, driverID); err != nil {
		return err
	}

	// Notify TripService to try another driver
	return s.eventBus.Publish("uitgo.events", "trip.rejected", map[string]interface{}{
		"tripId":   tripID,
		"driverId": driverID,
	})
}
