import app from './app';
import { prisma } from './config/database';
import { config } from './config/env';
import { logger } from './config/logger';

const PORT = config.port;

async function bootstrap() {
  try {
    // Test database connection
    await prisma.$connect();
    logger.info('Connected to PostgreSQL ✓');

    const server = app.listen(PORT, () => {
      logger.info(`UserService running on port ${PORT} [${config.nodeEnv}]`);
    });

    // Graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info(`${signal} received. Shutting down gracefully...`);
      server.close(async () => {
        await prisma.$disconnect();
        logger.info('Database connection closed');
        process.exit(0);
      });

      // Force close after 10s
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
