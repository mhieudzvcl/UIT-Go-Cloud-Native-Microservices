import { IEventBus, Event } from './publisher';
import { EVENTS } from './event-types';
import { TripService } from '../services/trip.service';

/**
 * TripService Event Subscriber
 *
 * Consumes `driver.trip.accepted` published by DriverService when a driver accepts an offer.
 * Atomically assigns driverId, enriches driver metadata from UserService, and publishes `trip.accepted`.
 */
export async function setupSubscribers(eventBus: IEventBus, tripService: TripService): Promise<void> {
  await eventBus.subscribe(
    'trip-service.driver.trip.accepted',
    EVENTS.DRIVER_TRIP_ACCEPTED,
    async (event: Event) => {
      const { tripId, driverId } = event.payload as { tripId: string; driverId: string };
      console.log(`[Subscriber] Driver accepted trip offer: tripId=${tripId}, driverId=${driverId}`);
      await tripService.acceptTrip(tripId, driverId);
    }
  );

  console.log('[Subscribers] TripService event subscribers ready ✓');
}
