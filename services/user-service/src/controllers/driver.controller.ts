import { Request, Response, NextFunction } from 'express';
import { UserService } from '../services/user.service';
import { VehicleType } from '@prisma/client';

const userService = new UserService();

export const registerDriver = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await userService.registerDriver({
      userId: req.user!.userId,
      licenseNumber: req.body.licenseNumber,
      vehiclePlate: req.body.vehiclePlate,
      vehicleType: req.body.vehicleType as VehicleType,
      vehicleModel: req.body.vehicleModel,
      vehicleColor: req.body.vehicleColor,
    });

    res.status(201).json({
      success: true,
      message: 'Driver registration submitted.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const getDriverProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const driver = await userService.getDriverProfile(req.params.id);

    res.status(200).json({
      success: true,
      data: driver,
    });
  } catch (err) {
    next(err);
  }
};

export const approveDriver = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const driver = await userService.approveDriver(req.params.id);
    res.status(200).json({
      success: true,
      message: 'Driver approved',
      data: driver,
    });
  } catch (err) {
    next(err);
  }
};
