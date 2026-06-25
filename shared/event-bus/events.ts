/**
 * Event type constants — used across all services
 * 
 * Exchange: uitgo.events (topic exchange)
 * 
 * Migration note:
 *   In Kafka, these become topic names.
 *   In RabbitMQ, these are routing keys on the uitgo.events exchange.
 */

// ─── TRIP EVENTS ──────────────────────────────────────────────────────────────
export const EVENTS = {
  // TripService → DriverService
  TRIP_CREATED: 'trip.created',          // New trip request, find drivers
  TRIP_CANCELLED: 'trip.cancelled',      // Passenger cancelled

  // DriverService → TripService
  TRIP_ACCEPTED: 'trip.accepted',        // Driver accepted
  TRIP_REJECTED: 'trip.rejected',        // Driver rejected (try next driver)
  DRIVER_ARRIVED: 'driver.arrived',      // Driver at pickup point

  // TripService → PaymentService
  TRIP_COMPLETED: 'trip.completed',      // Trigger payment processing

  // PaymentService → NotificationService
  PAYMENT_SUCCESS: 'payment.success',    // Send receipt to passenger
  PAYMENT_FAILED: 'payment.failed',      // Alert passenger

  // DriverService → NotificationService
  DRIVER_LOCATION_UPDATED: 'driver.location.updated', // Real-time tracking

  // NotificationService → All
  NOTIFICATION_SENT: 'notification.sent',

  // System events
  USER_REGISTERED: 'user.registered',
  DRIVER_APPROVED: 'driver.approved',
} as const;

export type EventType = typeof EVENTS[keyof typeof EVENTS];

// ─── EVENT PAYLOAD TYPES ──────────────────────────────────────────────────────
export interface TripCreatedPayload {
  tripId: string;
  passengerId: string;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  estimatedFare: number;
}

export interface TripAcceptedPayload {
  tripId: string;
  driverId: string;
  passengerId: string;
  driverName: string;
  vehiclePlate: string;
  estimatedArrivalMinutes: number;
}

export interface TripCompletedPayload {
  tripId: string;
  driverId: string;
  passengerId: string;
  distanceKm: number;
  durationMinutes: number;
  finalFare: number;
}

export interface PaymentSuccessPayload {
  paymentId: string;
  tripId: string;
  passengerId: string;
  driverId: string;
  amount: number;
  method: string;
}

export interface DriverLocationPayload {
  driverId: string;
  tripId?: string;
  lat: number;
  lng: number;
  timestamp: string;
}
