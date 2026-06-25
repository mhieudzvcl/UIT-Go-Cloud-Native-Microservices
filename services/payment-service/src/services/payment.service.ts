import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const DRIVER_SHARE_RATIO = 0.80; // Driver gets 80%
const PLATFORM_FEE_RATIO = 0.20; // Platform gets 20%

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
      total,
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
    // Check for duplicate payment
    const existing = await prisma.payment.findUnique({ where: { tripId: input.tripId } });
    if (existing) {
      return existing; // Idempotent: return existing payment
    }

    const driverShare = input.amount * DRIVER_SHARE_RATIO;
    const platformFee = input.amount * PLATFORM_FEE_RATIO;

    const payment = await prisma.payment.create({
      data: {
        tripId: input.tripId,
        passengerId: input.passengerId,
        driverId: input.driverId,
        amount: input.amount,
        driverShare,
        platformFee,
        method: input.method || 'CASH',
        status: 'PROCESSING',
      },
    });

    try {
      // Simulate payment processing (integrate with actual payment gateway in production)
      await this.simulatePaymentGateway(payment.id, input.amount);

      const completed = await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'SUCCESS',
          processedAt: new Date(),
        },
      });

      return completed;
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

  async getPaymentHistory(passengerId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;
    const [payments, total] = await prisma.$transaction([
      prisma.payment.findMany({
        where: { passengerId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.payment.count({ where: { passengerId } }),
    ]);

    return {
      payments,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // Simulate payment gateway (replace with Stripe/VNPay/MoMo in production)
  private async simulatePaymentGateway(paymentId: string, amount: number): Promise<void> {
    // Simulate network latency
    await new Promise((r) => setTimeout(r, 100));

    // 95% success rate simulation
    if (Math.random() < 0.05) {
      throw new Error('Payment gateway timeout');
    }

    console.log(`[PaymentGateway] Processed payment ${paymentId}: ${amount.toLocaleString('vi-VN')} đ`);
  }
}
