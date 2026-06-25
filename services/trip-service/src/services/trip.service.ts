import { PrismaClient, TripStatus } from '@prisma/client';
import { AppError } from '../middleware/error';
import { haversineDistance, calculateFare, estimateDuration } from './pricing.service';
import { IEventBus, createEvent } from '../events/publisher';
import { EVENTS } from '../events/event-types';

const prisma = new PrismaClient();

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

// Valid state transitions
const VALID_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  SEARCHING: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['DRIVER_ARRIVED', 'CANCELLED'],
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

  async createTrip(input: CreateTripInput) {
    const distanceKm = haversineDistance(
      input.pickupLat, input.pickupLng,
      input.dropoffLat, input.dropoffLng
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
      },
    });

    // Publish event: find available drivers
    await this.eventBus.publish(
      'uitgo.events',
      EVENTS.TRIP_CREATED,
      createEvent(EVENTS.TRIP_CREATED, {
        tripId: trip.id,
        passengerId: trip.passengerId,
        pickupLat: trip.pickupLat,
        pickupLng: trip.pickupLng,
        dropoffLat: trip.dropoffLat,
        dropoffLng: trip.dropoffLng,
        estimatedFare: trip.estimatedFare,
      })
    );

    return trip;
  }

  async getTripById(tripId: string) {
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      include: { rating: true },
    });

    if (!trip) throw new AppError('Trip not found', 404);
    return trip;
  }

  async cancelTrip(tripId: string, passengerId: string, reason?: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });

    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.passengerId !== passengerId) throw new AppError('Unauthorized', 403);
    if (!VALID_TRANSITIONS[trip.status].includes('CANCELLED')) {
      throw new AppError(`Cannot cancel a trip in status: ${trip.status}`, 400);
    }

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: reason || 'Cancelled by passenger',
      },
    });

    await this.eventBus.publish(
      'uitgo.events',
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
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });

    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.status !== 'SEARCHING') throw new AppError('Trip is no longer available', 400);

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'ACCEPTED',
        driverId,
        acceptedAt: new Date(),
      },
    });

    await this.eventBus.publish(
      'uitgo.events',
      EVENTS.TRIP_ACCEPTED,
      createEvent(EVENTS.TRIP_ACCEPTED, {
        tripId: updated.id,
        driverId,
        passengerId: updated.passengerId,
      })
    );

    return updated;
  }

  async completeTrip(tripId: string, driverId: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });

    if (!trip) throw new AppError('Trip not found', 404);
    if (trip.driverId !== driverId) throw new AppError('Unauthorized', 403);
    if (trip.status !== 'IN_PROGRESS') throw new AppError('Trip is not in progress', 400);

    const finalFare = trip.estimatedFare; // Could add surge pricing here

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        finalFare,
      },
    });

    await this.eventBus.publish(
      'uitgo.events',
      EVENTS.TRIP_COMPLETED,
      createEvent(EVENTS.TRIP_COMPLETED, {
        tripId: updated.id,
        driverId,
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
        driverId: trip.driverId!,
        score: input.score,
        comment: input.comment,
      },
    });

    return rating;
  }

  async getTripHistory(passengerId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;

    const [trips, total] = await prisma.$transaction([
      prisma.trip.findMany({
        where: { passengerId },
        include: { rating: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.trip.count({ where: { passengerId } }),
    ]);

    return {
      trips,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async updateTripStatus(tripId: string, newStatus: TripStatus, driverId?: string) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new AppError('Trip not found', 404);

    if (!VALID_TRANSITIONS[trip.status].includes(newStatus)) {
      throw new AppError(`Invalid transition: ${trip.status} → ${newStatus}`, 400);
    }

    const updateData: Record<string, unknown> = { status: newStatus };

    if (newStatus === 'DRIVER_ARRIVED') updateData.pickedUpAt = new Date();
    if (newStatus === 'IN_PROGRESS') updateData.pickedUpAt = new Date();
    if (newStatus === 'COMPLETED') {
      updateData.completedAt = new Date();
      updateData.finalFare = trip.estimatedFare;
    }

    return prisma.trip.update({ where: { id: tripId }, data: updateData });
  }
}
