import { prisma } from '../config/database';
import { AppError } from '../middleware/error';
import { DriverStatus, VehicleType } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { config } from '../config/env';

export interface RegisterDriverInput {
  userId: string;
  licenseNumber: string;
  vehiclePlate: string;
  vehicleType: VehicleType;
  vehicleModel: string;
  vehicleColor: string;
}

export class UserService {
  async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        avatarUrl: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        driver: {
          select: {
            id: true,
            userId: true,
            licenseNumber: true,
            vehiclePlate: true,
            vehicleType: true,
            vehicleModel: true,
            vehicleColor: true,
            status: true,
            rating: true,
            totalTrips: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    return user;
  }

  async updateProfile(userId: string, data: { fullName?: string; phone?: string; avatarUrl?: string }) {
    const user = await prisma.user.update({
      where: { id: userId },
      data,
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        avatarUrl: true,
        updatedAt: true,
      },
    });

    return user;
  }

  async registerDriver(input: RegisterDriverInput) {
    const user = await prisma.user.findUnique({ where: { id: input.userId } });
    if (!user) throw new AppError('User not found', 404);

    const existingDriver = await prisma.driver.findUnique({
      where: { userId: input.userId },
    });
    if (existingDriver) {
      throw new AppError('Driver profile already exists', 409);
    }

    const autoApprove = process.env.AUTO_APPROVE_DRIVERS !== 'false';
    const initialStatus: DriverStatus = autoApprove ? 'APPROVED' : 'PENDING_APPROVAL';

    const [driver] = await prisma.$transaction([
      prisma.driver.create({
        data: {
          userId: input.userId,
          licenseNumber: input.licenseNumber,
          vehiclePlate: input.vehiclePlate,
          vehicleType: input.vehicleType,
          vehicleModel: input.vehicleModel,
          vehicleColor: input.vehicleColor,
          status: initialStatus,
        },
      }),
      prisma.user.update({
        where: { id: input.userId },
        data: { role: 'DRIVER' },
      }),
    ]);

    // Issue refreshed JWT containing DRIVER role
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: 'DRIVER' },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn } as jwt.SignOptions
    );

    return { driver, token };
  }

  async approveDriver(driverOrUserId: string) {
    const driver = await prisma.driver.findFirst({
      where: { OR: [{ id: driverOrUserId }, { userId: driverOrUserId }] },
    });
    if (!driver) throw new AppError('Driver not found', 404);

    return prisma.driver.update({
      where: { id: driver.id },
      data: { status: 'APPROVED' },
    });
  }

  async getDriverProfile(driverOrUserId: string) {
    const driver = await prisma.driver.findFirst({
      where: { OR: [{ id: driverOrUserId }, { userId: driverOrUserId }] },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            email: true,
            avatarUrl: true,
          },
        },
      },
    });

    if (!driver) {
      throw new AppError('Driver not found', 404);
    }

    return driver;
  }

  async updateDriverRating(driverOrUserId: string, newScore: number) {
    const driver = await prisma.driver.findFirst({
      where: { OR: [{ id: driverOrUserId }, { userId: driverOrUserId }] },
    });
    if (!driver) return null;

    const totalTrips = driver.totalTrips + 1;
    const avgRating = Number((((driver.rating * driver.totalTrips) + newScore) / totalTrips).toFixed(2));

    return prisma.driver.update({
      where: { id: driver.id },
      data: {
        rating: avgRating,
        totalTrips,
      },
    });
  }

  async getUserById(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        isActive: true,
        driver: {
          select: {
            id: true,
            vehiclePlate: true,
            vehicleType: true,
            vehicleModel: true,
            vehicleColor: true,
            rating: true,
            status: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    return user;
  }
}
