import { Router } from 'express';
import { TripController } from '../controllers/trip.controller';
import { authenticate } from '../middleware/auth';
import { IEventBus } from '../events/publisher';

export function createTripRouter(eventBus: IEventBus): Router {
  const router = Router();
  const controller = new TripController(eventBus);

  // Passenger routes (authenticated)
  router.post('/trips', authenticate, controller.createTrip);
  router.get('/trips/history', authenticate, controller.getTripHistory);
  router.get('/trips/:id', authenticate, controller.getTrip);
  router.post('/trips/:id/cancel', authenticate, controller.cancelTrip);
  router.post('/trips/:id/complete', authenticate, controller.completeTrip);
  router.post('/trips/:id/rate', authenticate, controller.rateTrip);

  // Internal endpoints (called by DriverService within Docker network)
  router.post('/internal/trips/:id/accept', controller.acceptTrip);

  return router;
}
