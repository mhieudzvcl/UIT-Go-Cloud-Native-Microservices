// Re-export from shared event bus
// In production: import directly from shared package
// For local dev: copy this pattern to each service

import amqplib, { Channel, Connection } from 'amqplib';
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

export class RabbitMQEventBus implements IEventBus {
  private connection: Connection | null = null;
  private channel: Channel | null = null;

  constructor(private readonly url: string) {}

  async connect(): Promise<void> {
    let retries = 10;
    while (retries > 0) {
      try {
        this.connection = await amqplib.connect(this.url);
        this.channel = await this.connection.createChannel();
        await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
        console.log('[EventBus] Connected to RabbitMQ ✓');
        this.connection.on('close', () => setTimeout(() => this.connect(), 5000));
        return;
      } catch {
        retries--;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    throw new Error('[EventBus] Failed to connect to RabbitMQ');
  }

  async disconnect(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  async publish(exchange: string, routingKey: string, event: Event): Promise<void> {
    if (!this.channel) throw new Error('[EventBus] Not connected');
    this.channel.publish(exchange, routingKey, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
    });
    console.log(`[EventBus] Published: ${routingKey}`);
  }

  async subscribe(queue: string, routingKey: string, handler: EventHandler): Promise<void> {
    if (!this.channel) throw new Error('[EventBus] Not connected');
    await this.channel.assertQueue(queue, { durable: true });
    await this.channel.bindQueue(queue, EXCHANGE_NAME, routingKey);
    this.channel.prefetch(1);
    await this.channel.consume(queue, async (msg) => {
      if (!msg) return;
      try {
        const event: Event = JSON.parse(msg.content.toString());
        await handler(event);
        this.channel!.ack(msg);
      } catch (err) {
        console.error(`[EventBus] Handler error:`, err);
        this.channel!.nack(msg, false, false);
      }
    });
  }
}

export function createEvent(type: string, payload: Record<string, unknown>): Event {
  return { id: uuidv4(), type, timestamp: new Date().toISOString(), payload };
}

export { EXCHANGE_NAME };
