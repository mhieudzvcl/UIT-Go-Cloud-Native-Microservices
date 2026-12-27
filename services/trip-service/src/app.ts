import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { createTripRouter } from './routes/trip.routes';
import { errorHandler, notFound } from './middleware/error';
import { IEventBus } from './events/publisher';

export function createApp(eventBus: IEventBus) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({
    origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : '*',
    credentials: true,
  }));
  app.use(express.json());

  // CloudWatch EMF custom SLI metrics + AWS X-Ray Trace ID propagation
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    const traceId = req.header('x-amzn-trace-id') || req.header('x-request-id') || '';
    if (traceId) {
      res.setHeader('x-trace-id', traceId);
    }
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      if (process.env.ENABLE_CLOUDWATCH_EMF === 'true' && req.path !== '/health') {
        console.log(JSON.stringify({
          _aws: {
            Timestamp: Date.now(),
            CloudWatchMetrics: [{
              Namespace: 'UIT-Go/TripService',
              Dimensions: [['Service', 'Method']],
              Metrics: [
                { Name: 'Latency', Unit: 'Milliseconds' },
                { Name: '5xxError', Unit: 'Count' },
              ],
            }],
          },
          Service: 'trip-service',
          Method: req.method,
          Path: req.path,
          StatusCode: res.statusCode,
          Latency: durationMs,
          '5xxError': res.statusCode >= 500 ? 1 : 0,
          TraceId: traceId,
        }));
      }
    });
    next();
  });

  app.use(morgan('combined', { skip: (req) => req.path === '/health' }));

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
