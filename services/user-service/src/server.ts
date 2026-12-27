import app from './app';
import { prisma } from './config/database';
import { config } from './config/env';
import { logger } from './config/logger';
import { UserEventConsumer } from './events/consumer';

const PORT = config.port;

async function bootstrap() {
  try {
    await prisma.$connect();
    logger.info('Connected to PostgreSQL ✓');

    const consumer = new UserEventConsumer();
    // Non-blocking startup so health check passes cleanly even if broker is starting
    consumer.start().catch((err) => logger.error('Event consumer error:', err));

    const server = app.listen(PORT, () => {
      logger.info(`UserService running on port ${PORT} [${config.nodeEnv}]`);
    });

    const shutdown = async (signal: string) => {
      logger.info(`${signal} received. Shutting down gracefully...`);
      server.close(async () => {
        await consumer.stop();
        await prisma.$disconnect();
        logger.info('Connections closed');
        process.exit(0);
      });

      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error('Failed to start UserService:', error);
    process.exit(1);
  }
}

bootstrap();
