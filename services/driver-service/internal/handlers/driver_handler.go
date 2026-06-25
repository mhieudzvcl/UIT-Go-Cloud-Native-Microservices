package handlers

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/uit-go/driver-service/internal/models"
	"github.com/uit-go/driver-service/internal/service"
)

// DriverHandler handles HTTP requests for the driver service
type DriverHandler struct {
	svc *service.DriverService
}

// NewDriverHandler creates a new DriverHandler
func NewDriverHandler(svc *service.DriverService) *DriverHandler {
	return &DriverHandler{svc: svc}
}

// UpdateLocation godoc
// PUT /api/v1/drivers/:id/location
// Updates a driver's GPS position
func (h *DriverHandler) UpdateLocation(c *gin.Context) {
	driverID := c.Param("id")

	var req models.LocationUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": err.Error()})
		return
	}

	if err := h.svc.UpdateLocation(c.Request.Context(), driverID, req.Lat, req.Lng); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "Location updated",
		"data":    gin.H{"driverId": driverID, "lat": req.Lat, "lng": req.Lng},
	})
}

// UpdateStatus godoc
// PUT /api/v1/drivers/:id/status
// Sets driver online/offline
func (h *DriverHandler) UpdateStatus(c *gin.Context) {
	driverID := c.Param("id")

	var req models.StatusUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": err.Error()})
		return
	}

	if err := h.svc.UpdateStatus(c.Request.Context(), driverID, req.Status); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "Status updated",
		"data":    gin.H{"driverId": driverID, "status": req.Status},
	})
}

// GetDriver godoc
// GET /api/v1/drivers/:id
// Returns driver state from Redis
func (h *DriverHandler) GetDriver(c *gin.Context) {
	driverID := c.Param("id")

	driver, err := h.svc.GetDriver(c.Request.Context(), driverID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}

	if driver == nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "error": "Driver not found"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "data": driver})
}

// SearchDrivers godoc
// GET /api/v1/drivers/search?lat=10.8231&lng=106.6297
// Finds nearby ONLINE drivers using Redis Geospatial
func (h *DriverHandler) SearchDrivers(c *gin.Context) {
	latStr := c.Query("lat")
	lngStr := c.Query("lng")

	lat, err := strconv.ParseFloat(latStr, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": "Invalid lat parameter"})
		return
	}

	lng, err := strconv.ParseFloat(lngStr, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": "Invalid lng parameter"})
		return
	}

	results, err := h.svc.SearchNearbyDrivers(c.Request.Context(), lat, lng)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"drivers": results,
			"count":   len(results),
		},
	})
}

// AcceptTrip godoc
// POST /api/v1/drivers/:id/trips/:tripId/accept
func (h *DriverHandler) AcceptTrip(c *gin.Context) {
	driverID := c.Param("id")
	tripID := c.Param("tripId")

	if err := h.svc.AcceptTrip(c.Request.Context(), driverID, tripID); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "message": "Trip accepted"})
}

// RejectTrip godoc
// POST /api/v1/drivers/:id/trips/:tripId/reject
func (h *DriverHandler) RejectTrip(c *gin.Context) {
	driverID := c.Param("id")
	tripID := c.Param("tripId")

	if err := h.svc.RejectTrip(c.Request.Context(), driverID, tripID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "message": "Trip rejected"})
}
