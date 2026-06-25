/**
 * KafkaEventBus — STUB for future migration
 *
 * To migrate from RabbitMQ to Kafka:
 *  1. npm install kafkajs
 *  2. Implement this class using KafkaJS
 *  3. In createEventBus(), change type to 'kafka'
 *  4. No changes needed in any service's business logic
 *
 * Kafka Topic naming (replaces RabbitMQ routing keys):
 *   uitgo.trip.created
 *   uitgo.trip.accepted
 *   uitgo.trip.completed
 *   uitgo.payment.success
 *   uitgo.driver.location.updated
 */

import { IEventBus, Event, EventHandler } from './IEventBus';

export class KafkaEventBus implements IEventBus {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(_brokers: string[]) {
    throw new Error(
      'KafkaEventBus is not yet implemented. ' +
      'Install kafkajs and implement the connect/publish/subscribe methods. ' +
      'See migration guide in shared/event-bus/KAFKA_MIGRATION.md'
    );
  }

  async connect(): Promise<void> {
    throw new Error('Not implemented');
  }

  async disconnect(): Promise<void> {
    throw new Error('Not implemented');
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async publish(_exchange: string, _routingKey: string, _event: Event): Promise<void> {
    throw new Error('Not implemented');
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async subscribe(_queue: string, _routingKey: string, _handler: EventHandler): Promise<void> {
    throw new Error('Not implemented');
  }
}
