package service

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/google/uuid"
	"github.com/uit-go/driver-service/internal/events"
	"github.com/uit-go/driver-service/internal/models"
	"github.com/uit-go/driver-service/internal/repository"
)

// DriverService contains business logic for driver management & geospatial matching
type DriverService struct {
	repo     *repository.RedisRepository
	eventBus *events.EventBus
	radiusKm float64
	offerTTL time.Duration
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

// UpdateLocation updates driver's GPS position in Redis Geo and broadcasts real-time tracking event
func (s *DriverService) UpdateLocation(ctx context.Context, driverID string, lat, lng float64) error {
	driver, err := s.repo.GetDriver(ctx, driverID)
	if err != nil || driver == nil {
		driver = &models.Driver{ID: driverID, Status: models.StatusOnline}
	}

	// Only keep ONLINE drivers in the search geospatial index
	if driver.Status == models.StatusOnline {
		if err := s.repo.UpdateLocation(ctx, driverID, lat, lng); err != nil {
			return fmt.Errorf("update location: %w", err)
		}
	}

	driver.Lat = lat
	driver.Lng = lng
	driver.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	if err := s.repo.UpsertDriver(ctx, driver); err != nil {
		return fmt.Errorf("upsert driver: %w", err)
	}

	// Publish location event including passengerId when on an active trip
	return s.eventBus.Publish("uitgo.events", "driver.location.updated", map[string]interface{}{
		"driverId":    driverID,
		"tripId":      driver.TripID,
		"passengerId": driver.PassengerID,
		"lat":         lat,
		"lng":         lng,
		"timestamp":   driver.UpdatedAt,
	})
}

// UpdateStatus sets driver ONLINE/OFFLINE and keeps Geo index synchronized
func (s *DriverService) UpdateStatus(ctx context.Context, driverID string, status models.DriverStatus) error {
	driver, err := s.repo.GetDriver(ctx, driverID)
	if err != nil || driver == nil {
		driver = &models.Driver{ID: driverID}
	}

	driver.Status = status
	if status == models.StatusOnline || status == models.StatusOffline {
		driver.TripID = ""
		driver.PassengerID = ""
	}
	driver.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	if status == models.StatusOffline {
		if err := s.repo.RemoveFromGeo(ctx, driverID); err != nil {
			return fmt.Errorf("remove from geo: %w", err)
		}
	} else if status == models.StatusOnline && (driver.Lat != 0 || driver.Lng != 0) {
		if err := s.repo.UpdateLocation(ctx, driverID, driver.Lat, driver.Lng); err != nil {
			return fmt.Errorf("re-add to geo: %w", err)
		}
	}

	return s.repo.UpsertDriver(ctx, driver)
}

// GetDriver retrieves driver runtime state
func (s *DriverService) GetDriver(ctx context.Context, driverID string) (*models.Driver, error) {
	return s.repo.GetDriver(ctx, driverID)
}

// GetActiveOffer retrieves the currently pending 15s offer for a driver (if any)
func (s *DriverService) GetActiveOffer(ctx context.Context, driverID string) (*models.TripOffer, error) {
	return s.repo.GetOffer(ctx, driverID)
}

// SearchNearbyDrivers finds ONLINE drivers within radius (km)
func (s *DriverService) SearchNearbyDrivers(ctx context.Context, lat, lng, customRadiusKm float64) ([]*models.SearchResult, error) {
	radius := s.radiusKm
	if customRadiusKm > 0 && customRadiusKm <= 50 {
		radius = customRadiusKm
	}

	results, err := s.repo.SearchNearbyDrivers(ctx, lat, lng, radius)
	if err != nil {
		return nil, fmt.Errorf("search drivers: %w", err)
	}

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

// DispatchOfferForTrip finds the closest eligible ONLINE driver who hasn't rejected the trip
func (s *DriverService) DispatchOfferForTrip(ctx context.Context, offer *models.TripOffer) error {
	_ = s.repo.SaveTripOfferMeta(ctx, offer)

	drivers, err := s.SearchNearbyDrivers(ctx, offer.PickupLat, offer.PickupLng, s.radiusKm)
	if err != nil {
		return err
	}

	for _, candidate := range drivers {
		if s.repo.IsDriverRejected(ctx, offer.TripID, candidate.DriverID) {
			continue
		}
		// Skip if driver already has another pending offer
		if existingOffer, _ := s.repo.GetOffer(ctx, candidate.DriverID); existingOffer != nil {
			continue
		}

		log.Printf("[Dispatch] Sending offer for trip=%s to driver=%s (%.2f km away)", offer.TripID, candidate.DriverID, candidate.Distance)
		return s.SendTripOffer(ctx, candidate.DriverID, offer)
	}

	log.Printf("[Dispatch] No available drivers found for trip=%s", offer.TripID)
	return s.eventBus.Publish("uitgo.events", "trip.no_drivers_found", map[string]interface{}{
		"tripId":      offer.TripID,
		"passengerId": offer.PassengerID,
	})
}

// SendTripOffer dispatches a trip offer to a driver with 15s TTL
func (s *DriverService) SendTripOffer(ctx context.Context, driverID string, offer *models.TripOffer) error {
	offer.ExpiresAt = time.Now().Add(s.offerTTL).UTC().Format(time.RFC3339)

	if err := s.repo.CreateOffer(ctx, driverID, offer, s.offerTTL); err != nil {
		return fmt.Errorf("create offer: %w", err)
	}

	return s.eventBus.Publish("uitgo.events", "driver.offer.sent", map[string]interface{}{
		"driverId":   driverID,
		"offer":      offer,
		"ttlSeconds": int(s.offerTTL.Seconds()),
	})
}

// AcceptTrip handles driver accepting a trip offer within the 15s window
func (s *DriverService) AcceptTrip(ctx context.Context, driverID, tripID string) error {
	offer, err := s.repo.GetOffer(ctx, driverID)
	if err != nil {
		return fmt.Errorf("get offer: %w", err)
	}
	if offer == nil || offer.TripID != tripID {
		return fmt.Errorf("offer expired or not found")
	}

	driver, _ := s.repo.GetDriver(ctx, driverID)
	if driver == nil {
		driver = &models.Driver{ID: driverID}
	}
	driver.Status = models.StatusBusy
	driver.TripID = tripID
	driver.PassengerID = offer.PassengerID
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

	// Publish driver.trip.accepted -> consumed by TripService which validates atomically & emits trip.accepted
	return s.eventBus.Publish("uitgo.events", "driver.trip.accepted", map[string]interface{}{
		"tripId":      tripID,
		"driverId":    driverID,
		"passengerId": offer.PassengerID,
		"eventId":     uuid.New().String(),
	})
}

// RejectTrip handles driver declining an offer and cascades to the next nearest ONLINE driver
func (s *DriverService) RejectTrip(ctx context.Context, driverID, tripID string) error {
	if err := s.repo.DeleteOffer(ctx, driverID); err != nil {
		return err
	}
	_ = s.repo.MarkDriverRejected(ctx, tripID, driverID)

	_ = s.eventBus.Publish("uitgo.events", "trip.rejected", map[string]interface{}{
		"tripId":   tripID,
		"driverId": driverID,
	})

	// Cascade retry to next available driver
	if offer, err := s.repo.GetTripOfferMeta(ctx, tripID); err == nil && offer != nil {
		go func() {
			if err := s.DispatchOfferForTrip(context.Background(), offer); err != nil {
				log.Printf("[RejectTrip] Cascade dispatch error for trip=%s: %v", tripID, err)
			}
		}()
	}

	return nil
}
