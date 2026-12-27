import { Request, Response, NextFunction } from 'express';
import { TripService } from '../services/trip.service';
import { IEventBus } from '../events/publisher';

export class TripController {
  private tripService: TripService;

  constructor(eventBus: IEventBus) {
    this.tripService = new TripService(eventBus);
  }

  estimateTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { pickupLat, pickupLng, dropoffLat, dropoffLng } = req.body;
      const estimate = this.tripService.estimateTrip(
        Number(pickupLat),
        Number(pickupLng),
        Number(dropoffLat),
        Number(dropoffLng)
      );
      res.status(200).json({ success: true, data: estimate });
    } catch (err) {
      next(err);
    }
  };

  createTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.createTrip({
        passengerId: req.user!.userId,
        pickupLat: Number(req.body.pickupLat),
        pickupLng: Number(req.body.pickupLng),
        pickupAddress: req.body.pickupAddress,
        dropoffLat: Number(req.body.dropoffLat),
        dropoffLng: Number(req.body.dropoffLng),
        dropoffAddress: req.body.dropoffAddress,
      });

      res.status(201).json({ success: true, message: 'Trip created, searching for driver', data: trip });
    } catch (err) {
      next(err);
    }
  };

  getTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.getTripById(req.params.id);
      res.status(200).json({ success: true, data: trip });
    } catch (err) {
      next(err);
    }
  };

  cancelTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.cancelTrip(
        req.params.id,
        req.user!.userId,
        req.body.reason
      );
      res.status(200).json({ success: true, message: 'Trip cancelled', data: trip });
    } catch (err) {
      next(err);
    }
  };

  arriveTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.markDriverArrived(req.params.id, req.user!.userId);
      res.status(200).json({ success: true, message: 'Driver arrived at pickup', data: trip });
    } catch (err) {
      next(err);
    }
  };

  startTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.startTrip(req.params.id, req.user!.userId);
      res.status(200).json({ success: true, message: 'Trip started', data: trip });
    } catch (err) {
      next(err);
    }
  };

  completeTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.completeTrip(req.params.id, req.user!.userId);
      res.status(200).json({ success: true, message: 'Trip completed', data: trip });
    } catch (err) {
      next(err);
    }
  };

  rateTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rating = await this.tripService.rateTrip(req.params.id, req.user!.userId, {
        score: Number(req.body.score),
        comment: req.body.comment,
      });
      res.status(201).json({ success: true, message: 'Rating submitted', data: rating });
    } catch (err) {
      next(err);
    }
  };

  getTripHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const page = parseInt((req.query.page as string) || '1', 10);
      const limit = parseInt((req.query.limit as string) || '10', 10);
      const result = await this.tripService.getTripHistory(req.user!.userId, page, limit);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  };

  // Internal endpoint for DriverService
  acceptTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.acceptTrip(req.params.id, req.body.driverId);
      res.status(200).json({ success: true, data: trip });
    } catch (err) {
      next(err);
    }
  };
}
