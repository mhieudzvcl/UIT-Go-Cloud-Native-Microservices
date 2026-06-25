import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { createTripRouter } from './routes/trip.routes';
import { errorHandler, notFound } from './middleware/error';
import { IEventBus } from './events/publisher';

export function createApp(eventBus: IEventBus) {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json());
  app.use(morgan('combined'));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'healthy',
      service: 'trip-service',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  });

  app.use('/api/v1', createTripRouter(eventBus));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
