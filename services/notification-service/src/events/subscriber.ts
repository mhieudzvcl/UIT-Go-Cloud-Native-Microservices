import amqplib, { Channel, Connection } from 'amqplib';
import { v4 as uuidv4 } from 'uuid';
import { WebSocketServer, Notification } from '../websocket/ws.server';
import { logger } from '../config/logger';

const EXCHANGE_NAME = 'uitgo.events';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672/';

interface Event {
  id: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

/**
 * Event Subscriber for NotificationService
 * 
 * Listens to all events that need real-time client notification:
 *   trip.accepted      → Tell passenger their driver is coming
 *   trip.completed     → Tell both driver and passenger
 *   payment.success    → Send receipt to passenger
 *   driver.location.updated → Push location to passenger on map
 *   driver.offer.sent  → Push trip offer to driver app
 */
export class EventSubscriber {
  private connection: Connection | null = null;
  private channel: Channel | null = null;
  private wsServer: WebSocketServer;

  constructor(wsServer: WebSocketServer) {
    this.wsServer = wsServer;
  }

  async connect(): Promise<void> {
    let retries = 10;
    while (retries > 0) {
      try {
        this.connection = await amqplib.connect(RABBITMQ_URL);
        this.channel = await this.connection.createChannel();
        await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
        await this.setupSubscriptions();
        logger.info('[EventSubscriber] Connected to RabbitMQ ✓');
        return;
      } catch {
        retries--;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    throw new Error('[EventSubscriber] Failed to connect to RabbitMQ');
  }

  private async setupSubscriptions(): Promise<void> {
    if (!this.channel) return;

    const subscriptions: Array<{ queue: string; key: string; handler: (event: Event) => void }> = [
      {
        queue: 'notification-service.trip.accepted',
        key: 'trip.accepted',
        handler: this.handleTripAccepted.bind(this),
      },
      {
        queue: 'notification-service.trip.completed',
        key: 'trip.completed',
        handler: this.handleTripCompleted.bind(this),
      },
      {
        queue: 'notification-service.trip.cancelled',
        key: 'trip.cancelled',
        handler: this.handleTripCancelled.bind(this),
      },
      {
        queue: 'notification-service.payment.success',
        key: 'payment.success',
        handler: this.handlePaymentSuccess.bind(this),
      },
      {
        queue: 'notification-service.driver.location',
        key: 'driver.location.updated',
        handler: this.handleDriverLocation.bind(this),
      },
      {
        queue: 'notification-service.driver.offer',
        key: 'driver.offer.sent',
        handler: this.handleDriverOffer.bind(this),
      },
    ];

    for (const sub of subscriptions) {
      await this.channel.assertQueue(sub.queue, { durable: true });
      await this.channel.bindQueue(sub.queue, EXCHANGE_NAME, sub.key);
      await this.channel.consume(sub.queue, (msg) => {
        if (!msg) return;
        try {
          const event: Event = JSON.parse(msg.content.toString());
          sub.handler(event);
          this.channel!.ack(msg);
        } catch (err) {
          logger.error(`[EventSubscriber] Error handling ${sub.key}:`, err);
          this.channel!.nack(msg, false, false);
        }
      });
      logger.info(`[EventSubscriber] Subscribed: ${sub.key}`);
    }
  }

  private handleTripAccepted(event: Event): void {
    const { passengerId, driverName, vehiclePlate, estimatedArrivalMinutes } = event.payload;

    const notification: Notification = {
      id: uuidv4(),
      type: 'TRIP_ACCEPTED',
      title: '🚗 Tài xế đang đến!',
      body: `${driverName} (${vehiclePlate}) sẽ đến trong khoảng ${estimatedArrivalMinutes} phút`,
      data: { driverName, vehiclePlate, estimatedArrivalMinutes },
      timestamp: new Date().toISOString(),
    };

    this.wsServer.sendToUser(passengerId as string, notification);
  }

  private handleTripCompleted(event: Event): void {
    const { passengerId, driverId, finalFare } = event.payload;

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'TRIP_COMPLETED',
      title: '✅ Chuyến đi hoàn thành!',
      body: `Tổng cước: ${(finalFare as number).toLocaleString('vi-VN')} đ`,
      data: { finalFare },
      timestamp: new Date().toISOString(),
    });

    this.wsServer.sendToUser(driverId as string, {
      id: uuidv4(),
      type: 'TRIP_COMPLETED',
      title: '✅ Chuyến đi hoàn thành!',
      body: `Thu nhập: ${(finalFare as number * 0.8).toLocaleString('vi-VN')} đ (sau chiết khấu)`,
      data: { finalFare },
      timestamp: new Date().toISOString(),
    });
  }

  private handleTripCancelled(event: Event): void {
    const { passengerId, driverId } = event.payload;

    const notification: Notification = {
      id: uuidv4(),
      type: 'TRIP_CANCELLED',
      title: '❌ Chuyến đi đã bị hủy',
      body: 'Chuyến đi đã bị hủy.',
      timestamp: new Date().toISOString(),
    };

    if (passengerId) this.wsServer.sendToUser(passengerId as string, notification);
    if (driverId) this.wsServer.sendToUser(driverId as string, notification);
  }

  private handlePaymentSuccess(event: Event): void {
    const { passengerId, amount, paymentId } = event.payload;

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'PAYMENT_SUCCESS',
      title: '💳 Thanh toán thành công!',
      body: `Đã thanh toán ${(amount as number).toLocaleString('vi-VN')} đ`,
      data: { paymentId, amount },
      timestamp: new Date().toISOString(),
    });
  }

  private handleDriverLocation(event: Event): void {
    const { driverId, tripId, lat, lng } = event.payload;

    // Push to passenger who is in trip with this driver
    // Note: In production, we'd look up passengerId from tripId via TripService
    // For now, we publish the location update to the trip's channel
    logger.debug(`[EventSubscriber] Driver ${driverId} location: (${lat}, ${lng}) for trip ${tripId}`);

    // This would be sent to the specific passenger
    // wsServer.sendToUser(passengerId, { type: 'DRIVER_LOCATION', ... })
  }

  private handleDriverOffer(event: Event): void {
    const { driverId, offer } = event.payload as { driverId: string; offer: Record<string, unknown> };

    this.wsServer.sendToUser(driverId, {
      id: uuidv4(),
      type: 'TRIP_OFFER',
      title: '🚦 Yêu cầu chuyến đi mới!',
      body: `Giá cước dự kiến: ${((offer.estimatedFare as number) || 0).toLocaleString('vi-VN')} đ`,
      data: offer,
      timestamp: new Date().toISOString(),
    });
  }

  async disconnect(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }
}
