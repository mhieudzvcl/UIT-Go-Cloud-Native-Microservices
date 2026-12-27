import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const DRIVER_SHARE_RATIO = 0.8;
const PLATFORM_FEE_RATIO = 0.2;

export interface ProcessPaymentInput {
  tripId: string;
  passengerId: string;
  driverId: string;
  amount: number;
  method?: 'CASH' | 'CREDIT_CARD' | 'E_WALLET';
}

export class PaymentService {
  async calculateFare(distanceKm: number): Promise<{
    baseFare: number;
    distanceFare: number;
    total: number;
    breakdown: Record<string, number>;
  }> {
    const baseFare = parseFloat(process.env.BASE_FARE || '10000');
    const perKmRate = parseFloat(process.env.PER_KM_RATE || '5000');
    const minimumFare = parseFloat(process.env.MINIMUM_FARE || '15000');

    const distanceFare = distanceKm * perKmRate;
    const calculated = baseFare + distanceFare;
    const total = Math.max(calculated, minimumFare);

    return {
      baseFare,
      distanceFare,
      total: Math.round(total),
      breakdown: {
        baseFare,
        distanceFare: Math.round(distanceFare),
        total: Math.round(total),
        driverShare: Math.round(total * DRIVER_SHARE_RATIO),
        platformFee: Math.round(total * PLATFORM_FEE_RATIO),
      },
    };
  }

  async processPayment(input: ProcessPaymentInput) {
    // Idempotency guard: prevent double charging on AMQP redelivery
    const existing = await prisma.payment.findUnique({ where: { tripId: input.tripId } });
    if (existing) {
      return existing;
    }

    const driverShare = Math.round(input.amount * DRIVER_SHARE_RATIO);
    const platformFee = Math.round(input.amount * PLATFORM_FEE_RATIO);

    const payment = await prisma.payment.create({
      data: {
        tripId: input.tripId,
        passengerId: input.passengerId,
        driverId: input.driverId || 'unknown',
        amount: input.amount,
        driverShare,
        platformFee,
        method: input.method || 'CASH',
        status: 'PROCESSING',
      },
    });

    try {
      await this.simulatePaymentGateway(payment.id, input.amount);

      return await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'SUCCESS',
          processedAt: new Date(),
        },
      });
    } catch (err) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'FAILED',
          failureReason: (err as Error).message,
        },
      });
      throw err;
    }
  }

  async getPayment(paymentId: string) {
    return prisma.payment.findUnique({ where: { id: paymentId } });
  }

  async getPaymentByTripId(tripId: string) {
    return prisma.payment.findUnique({ where: { tripId } });
  }

  async getPaymentHistory(userId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;
    const where = {
      OR: [{ passengerId: userId }, { driverId: userId }],
    };

    const [payments, total] = await prisma.$transaction([
      prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.payment.count({ where }),
    ]);

    return {
      payments,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getDriverEarnings(driverId: string) {
    const payments = await prisma.payment.findMany({
      where: { driverId, status: 'SUCCESS' },
      orderBy: { processedAt: 'desc' },
    });

    const totalRevenue = payments.reduce((sum, p) => sum + p.amount, 0);
    const totalDriverShare = payments.reduce((sum, p) => sum + p.driverShare, 0);
    const totalPlatformFee = payments.reduce((sum, p) => sum + p.platformFee, 0);

    return {
      driverId,
      completedTrips: payments.length,
      totalGrossRevenue: Math.round(totalRevenue),
      totalDriverEarnings: Math.round(totalDriverShare),
      totalPlatformFee: Math.round(totalPlatformFee),
      currency: 'VND',
      recentPayments: payments.slice(0, 10),
    };
  }

  private async simulatePaymentGateway(paymentId: string, amount: number): Promise<void> {
    await new Promise((r) => setTimeout(r, 50));

    // Configurable chaos failure rate (0 by default so demos/tests are deterministic)
    const failureRate = parseFloat(process.env.PAYMENT_FAILURE_RATE || '0');
    if (failureRate > 0 && Math.random() < failureRate) {
      throw new Error('Payment gateway timeout (simulated chaos failure)');
    }

    console.log(`[PaymentGateway] Processed payment ${paymentId}: ${amount.toLocaleString('vi-VN')} VND`);
  }
}
