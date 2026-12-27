import amqplib from 'amqplib';
import { v4 as uuidv4 } from 'uuid';

export interface Event {
  id: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export type EventHandler = (event: Event) => Promise<void>;

export interface IEventBus {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  publish(exchange: string, routingKey: string, event: Event): Promise<void>;
  subscribe(queue: string, routingKey: string, handler: EventHandler): Promise<void>;
}

const EXCHANGE_NAME = 'uitgo.events';

type AmqpConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

export class RabbitMQEventBus implements IEventBus {
  private connection: AmqpConnection | null = null;
  private channel: AmqpChannel | null = null;
  private subscriptions: Array<{ queue: string; routingKey: string; handler: EventHandler }> = [];
  private isClosing = false;

  constructor(private readonly url: string) {}

  async connect(): Promise<void> {
    let retries = 15;
    while (retries > 0) {
      try {
        this.connection = await amqplib.connect(this.url);
        this.channel = await this.connection.createChannel();
        await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
        console.log('[EventBus] Connected to RabbitMQ ✓');

        this.connection.on('error', (err) => {
          console.error('[EventBus] Connection error:', err.message);
        });

        this.connection.on('close', () => {
          if (!this.isClosing) {
            console.warn('[EventBus] Connection closed. Reconnecting in 5s...');
            setTimeout(() => this.reconnect(), 5000);
          }
        });

        return;
      } catch (err) {
        retries--;
        console.warn(`[EventBus] Connect failed (${(err as Error).message}), retries left: ${retries}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    throw new Error('[EventBus] Failed to connect to RabbitMQ');
  }

  private async reconnect(): Promise<void> {
    try {
      await this.connect();
      for (const sub of this.subscriptions) {
        await this.bindConsumer(sub.queue, sub.routingKey, sub.handler);
      }
    } catch (err) {
      console.error('[EventBus] Reconnect failed:', err);
    }
  }

  async disconnect(): Promise<void> {
    this.isClosing = true;
    await this.channel?.close().catch(() => {});
    await this.connection?.close().catch(() => {});
  }

  async publish(exchange: string, routingKey: string, event: Event): Promise<void> {
    if (!this.channel) throw new Error('[EventBus] Not connected');
    this.channel.publish(exchange, routingKey, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: event.id,
    });
    console.log(`[EventBus] Published: ${routingKey} (${event.id})`);
  }

  async subscribe(queue: string, routingKey: string, handler: EventHandler): Promise<void> {
    this.subscriptions.push({ queue, routingKey, handler });
    await this.bindConsumer(queue, routingKey, handler);
  }

  private async bindConsumer(queue: string, routingKey: string, handler: EventHandler): Promise<void> {
    if (!this.channel) throw new Error('[EventBus] Not connected');
    await this.channel.assertQueue(queue, { durable: true });
    await this.channel.bindQueue(queue, EXCHANGE_NAME, routingKey);
    this.channel.prefetch(5);
    await this.channel.consume(queue, async (msg) => {
      if (!msg || !this.channel) return;
      try {
        const event: Event = JSON.parse(msg.content.toString());
        await handler(event);
        this.channel.ack(msg);
      } catch (err) {
        console.error(`[EventBus] Handler error on ${routingKey}:`, err);
        this.channel.nack(msg, false, false);
      }
    });
  }
}

export function createEvent(type: string, payload: Record<string, unknown>): Event {
  return { id: uuidv4(), type, timestamp: new Date().toISOString(), payload };
}

export { EXCHANGE_NAME };
