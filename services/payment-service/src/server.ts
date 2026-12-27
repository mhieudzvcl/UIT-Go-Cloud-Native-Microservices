import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { PrismaClient } from '@prisma/client';
import { authenticate, errorHandler } from './middleware';
import {
  calculateFare,
  getPayment,
  getPaymentByTrip,
  getPaymentHistory,
  getDriverEarnings,
} from './controllers/payment.controller';
import { PaymentService } from './services/payment.service';
import { setupPaymentConsumer, closePaymentConsumer } from './events/consumer';

const PORT = parseInt(process.env.PORT || '8005', 10);
const prisma = new PrismaClient();

async function bootstrap() {
  try {
    await prisma.$connect();
    console.log('[PaymentService] Connected to PostgreSQL ✓');

    const paymentService = new PaymentService();
    await setupPaymentConsumer(paymentService);

    const app = express();
    app.set('trust proxy', 1);
    app.use(helmet());
    app.use(cors());
    app.use(express.json());
    app.use(morgan('combined', { skip: (req) => req.path === '/health' }));

    app.get('/health', (_req, res) =>
      res.json({
        status: 'healthy',
        service: 'payment-service',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
      })
    );

    const v1 = express.Router();
    v1.get('/payments/calculate', calculateFare);
    v1.get('/payments/history', authenticate, getPaymentHistory);
    v1.get('/payments/driver/:driverId/earnings', authenticate, getDriverEarnings);
    v1.get('/payments/trip/:tripId', getPaymentByTrip);
    v1.get('/payments/:id', authenticate, getPayment);

    app.use('/api/v1', v1);
    app.use(errorHandler);

    const server = app.listen(PORT, () => {
      console.log(`[PaymentService] Running on port ${PORT} ✓`);
    });

    const shutdown = async () => {
      server.close(async () => {
        await closePaymentConsumer();
        await prisma.$disconnect();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (err) {
    console.error('[PaymentService] Failed to start:', err);
    process.exit(1);
  }
}

bootstrap();
