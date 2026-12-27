import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';

import userRoutes from './routes/user.routes';
import driverRoutes from './routes/driver.routes';
import { errorHandler, notFound } from './middleware/error';
import { logger } from './config/logger';

const app: Application = express();

// Trust ALB / Nginx reverse proxy headers (X-Forwarded-For)
app.set('trust proxy', 1);

// ─── Security Middleware ──────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : '*',
  credentials: true,
}));

// ─── Rate Limiting (configurable for load testing) ────────────────────────────
const maxRequests = parseInt(process.env.RATE_LIMIT_MAX || '1000', 10);
const maxAuthRequests = parseInt(process.env.AUTH_RATE_LIMIT_MAX || '200', 10);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: maxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests, please try again later' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: maxAuthRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many login attempts, please try again later' },
});

app.use('/api/v1/sessions', authLimiter);
app.use(limiter);

// ─── Parsing, Tracing & CloudWatch EMF Metrics ────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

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
            Namespace: 'UIT-Go/UserService',
            Dimensions: [['Service', 'Method']],
            Metrics: [
              { Name: 'Latency', Unit: 'Milliseconds' },
              { Name: '5xxError', Unit: 'Count' },
            ],
          }],
        },
        Service: 'user-service',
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

app.use(morgan('combined', {
  skip: (req) => req.path === '/health',
  stream: { write: (message) => logger.info(message.trim()) },
}));

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'healthy',
    service: 'user-service',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/v1', userRoutes);
app.use('/api/v1', driverRoutes);

// ─── Error Handlers ───────────────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

export default app;
