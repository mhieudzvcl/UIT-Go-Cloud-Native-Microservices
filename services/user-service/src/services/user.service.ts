import { prisma } from '../config/database';
import { AppError } from '../middleware/error';
import { VehicleType } from '@prisma/client';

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
    // Check user exists and is a passenger
    const user = await prisma.user.findUnique({ where: { id: input.userId } });
    if (!user) throw new AppError('User not found', 404);

    // Check if already registered as driver
    const existingDriver = await prisma.driver.findUnique({
      where: { userId: input.userId },
    });
    if (existingDriver) {
      throw new AppError('Driver profile already exists', 409);
    }

    // Create driver profile and update user role
    const [driver] = await prisma.$transaction([
      prisma.driver.create({
        data: {
          userId: input.userId,
          licenseNumber: input.licenseNumber,
          vehiclePlate: input.vehiclePlate,
          vehicleType: input.vehicleType,
          vehicleModel: input.vehicleModel,
          vehicleColor: input.vehicleColor,
          status: 'PENDING_APPROVAL',
        },
      }),
      prisma.user.update({
        where: { id: input.userId },
        data: { role: 'DRIVER' },
      }),
    ]);

    return driver;
  }

  async getDriverProfile(driverId: string) {
    const driver = await prisma.driver.findUnique({
      where: { id: driverId },
      include: {
        user: {
          select: {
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
      },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    return user;
  }
}
