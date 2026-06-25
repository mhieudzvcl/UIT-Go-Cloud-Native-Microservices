import { PrismaClient } from '@prisma/client';
import { createApp } from './app';
import { config } from './config/env';
import { RabbitMQEventBus } from './events/publisher';
import { setupSubscribers } from './events/subscriber';
import { TripService } from './services/trip.service';

const prisma = new PrismaClient();

async function bootstrap() {
  try {
    await prisma.$connect();
    console.log('[TripService] Connected to PostgreSQL ✓');

    const eventBus = new RabbitMQEventBus(config.rabbitmq.url);
    await eventBus.connect();

    const tripService = new TripService(eventBus);
    await setupSubscribers(eventBus, tripService);

    const app = createApp(eventBus);
    const server = app.listen(config.port, () => {
      console.log(`[TripService] Running on port ${config.port} ✓`);
    });

    const shutdown = async (signal: string) => {
      console.log(`${signal} received. Shutting down...`);
      server.close(async () => {
        await eventBus.disconnect();
        await prisma.$disconnect();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (error) {
    console.error('[TripService] Failed to start:', error);
    process.exit(1);
  }
}

bootstrap();
