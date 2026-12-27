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

// UpdateLocation PUT /api/v1/drivers/:id/location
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

// UpdateStatus PUT /api/v1/drivers/:id/status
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

// GetDriver GET /api/v1/drivers/:id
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

// GetActiveOffer GET /api/v1/drivers/:id/offer
func (h *DriverHandler) GetActiveOffer(c *gin.Context) {
	driverID := c.Param("id")
	offer, err := h.svc.GetActiveOffer(c.Request.Context(), driverID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": offer})
}

// SearchDrivers GET /api/v1/drivers/search?lat=10.8231&lng=106.6297&radius=5
func (h *DriverHandler) SearchDrivers(c *gin.Context) {
	lat, err := strconv.ParseFloat(c.Query("lat"), 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": "Invalid lat parameter"})
		return
	}

	lng, err := strconv.ParseFloat(c.Query("lng"), 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": "Invalid lng parameter"})
		return
	}

	radius, _ := strconv.ParseFloat(c.Query("radius"), 64)

	results, err := h.svc.SearchNearbyDrivers(c.Request.Context(), lat, lng, radius)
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

// AcceptTrip POST /api/v1/drivers/:id/trips/:tripId/accept
func (h *DriverHandler) AcceptTrip(c *gin.Context) {
	driverID := c.Param("id")
	tripID := c.Param("tripId")

	if err := h.svc.AcceptTrip(c.Request.Context(), driverID, tripID); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "message": "Trip accepted", "data": gin.H{"tripId": tripID, "driverId": driverID}})
}

// RejectTrip POST /api/v1/drivers/:id/trips/:tripId/reject
func (h *DriverHandler) RejectTrip(c *gin.Context) {
	driverID := c.Param("id")
	tripID := c.Param("tripId")

	if err := h.svc.RejectTrip(c.Request.Context(), driverID, tripID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "message": "Trip rejected; cascading to next driver"})
}
