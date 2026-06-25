/**
 * IEventBus — Abstraction layer for message queue
 * 
 * Swap implementations:
 *   - RabbitMQEventBus (current)
 *   - KafkaEventBus (future migration)
 * 
 * Business logic NEVER imports RabbitMQ/Kafka directly — only this interface.
 */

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
