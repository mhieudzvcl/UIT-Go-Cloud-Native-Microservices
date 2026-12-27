// Event type constants for TripService
export const EVENTS = {
  TRIP_CREATED: 'trip.created',
  DRIVER_TRIP_ACCEPTED: 'driver.trip.accepted',
  TRIP_ACCEPTED: 'trip.accepted',
  TRIP_REJECTED: 'trip.rejected',
  TRIP_CANCELLED: 'trip.cancelled',
  DRIVER_ARRIVED: 'driver.arrived',
  TRIP_STARTED: 'trip.started',
  TRIP_COMPLETED: 'trip.completed',
  TRIP_RATED: 'trip.rated',
  PAYMENT_SUCCESS: 'payment.success',
} as const;
