import { IEventBus, Event } from './publisher';
import { EVENTS } from './event-types';
import { TripService } from '../services/trip.service';
import { TripStatus } from '@prisma/client';

/**
 * TripService Event Subscriber
 * 
 * Listens for events from DriverService:
 *   - trip.accepted: driver accepted the trip
 *   - trip.rejected: driver rejected (would retry with next driver)
 *   - driver.arrived: driver at pickup point
 */
export async function setupSubscribers(eventBus: IEventBus, tripService: TripService): Promise<void> {
  // Driver accepted the trip
  await eventBus.subscribe(
    'trip-service.trip.accepted',
    EVENTS.TRIP_ACCEPTED,
    async (event: Event) => {
      const { tripId, driverId } = event.payload as { tripId: string; driverId: string };
      console.log(`[Subscriber] Trip accepted: tripId=${tripId}, driverId=${driverId}`);
      await tripService.updateTripStatus(tripId, TripStatus.ACCEPTED, driverId);
    }
  );

  // Driver arrived at pickup
  await eventBus.subscribe(
    'trip-service.driver.arrived',
    EVENTS.DRIVER_ARRIVED,
    async (event: Event) => {
      const { tripId } = event.payload as { tripId: string };
      console.log(`[Subscriber] Driver arrived: tripId=${tripId}`);
      await tripService.updateTripStatus(tripId, TripStatus.DRIVER_ARRIVED);
    }
  );

  console.log('[Subscribers] TripService event subscribers ready ✓');
}
