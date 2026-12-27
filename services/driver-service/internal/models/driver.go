package models

// DriverStatus represents the availability of a driver
type DriverStatus string

const (
	StatusOffline DriverStatus = "OFFLINE"
	StatusOnline  DriverStatus = "ONLINE" // Available to receive trips
	StatusBusy    DriverStatus = "BUSY"   // Currently on a trip
)

// Driver represents the runtime state of a driver (stored in Redis)
type Driver struct {
	ID          string       `json:"id"`
	UserID      string       `json:"userId,omitempty"`
	Status      DriverStatus `json:"status"`
	Lat         float64      `json:"lat"`
	Lng         float64      `json:"lng"`
	TripID      string       `json:"tripId,omitempty"`
	PassengerID string       `json:"passengerId,omitempty"` // Bound during active trip for live GPS push
	UpdatedAt   string       `json:"updatedAt"`
}

// LocationUpdateRequest is the request body for updating driver location
type LocationUpdateRequest struct {
	Lat float64 `json:"lat" binding:"required"`
	Lng float64 `json:"lng" binding:"required"`
}

// StatusUpdateRequest is the request body for updating driver status
type StatusUpdateRequest struct {
	Status DriverStatus `json:"status" binding:"required,oneof=ONLINE OFFLINE"`
}

// SearchResult is a nearby driver with distance info
type SearchResult struct {
	DriverID string  `json:"driverId"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	Distance float64 `json:"distanceKm"`
}

// TripOffer represents a pending trip offer sent to a driver
type TripOffer struct {
	TripID         string  `json:"tripId"`
	PassengerID    string  `json:"passengerId"`
	PickupLat      float64 `json:"pickupLat"`
	PickupLng      float64 `json:"pickupLng"`
	PickupAddress  string  `json:"pickupAddress,omitempty"`
	DropoffLat     float64 `json:"dropoffLat"`
	DropoffLng     float64 `json:"dropoffLng"`
	DropoffAddress string  `json:"dropoffAddress,omitempty"`
	DistanceKm     float64 `json:"distanceKm,omitempty"`
	EstimatedFare  float64 `json:"estimatedFare"`
	ExpiresAt      string  `json:"expiresAt"` // 15 seconds from dispatch
}
