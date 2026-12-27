package events

import (
	"context"
	"encoding/json"
	"log"

	"github.com/uit-go/driver-service/internal/models"
	"github.com/uit-go/driver-service/internal/service"
)

// TripCreatedPayload is emitted by TripService when a passenger books a trip
type TripCreatedPayload struct {
	TripID         string  `json:"tripId"`
	PassengerID    string  `json:"passengerId"`
	PickupLat      float64 `json:"pickupLat"`
	PickupLng      float64 `json:"pickupLng"`
	PickupAddress  string  `json:"pickupAddress"`
	DropoffLat     float64 `json:"dropoffLat"`
	DropoffLng     float64 `json:"dropoffLng"`
	DropoffAddress string  `json:"dropoffAddress"`
	DistanceKm     float64 `json:"distanceKm"`
	EstimatedFare  float64 `json:"estimatedFare"`
}

type Event struct {
	ID        string          `json:"id"`
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

// SetupConsumers wires all RabbitMQ subscriptions for DriverService
func SetupConsumers(eb *EventBus, svc *service.DriverService) error {
	if err := eb.Subscribe("driver-service.trip.created", "trip.created", handleTripCreated(svc)); err != nil {
		return err
	}
	if err := eb.Subscribe("driver-service.trip.cancelled", "trip.cancelled", handleTripFreed(svc, "cancelled")); err != nil {
		return err
	}
	if err := eb.Subscribe("driver-service.trip.completed", "trip.completed", handleTripFreed(svc, "completed")); err != nil {
		return err
	}

	log.Println("[Consumers] DriverService event consumers ready (trip.created, trip.cancelled, trip.completed) ✓")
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

		log.Printf("[Consumer] New trip: %s — searching drivers near (%.4f, %.4f)",
			payload.TripID, payload.PickupLat, payload.PickupLng)

		offer := &models.TripOffer{
			TripID:         payload.TripID,
			PassengerID:    payload.PassengerID,
			PickupLat:      payload.PickupLat,
			PickupLng:      payload.PickupLng,
			PickupAddress:  payload.PickupAddress,
			DropoffLat:     payload.DropoffLat,
			DropoffLng:     payload.DropoffLng,
			DropoffAddress: payload.DropoffAddress,
			DistanceKm:     payload.DistanceKm,
			EstimatedFare:  payload.EstimatedFare,
		}

		return svc.DispatchOfferForTrip(context.Background(), offer)
	}
}

func handleTripFreed(svc *service.DriverService, reason string) func(body []byte) error {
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
			return nil
		}

		log.Printf("[Consumer] Trip %s (%s) — returning driver %s to ONLINE", payload.TripID, reason, payload.DriverID)
		return svc.UpdateStatus(context.Background(), payload.DriverID, models.StatusOnline)
	}
}
