import amqplib from 'amqplib';
import { v4 as uuidv4 } from 'uuid';
import { WebSocketServer, Notification } from '../websocket/ws.server';
import { logger } from '../config/logger';

const EXCHANGE_NAME = 'uitgo.events';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672/';

type AmqpConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

interface Event {
  id: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

/**
 * Event Subscriber for NotificationService
 *
 * Bridges all asynchronous domain events to real-time WebSocket clients:
 *   - driver.offer.sent       -> Driver (15s countdown offer)
 *   - trip.accepted           -> Passenger (driver details + ETA)
 *   - driver.arrived          -> Passenger (driver at pickup)
 *   - trip.started            -> Passenger (trip underway)
 *   - trip.completed          -> Passenger & Driver (fare + earnings)
 *   - trip.cancelled          -> Passenger & Driver
 *   - trip.no_drivers_found   -> Passenger
 *   - payment.success         -> Passenger & Driver (receipt)
 *   - driver.location.updated -> Passenger (live GPS map tracking!)
 */
export class EventSubscriber {
  private connection: AmqpConnection | null = null;
  private channel: AmqpChannel | null = null;
  private wsServer: WebSocketServer;

  constructor(wsServer: WebSocketServer) {
    this.wsServer = wsServer;
  }

  async connect(): Promise<void> {
    let retries = 15;
    while (retries > 0) {
      try {
        this.connection = await amqplib.connect(RABBITMQ_URL);
        this.channel = await this.connection.createChannel();
        await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
        await this.setupSubscriptions();
        this.connection.on('error', (err) => logger.error('[EventSubscriber] AMQP error:', err.message));
        logger.info('[EventSubscriber] Connected to RabbitMQ ✓');
        return;
      } catch (err) {
        retries--;
        logger.warn(`[EventSubscriber] Connect retry (${retries} left): ${(err as Error).message}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    throw new Error('[EventSubscriber] Failed to connect to RabbitMQ');
  }

  private async setupSubscriptions(): Promise<void> {
    if (!this.channel) return;

    const subscriptions: Array<{ queue: string; key: string; handler: (event: Event) => void }> = [
      { queue: 'notification-service.driver.offer', key: 'driver.offer.sent', handler: this.handleDriverOffer.bind(this) },
      { queue: 'notification-service.trip.accepted', key: 'trip.accepted', handler: this.handleTripAccepted.bind(this) },
      { queue: 'notification-service.driver.arrived', key: 'driver.arrived', handler: this.handleDriverArrived.bind(this) },
      { queue: 'notification-service.trip.started', key: 'trip.started', handler: this.handleTripStarted.bind(this) },
      { queue: 'notification-service.trip.completed', key: 'trip.completed', handler: this.handleTripCompleted.bind(this) },
      { queue: 'notification-service.trip.cancelled', key: 'trip.cancelled', handler: this.handleTripCancelled.bind(this) },
      { queue: 'notification-service.trip.no_drivers', key: 'trip.no_drivers_found', handler: this.handleNoDrivers.bind(this) },
      { queue: 'notification-service.payment.success', key: 'payment.success', handler: this.handlePaymentSuccess.bind(this) },
      { queue: 'notification-service.driver.location', key: 'driver.location.updated', handler: this.handleDriverLocation.bind(this) },
    ];

    for (const sub of subscriptions) {
      await this.channel.assertQueue(sub.queue, { durable: true });
      await this.channel.bindQueue(sub.queue, EXCHANGE_NAME, sub.key);
      await this.channel.consume(sub.queue, (msg) => {
        if (!msg || !this.channel) return;
        try {
          const event: Event = JSON.parse(msg.content.toString());
          sub.handler(event);
          this.channel.ack(msg);
        } catch (err) {
          logger.error(`[EventSubscriber] Error handling ${sub.key}:`, err);
          this.channel.nack(msg, false, false);
        }
      });
      logger.info(`[EventSubscriber] Subscribed: ${sub.key}`);
    }
  }

  private handleDriverOffer(event: Event): void {
    const { driverId, offer, ttlSeconds } = event.payload as {
      driverId: string;
      offer: Record<string, unknown>;
      ttlSeconds?: number;
    };
    if (!driverId) return;

    this.wsServer.sendToUser(driverId, {
      id: uuidv4(),
      type: 'TRIP_OFFER',
      title: 'Yêu cầu chuyến đi mới!',
      body: `Cước dự kiến: ${((offer?.estimatedFare as number) || 0).toLocaleString('vi-VN')} đ (${ttlSeconds || 15}s để xác nhận)`,
      data: { ...offer, ttlSeconds: ttlSeconds || 15 },
      timestamp: new Date().toISOString(),
    });
  }

  private handleTripAccepted(event: Event): void {
    const { tripId, passengerId, driverId, driverName, vehiclePlate, vehicleModel, estimatedArrivalMinutes } =
      event.payload;
    if (!passengerId) return;

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'TRIP_ACCEPTED',
      title: 'Tài xế đang đến!',
      body: `${driverName || 'Tài xế UIT-Go'} (${vehiclePlate || '59A-UITGO'}) sẽ đến trong ~${estimatedArrivalMinutes || 4} phút`,
      data: { tripId, driverId, driverName, vehiclePlate, vehicleModel, estimatedArrivalMinutes },
      timestamp: new Date().toISOString(),
    });
  }

  private handleDriverArrived(event: Event): void {
    const { tripId, passengerId, driverId } = event.payload;
    if (!passengerId) return;

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'DRIVER_ARRIVED',
      title: 'Tài xế đã đến điểm đón!',
      body: 'Vui lòng ra điểm đón để bắt đầu chuyến đi.',
      data: { tripId, driverId },
      timestamp: new Date().toISOString(),
    });
  }

  private handleTripStarted(event: Event): void {
    const { tripId, passengerId, driverId } = event.payload;
    if (!passengerId) return;

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'TRIP_STARTED',
      title: 'Chuyến đi đã bắt đầu',
      body: 'Chúc bạn một chuyến đi an toàn cùng UIT-Go!',
      data: { tripId, driverId },
      timestamp: new Date().toISOString(),
    });
  }

  private handleTripCompleted(event: Event): void {
    const { tripId, passengerId, driverId, finalFare } = event.payload;
    const fare = Number(finalFare || 0);

    if (passengerId) {
      this.wsServer.sendToUser(passengerId as string, {
        id: uuidv4(),
        type: 'TRIP_COMPLETED',
        title: 'Chuyến đi hoàn thành!',
        body: `Tổng cước: ${fare.toLocaleString('vi-VN')} đ. Hãy đánh giá tài xế của bạn!`,
        data: { tripId, finalFare: fare },
        timestamp: new Date().toISOString(),
      });
    }

    if (driverId) {
      this.wsServer.sendToUser(driverId as string, {
        id: uuidv4(),
        type: 'TRIP_COMPLETED',
        title: 'Hoàn thành chuyến đi!',
        body: `Thu nhập: ${Math.round(fare * 0.8).toLocaleString('vi-VN')} đ (80% cước)`,
        data: { tripId, finalFare: fare, driverShare: Math.round(fare * 0.8) },
        timestamp: new Date().toISOString(),
      });
    }
  }

  private handleTripCancelled(event: Event): void {
    const { tripId, passengerId, driverId, reason } = event.payload;
    const notification: Notification = {
      id: uuidv4(),
      type: 'TRIP_CANCELLED',
      title: 'Chuyến đi đã bị hủy',
      body: (reason as string) || 'Chuyến đi đã bị hủy.',
      data: { tripId, reason },
      timestamp: new Date().toISOString(),
    };

    if (passengerId) this.wsServer.sendToUser(passengerId as string, notification);
    if (driverId) this.wsServer.sendToUser(driverId as string, notification);
  }

  private handleNoDrivers(event: Event): void {
    const { tripId, passengerId } = event.payload;
    if (!passengerId) return;

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'NO_DRIVERS_FOUND',
      title: 'Chưa tìm thấy tài xế',
      body: 'Hiện không có tài xế trống quanh khu vực của bạn. Vui lòng thử lại.',
      data: { tripId },
      timestamp: new Date().toISOString(),
    });
  }

  private handlePaymentSuccess(event: Event): void {
    const { passengerId, driverId, amount, driverShare, paymentId, tripId } = event.payload;
    const amt = Number(amount || 0);

    if (passengerId) {
      this.wsServer.sendToUser(passengerId as string, {
        id: uuidv4(),
        type: 'PAYMENT_SUCCESS',
        title: 'Thanh toán thành công!',
        body: `Biên lai thanh toán: ${amt.toLocaleString('vi-VN')} đ`,
        data: { paymentId, tripId, amount: amt },
        timestamp: new Date().toISOString(),
      });
    }

    if (driverId) {
      this.wsServer.sendToUser(driverId as string, {
        id: uuidv4(),
        type: 'PAYMENT_SUCCESS',
        title: 'Đã ghi nhận doanh thu!',
        body: `+${Number(driverShare || amt * 0.8).toLocaleString('vi-VN')} đ vào ví tài xế`,
        data: { paymentId, tripId, amount: amt, driverShare },
        timestamp: new Date().toISOString(),
      });
    }
  }

  private handleDriverLocation(event: Event): void {
    const { driverId, tripId, passengerId, lat, lng, timestamp } = event.payload;
    if (!passengerId) {
      return; // Driver is idle/online without an active trip
    }

    this.wsServer.sendToUser(passengerId as string, {
      id: uuidv4(),
      type: 'DRIVER_LOCATION',
      title: 'Cập nhật vị trí tài xế',
      body: `Vị trí hiện tại: (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)})`,
      data: { driverId, tripId, lat, lng, timestamp },
      timestamp: new Date().toISOString(),
    });
  }

  async disconnect(): Promise<void> {
    await this.channel?.close().catch(() => {});
    await this.connection?.close().catch(() => {});
  }
}
