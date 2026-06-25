// Event type constants for TripService
export const EVENTS = {
  TRIP_CREATED: 'trip.created',
  TRIP_ACCEPTED: 'trip.accepted',
  TRIP_REJECTED: 'trip.rejected',
  TRIP_CANCELLED: 'trip.cancelled',
  TRIP_COMPLETED: 'trip.completed',
  DRIVER_ARRIVED: 'driver.arrived',
  PAYMENT_SUCCESS: 'payment.success',
} as const;
