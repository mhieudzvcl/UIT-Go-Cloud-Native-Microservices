import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '8002', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwt: {
    secret: process.env.JWT_SECRET || 'fallback-secret',
  },
  rabbitmq: {
    url: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672/',
  },
  services: {
    userServiceUrl: process.env.USER_SERVICE_URL || 'http://localhost:8001',
    driverServiceUrl: process.env.DRIVER_SERVICE_URL || 'http://localhost:8003',
  },
  pricing: {
    baseFare: parseFloat(process.env.BASE_FARE || '10000'),
    perKmRate: parseFloat(process.env.PER_KM_RATE || '5000'),
    minimumFare: parseFloat(process.env.MINIMUM_FARE || '15000'),
  },
};
