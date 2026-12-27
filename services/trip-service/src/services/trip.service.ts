import axios from 'axios';
import { PrismaClient, TripStatus } from '@prisma/client';
import { AppError } from '../middleware/error';
import { haversineDistance, calculateFare, estimateDuration } from './pricing.service';
import { IEventBus, createEvent, EXCHANGE_NAME } from '../events/publisher';
import { EVENTS } from '../events/event-types';
import { CircuitBreaker, withRetry } from '../utils/resilience';

const prisma = new PrismaClient();
const USER_SERVICE_URL = process.env.USER_SERVICE_URL || 'http://user-service:8001';

const userServiceCircuit = new CircuitBreaker({
  name: 'user-service',
  failureThreshold: 5,
  resetTimeoutMs: 30000,
});

export interface CreateTripInput {
  passengerId: string;
  pickupLat: number;
  pickupLng: number;
  pickupAddress?: string;
  dropoffLat: number;
  dropoffLng: number;
  dropoffAddress?: string;
}

export interface RateTripInput {
  score: number;
  comment?: string;
}

const VALID_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  SEARCHING: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['DRIVER_ARRIVED', 'IN_PROGRESS', 'CANCELLED'],
  DRIVER_ARRIVED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export class TripService {
  private eventBus: IEventBus;

  constructor(eventBus: IEventBus) {
    this.eventBus = eventBus;
  }

  estimateTrip(pickupLat: number, pickupLng: number, dropoffLat: number, dropoffLng: number) {
    const distanceKm = haversineDistance(pickupLat, pickupLng, dropoffLat, dropoffLng);
    const estimatedFare = calculateFare(distanceKm);
    const estimatedDurationMin = estimateDuration(distanceKm);
    return {
      distanceKm: Number(distanceKm.toFixed(2)),
      estimatedFare,
      estimatedDurationMin,
      currency: 'VND',
    };
  }

  async createTrip(input: CreateTripInput) {
    if (
      typeof input.pickupLat !== 'number' ||
      typeof input.pickupLng !== 'number' ||
      typeof input.dropoffLat !== 'number' ||
      typeof input.dropoffLng !== 'number'
    ) {
      throw new AppError('Valid pickup and dropoff coordinates are required', 400);
    }

    const distanceKm = Number(
      haversineDistance(input.pickupLat, input.pickupLng, input.dropoffLat, input.dropoffLng).toFixed(2)
    );
    const estimatedFare = calculateFare(distanceKm);
    const estimatedDurationMin = estimateDuration(distanceKm);

    const trip = await prisma.trip.create({
      data: {
        passengerId: input.passengerId,
        status: 'SEARCHING',
        pickupLat: input.pickupLat,
        pickupLng: input.pickupLng,
        pickupAddress: input.pickupAddress,
        dropoffLat: input.dropoffLat,
        dropoffLng: input.dropoffLng,
        dropoffAddress: input.dropoffAddress,
        distanceKm,
        estimatedFare,
        estimatedDurationMin,
        auditLogs: {
          create: {
            fromStatus: null,
            toStatus: 'SEARCHING',
            actorId: input.passengerId,
            note: 'Trip requested by passenger',
          },
        },
      },
    });

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.TRIP_CREATED,
      createEvent(EVENTS.TRIP_CREATED, {
        tripId: trip.id,
        passengerId: trip.passengerId,
        pickupLat: trip.pickupLat,
        pickupLng: trip.pickupLng,
        pickupAddress: trip.pickupAddress || '',
        dropoffLat: trip.dropoffLat,
        dropoffLng: trip.dropoffLng,
        dropoffAddress: trip.dropoffAddress || '',
        distanceKm: trip.distanceKm,
        estimatedFare: trip.estimatedFare,
        estimatedDurationMin: trip.estimatedDurationMin,
      })
    );

    return trip;
  }

  async getTripById(tripId: string) {
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      include: {
        rating: true,
        auditLogs: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!trip) throw new AppError('Trip not found', 404);
    return trip;
  }

  async cancelTrip(tripId: string, actorId: string, reason?: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });

    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.passengerId !== actorId && trip.driverId !== actorId) {
      throw new AppError('Unauthorized to cancel this trip', 403);
    }
    if (!VALID_TRANSITIONS[trip.status].includes('CANCELLED')) {
      throw new AppError(`Cannot cancel a trip in status: ${trip.status}`, 400);
    }

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: reason || 'Cancelled by user',
        auditLogs: {
          create: {
            fromStatus: trip.status,
            toStatus: 'CANCELLED',
            actorId,
            note: reason || 'Cancelled by user',
          },
        },
      },
    });

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.TRIP_CANCELLED,
      createEvent(EVENTS.TRIP_CANCELLED, {
        tripId: updated.id,
        driverId: updated.driverId,
        passengerId: updated.passengerId,
        reason: updated.cancelReason,
      })
    );

    return updated;
  }

  async acceptTrip(tripId: string, driverId: string) {
    // Optimistic concurrency: only transition if currently SEARCHING
    const result = await prisma.trip.updateMany({
      where: { id: tripId, status: 'SEARCHING' },
      data: {
        status: 'ACCEPTED',
        driverId,
        acceptedAt: new Date(),
      },
    });

    if (result.count === 0) {
      const existing = await prisma.trip.findUnique({ where: { id: tripId } });
      if (!existing) throw new AppError('Trip not found', 404);
      if (existing.status === 'ACCEPTED' && existing.driverId === driverId) {
        return existing; // Idempotent replay
      }
      throw new AppError(`Trip is no longer available (status: ${existing.status})`, 400);
    }

    await prisma.tripAuditLog.create({
      data: {
        tripId,
        fromStatus: 'SEARCHING',
        toStatus: 'ACCEPTED',
        actorId: driverId,
        note: 'Driver accepted trip offer',
      },
    });

    const updated = await prisma.trip.findUniqueOrThrow({ where: { id: tripId } });

    // Enrich driver metadata via resilient HTTP call to UserService (with Circuit Breaker + Retry)
    const driverMeta = await this.fetchDriverMetadata(driverId);

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.TRIP_ACCEPTED,
      createEvent(EVENTS.TRIP_ACCEPTED, {
        tripId: updated.id,
        driverId,
        passengerId: updated.passengerId,
        driverName: driverMeta.driverName,
        vehiclePlate: driverMeta.vehiclePlate,
        vehicleModel: driverMeta.vehicleModel,
        estimatedArrivalMinutes: 4,
      })
    );

    return updated;
  }

  async markDriverArrived(tripId: string, driverId: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.driverId && trip.driverId !== driverId) throw new AppError('Unauthorized', 403);
    if (!VALID_TRANSITIONS[trip.status].includes('DRIVER_ARRIVED')) {
      throw new AppError(`Cannot mark arrived from status: ${trip.status}`, 400);
    }

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'DRIVER_ARRIVED',
        arrivedAt: new Date(),
        auditLogs: {
          create: {
            fromStatus: trip.status,
            toStatus: 'DRIVER_ARRIVED',
            actorId: driverId,
            note: 'Driver arrived at pickup location',
          },
        },
      },
    });

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.DRIVER_ARRIVED,
      createEvent(EVENTS.DRIVER_ARRIVED, {
        tripId: updated.id,
        driverId: updated.driverId,
        passengerId: updated.passengerId,
      })
    );

    return updated;
  }

  async startTrip(tripId: string, driverId: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.driverId && trip.driverId !== driverId) throw new AppError('Unauthorized', 403);
    if (!VALID_TRANSITIONS[trip.status].includes('IN_PROGRESS')) {
      throw new AppError(`Cannot start trip from status: ${trip.status}`, 400);
    }

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'IN_PROGRESS',
        pickedUpAt: new Date(),
        auditLogs: {
          create: {
            fromStatus: trip.status,
            toStatus: 'IN_PROGRESS',
            actorId: driverId,
            note: 'Passenger picked up, trip started',
          },
        },
      },
    });

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.TRIP_STARTED,
      createEvent(EVENTS.TRIP_STARTED, {
        tripId: updated.id,
        driverId: updated.driverId,
        passengerId: updated.passengerId,
      })
    );

    return updated;
  }

  async completeTrip(tripId: string, driverId: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });

    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.driverId && trip.driverId !== driverId) throw new AppError('Unauthorized', 403);
    if (trip.status !== 'IN_PROGRESS' && trip.status !== 'DRIVER_ARRIVED' && trip.status !== 'ACCEPTED') {
      throw new AppError(`Cannot complete trip in status: ${trip.status}`, 400);
    }

    const finalFare = trip.estimatedFare;

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'COMPLETED',
        driverId: trip.driverId || driverId,
        completedAt: new Date(),
        finalFare,
        auditLogs: {
          create: {
            fromStatus: trip.status,
            toStatus: 'COMPLETED',
            actorId: driverId,
            note: `Trip completed. Final fare: ${finalFare} VND`,
          },
        },
      },
    });

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.TRIP_COMPLETED,
      createEvent(EVENTS.TRIP_COMPLETED, {
        tripId: updated.id,
        driverId: updated.driverId,
        passengerId: updated.passengerId,
        distanceKm: updated.distanceKm,
        durationMinutes: updated.estimatedDurationMin,
        finalFare,
      })
    );

    return updated;
  }

  async rateTrip(tripId: string, passengerId: string, input: RateTripInput) {
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      include: { rating: true },
    });

    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.passengerId !== passengerId) throw new AppError('Unauthorized', 403);
    if (trip.status !== 'COMPLETED') throw new AppError('Can only rate completed trips', 400);
    if (trip.rating) throw new AppError('Trip already rated', 409);

    if (input.score < 1 || input.score > 5) {
      throw new AppError('Score must be between 1 and 5', 400);
    }

    const rating = await prisma.rating.create({
      data: {
        tripId,
        passengerId,
        driverId: trip.driverId || 'unknown',
        score: input.score,
        comment: input.comment,
      },
    });

    await this.eventBus.publish(
      EXCHANGE_NAME,
      EVENTS.TRIP_RATED,
      createEvent(EVENTS.TRIP_RATED, {
        tripId,
        passengerId,
        driverId: rating.driverId,
        score: rating.score,
        comment: rating.comment || '',
      })
    );

    return rating;
  }

  async getTripHistory(userId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;
    const where = {
      OR: [{ passengerId: userId }, { driverId: userId }],
    };

    const [trips, total] = await prisma.$transaction([
      prisma.trip.findMany({
        where,
        include: { rating: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.trip.count({ where }),
    ]);

    return {
      trips,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  private async fetchDriverMetadata(driverId: string): Promise<{
    driverName: string;
    vehiclePlate: string;
    vehicleModel: string;
  }> {
    const fallback = () => ({
      driverName: 'Tài xế UIT-Go',
      vehiclePlate: '59A-UITGO',
      vehicleModel: 'Standard Vehicle',
    });

    return userServiceCircuit.execute(async () => {
      return withRetry(async () => {
        const res = await axios.get(`${USER_SERVICE_URL}/api/v1/users/${driverId}`, {
          timeout: 2000,
        });
        const user = res.data?.data;
        if (!user) return fallback();
        return {
          driverName: user.fullName || 'Tài xế UIT-Go',
          vehiclePlate: user.driver?.vehiclePlate || '59A-UITGO',
          vehicleModel: user.driver?.vehicleModel || 'Standard Vehicle',
        };
      }, 2, 100);
    }, fallback);
  }
}
