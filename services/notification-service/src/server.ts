import http from 'http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { WebSocketServer } from './websocket/ws.server';
import { EventSubscriber } from './events/subscriber';
import { logger } from './config/logger';

const PORT = parseInt(process.env.PORT || '8004', 10);

async function bootstrap() {
  try {
    // Express for REST + health check
    const app = express();
    app.use(helmet());
    app.use(cors());
    app.use(express.json());

    app.get('/health', (_req, res) => {
      res.status(200).json({
        status: 'healthy',
        service: 'notification-service',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
      });
    });

    app.get('/api/v1/connections', (_req, res) => {
      res.json({
        success: true,
        data: { connectedUsers: wsServer.getConnectedUsers().length },
      });
    });

    // HTTP server (shared by Express + WebSocket)
    const server = http.createServer(app);

    // WebSocket server on /ws path
    const wsServer = new WebSocketServer(server);

    // RabbitMQ subscriber
    const subscriber = new EventSubscriber(wsServer);
    await subscriber.connect();

    server.listen(PORT, () => {
      logger.info(`[NotificationService] HTTP running on port ${PORT} ✓`);
      logger.info(`[NotificationService] WebSocket available at ws://localhost:${PORT}/ws ✓`);
    });

    const shutdown = async (signal: string) => {
      logger.info(`${signal} received. Shutting down...`);
      server.close(async () => {
        await subscriber.disconnect();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (error) {
    logger.error('[NotificationService] Failed to start:', error);
    process.exit(1);
  }
}

bootstrap();
