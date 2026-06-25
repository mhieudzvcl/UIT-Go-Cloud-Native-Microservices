import { Request, Response, NextFunction } from 'express';
import { TripService } from '../services/trip.service';
import { IEventBus } from '../events/publisher';

export class TripController {
  private tripService: TripService;

  constructor(eventBus: IEventBus) {
    this.tripService = new TripService(eventBus);
  }

  createTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.createTrip({
        passengerId: req.user!.userId,
        pickupLat: req.body.pickupLat,
        pickupLng: req.body.pickupLng,
        pickupAddress: req.body.pickupAddress,
        dropoffLat: req.body.dropoffLat,
        dropoffLng: req.body.dropoffLng,
        dropoffAddress: req.body.dropoffAddress,
      });

      res.status(201).json({ success: true, message: 'Trip created, searching for driver', data: trip });
    } catch (err) { next(err); }
  };

  getTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.getTripById(req.params.id);
      res.status(200).json({ success: true, data: trip });
    } catch (err) { next(err); }
  };

  cancelTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.cancelTrip(
        req.params.id,
        req.user!.userId,
        req.body.reason
      );
      res.status(200).json({ success: true, message: 'Trip cancelled', data: trip });
    } catch (err) { next(err); }
  };

  completeTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.completeTrip(req.params.id, req.user!.userId);
      res.status(200).json({ success: true, message: 'Trip completed', data: trip });
    } catch (err) { next(err); }
  };

  rateTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rating = await this.tripService.rateTrip(req.params.id, req.user!.userId, {
        score: req.body.score,
        comment: req.body.comment,
      });
      res.status(201).json({ success: true, message: 'Rating submitted', data: rating });
    } catch (err) { next(err); }
  };

  getTripHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const page = parseInt(req.query.page as string || '1');
      const limit = parseInt(req.query.limit as string || '10');
      const result = await this.tripService.getTripHistory(req.user!.userId, page, limit);
      res.status(200).json({ success: true, data: result });
    } catch (err) { next(err); }
  };

  // Internal endpoint for DriverService
  acceptTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trip = await this.tripService.acceptTrip(req.params.id, req.body.driverId);
      res.status(200).json({ success: true, data: trip });
    } catch (err) { next(err); }
  };
}
