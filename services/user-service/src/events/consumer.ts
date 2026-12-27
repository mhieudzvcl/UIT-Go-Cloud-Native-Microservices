import amqplib from 'amqplib';
import { logger } from '../config/logger';
import { UserService } from '../services/user.service';

const EXCHANGE_NAME = 'uitgo.events';
const RABBITMQ_URL = process.env.RABBITMQ_URL || '';

type AmqpConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

export class UserEventConsumer {
  private connection: AmqpConnection | null = null;
  private channel: AmqpChannel | null = null;
  private userService = new UserService();

  async start(): Promise<void> {
    if (!RABBITMQ_URL) {
      logger.warn('[UserEventConsumer] RABBITMQ_URL not set, skipping event consumer');
      return;
    }

    let retries = 10;
    while (retries > 0) {
      try {
        this.connection = await amqplib.connect(RABBITMQ_URL);
        this.channel = await this.connection.createChannel();
        await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });

        const queue = 'user-service.trip.rated';
        await this.channel.assertQueue(queue, { durable: true });
        await this.channel.bindQueue(queue, EXCHANGE_NAME, 'trip.rated');
        this.channel.prefetch(5);

        await this.channel.consume(queue, async (msg) => {
          if (!msg || !this.channel) return;
          try {
            const event = JSON.parse(msg.content.toString());
            const { driverId, score } = event.payload || {};
            if (driverId && typeof score === 'number') {
              await this.userService.updateDriverRating(driverId, score);
              logger.info(`[UserEventConsumer] Updated rating for driver=${driverId}, score=${score}`);
            }
            this.channel.ack(msg);
          } catch (err) {
            logger.error('[UserEventConsumer] Error processing trip.rated:', err);
            this.channel.nack(msg, false, false);
          }
        });

        this.connection.on('error', (err) => logger.error('[UserEventConsumer] AMQP error:', err));
        logger.info('[UserEventConsumer] Subscribed to trip.rated ✓');
        return;
      } catch {
        retries--;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }

    logger.warn('[UserEventConsumer] Could not connect to RabbitMQ; continuing without consumer');
  }

  async stop(): Promise<void> {
    await this.channel?.close().catch(() => {});
    await this.connection?.close().catch(() => {});
  }
}
