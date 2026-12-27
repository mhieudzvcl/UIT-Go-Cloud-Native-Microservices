import { Request, Response, NextFunction } from 'express';
import { PaymentService } from '../services/payment.service';

const paymentService = new PaymentService();

export const calculateFare = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const distanceKm = parseFloat((req.query.distanceKm as string) || '0');
    if (isNaN(distanceKm) || distanceKm < 0) {
      res.status(400).json({ success: false, error: 'Valid distanceKm is required' });
      return;
    }
    const result = await paymentService.calculateFare(distanceKm);
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

export const getPayment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const payment = await paymentService.getPayment(req.params.id);
    if (!payment) {
      res.status(404).json({ success: false, error: 'Payment not found' });
      return;
    }
    res.status(200).json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
};

export const getPaymentByTrip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const payment = await paymentService.getPaymentByTripId(req.params.tripId);
    if (!payment) {
      res.status(404).json({ success: false, error: 'Payment not found for trip' });
      return;
    }
    res.status(200).json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
};

export const getPaymentHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = parseInt((req.query.page as string) || '1', 10);
    const limit = parseInt((req.query.limit as string) || '10', 10);
    const result = await paymentService.getPaymentHistory(req.user!.userId, page, limit);
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

export const getDriverEarnings = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const driverId = req.params.driverId || req.user!.userId;
    const earnings = await paymentService.getDriverEarnings(driverId);
    res.status(200).json({ success: true, data: earnings });
  } catch (err) {
    next(err);
  }
};
