import amqplib, { Channel, Connection } from 'amqplib';
import { v4 as uuidv4 } from 'uuid';
import { Event, EventHandler, IEventBus } from './IEventBus';

const EXCHANGE_NAME = 'uitgo.events';
const EXCHANGE_TYPE = 'topic';

/**
 * RabbitMQ implementation of IEventBus.
 *
 * Architecture:
 *   - One topic exchange: uitgo.events
 *   - Each service has dedicated queues (e.g., driver-service.trip.created)
 *   - Routing keys match event types (e.g., trip.created)
 *
 * Migration to Kafka:
 *   - Replace this file with KafkaEventBus.ts
 *   - Update factory in index.ts
 *   - Zero changes to business logic required
 */
export class RabbitMQEventBus implements IEventBus {
  private connection: Connection | null = null;
  private channel: Channel | null = null;
  private readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async connect(): Promise<void> {
    let retries = 10;
    while (retries > 0) {
      try {
        this.connection = await amqplib.connect(this.url);
        this.channel = await this.connection.createChannel();

        // Declare the main exchange (idempotent)
        await this.channel.assertExchange(EXCHANGE_NAME, EXCHANGE_TYPE, {
          durable: true,
        });

        console.log('[EventBus] Connected to RabbitMQ ✓');

        this.connection.on('error', (err) => {
          console.error('[EventBus] Connection error:', err.message);
        });

        this.connection.on('close', () => {
          console.warn('[EventBus] Connection closed. Reconnecting in 5s...');
          setTimeout(() => this.connect(), 5000);
        });

        return;
      } catch (err) {
        retries--;
        console.warn(`[EventBus] Connection failed. Retries left: ${retries}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    throw new Error('[EventBus] Failed to connect to RabbitMQ after 10 retries');
  }

  async disconnect(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
    console.log('[EventBus] Disconnected from RabbitMQ');
  }

  async publish(exchange: string, routingKey: string, event: Event): Promise<void> {
    if (!this.channel) throw new Error('[EventBus] Not connected');

    const message = Buffer.from(JSON.stringify(event));
    const published = this.channel.publish(exchange, routingKey, message, {
      persistent: true,
      contentType: 'application/json',
      messageId: event.id,
      timestamp: Date.now(),
    });

    if (!published) {
      throw new Error(`[EventBus] Failed to publish event: ${routingKey}`);
    }

    console.log(`[EventBus] Published: ${routingKey} | id=${event.id}`);
  }

  async subscribe(queue: string, routingKey: string, handler: EventHandler): Promise<void> {
    if (!this.channel) throw new Error('[EventBus] Not connected');

    // Declare queue (idempotent, survives restarts)
    await this.channel.assertQueue(queue, { durable: true });

    // Bind queue to exchange with routing key
    await this.channel.bindQueue(queue, EXCHANGE_NAME, routingKey);

    // Process one message at a time (fair dispatch)
    this.channel.prefetch(1);

    await this.channel.consume(queue, async (msg) => {
      if (!msg) return;

      try {
        const event: Event = JSON.parse(msg.content.toString());
        console.log(`[EventBus] Received: ${routingKey} | id=${event.id}`);
        await handler(event);
        this.channel!.ack(msg);
      } catch (err) {
        console.error(`[EventBus] Handler error for ${routingKey}:`, err);
        // Requeue on failure (with delay in production: use dead-letter exchange)
        this.channel!.nack(msg, false, false);
      }
    });

    console.log(`[EventBus] Subscribed: queue=${queue}, key=${routingKey}`);
  }
}

// ─── FACTORY ──────────────────────────────────────────────────────────────────
export function createEventBus(type: 'rabbitmq' | 'kafka' = 'rabbitmq'): IEventBus {
  const rabbitmqUrl = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672/';

  if (type === 'rabbitmq') {
    return new RabbitMQEventBus(rabbitmqUrl);
  }

  // TODO: return new KafkaEventBus(brokers) when migrating
  throw new Error(`EventBus type '${type}' not implemented yet`);
}

// ─── HELPER: create a standard Event object ───────────────────────────────────
export function createEvent(type: string, payload: Record<string, unknown>): Event {
  return {
    id: uuidv4(),
    type,
    timestamp: new Date().toISOString(),
    payload,
  };
}

export { EXCHANGE_NAME };
