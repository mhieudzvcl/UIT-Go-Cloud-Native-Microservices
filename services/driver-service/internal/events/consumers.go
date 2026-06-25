package events

import (
	"context"
	"encoding/json"
	"log"

	"github.com/uit-go/driver-service/internal/models"
	"github.com/uit-go/driver-service/internal/service"
)

// TripCreatedPayload is the payload from TripService when a new trip is created
type TripCreatedPayload struct {
	TripID        string  `json:"tripId"`
	PassengerID   string  `json:"passengerId"`
	PickupLat     float64 `json:"pickupLat"`
	PickupLng     float64 `json:"pickupLng"`
	DropoffLat    float64 `json:"dropoffLat"`
	DropoffLng    float64 `json:"dropoffLng"`
	EstimatedFare float64 `json:"estimatedFare"`
}

type Event struct {
	ID        string          `json:"id"`
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

// SetupConsumers sets up all event subscribers for DriverService
func SetupConsumers(eb *EventBus, svc *service.DriverService) error {
	// Listen for new trip requests → find & notify nearby drivers
	if err := eb.Subscribe(
		"driver-service.trip.created",
		"trip.created",
		handleTripCreated(svc),
	); err != nil {
		return err
	}

	// Listen for trip cancellations → free up driver
	if err := eb.Subscribe(
		"driver-service.trip.cancelled",
		"trip.cancelled",
		handleTripCancelled(svc),
	); err != nil {
		return err
	}

	log.Println("[Consumers] DriverService event consumers ready ✓")
	return nil
}

func handleTripCreated(svc *service.DriverService) func(body []byte) error {
	return func(body []byte) error {
		var event Event
		if err := json.Unmarshal(body, &event); err != nil {
			return err
		}

		var payload TripCreatedPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return err
		}

		log.Printf("[Consumer] New trip: %s — searching for drivers near (%.4f, %.4f)",
			payload.TripID, payload.PickupLat, payload.PickupLng)

		ctx := context.Background()

		// Search for nearby ONLINE drivers
		drivers, err := svc.SearchNearbyDrivers(ctx, payload.PickupLat, payload.PickupLng)
		if err != nil {
			return err
		}

		if len(drivers) == 0 {
			log.Printf("[Consumer] No drivers found for trip: %s", payload.TripID)
			// TODO: Publish trip.no_drivers_found event
			return nil
		}

		// Send offer to the closest driver
		closest := drivers[0]
		offer := &models.TripOffer{
			TripID:        payload.TripID,
			PassengerID:   payload.PassengerID,
			PickupLat:     payload.PickupLat,
			PickupLng:     payload.PickupLng,
			DropoffLat:    payload.DropoffLat,
			DropoffLng:    payload.DropoffLng,
			EstimatedFare: payload.EstimatedFare,
		}

		log.Printf("[Consumer] Sending offer to driver: %s (%.2f km away)", closest.DriverID, closest.Distance)
		return svc.SendTripOffer(ctx, closest.DriverID, offer)
	}
}

func handleTripCancelled(svc *service.DriverService) func(body []byte) error {
	return func(body []byte) error {
		var event Event
		if err := json.Unmarshal(body, &event); err != nil {
			return err
		}

		var payload struct {
			DriverID string `json:"driverId"`
			TripID   string `json:"tripId"`
		}
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return err
		}

		if payload.DriverID == "" {
			return nil // Not yet assigned to a driver
		}

		log.Printf("[Consumer] Trip cancelled: %s — freeing driver: %s", payload.TripID, payload.DriverID)
		return svc.UpdateStatus(context.Background(), payload.DriverID, models.StatusOnline)
	}
}
