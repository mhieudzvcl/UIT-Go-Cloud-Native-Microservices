import amqplib, { Channel, Connection } from 'amqplib';
import { v4 as uuidv4 } from 'uuid';
import { PaymentService } from '../services/payment.service';

const EXCHANGE = 'uitgo.events';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672/';

let connection: Connection | null = null;
let channel: Channel | null = null;

async function connectRabbitMQ(): Promise<Channel> {
  for (let retries = 10; retries > 0; retries--) {
    try {
      connection = await amqplib.connect(RABBITMQ_URL);
      channel = await connection.createChannel();
      await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
      console.log('[PaymentService EventBus] Connected ✓');
      return channel;
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error('[PaymentService] Failed to connect to RabbitMQ');
}

export async function setupPaymentConsumer(paymentService: PaymentService): Promise<void> {
  const ch = await connectRabbitMQ();

  // Subscribe to trip.completed — trigger payment
  await ch.assertQueue('payment-service.trip.completed', { durable: true });
  await ch.bindQueue('payment-service.trip.completed', EXCHANGE, 'trip.completed');
  ch.prefetch(1);

  await ch.consume('payment-service.trip.completed', async (msg) => {
    if (!msg) return;

    try {
      const event = JSON.parse(msg.content.toString());
      const { tripId, passengerId, driverId, finalFare } = event.payload;

      console.log(`[PaymentService] Processing payment for trip: ${tripId}`);

      const payment = await paymentService.processPayment({
        tripId,
        passengerId,
        driverId,
        amount: finalFare,
        method: 'CASH',
      });

      // Publish payment.success for NotificationService
      const successEvent = {
        id: uuidv4(),
        type: 'payment.success',
        timestamp: new Date().toISOString(),
        payload: {
          paymentId: payment.id,
          tripId,
          passengerId,
          driverId,
          amount: payment.amount,
          driverShare: payment.driverShare,
          method: payment.method,
        },
      };

      ch.publish(EXCHANGE, 'payment.success', Buffer.from(JSON.stringify(successEvent)), {
        persistent: true,
        contentType: 'application/json',
      });

      ch.ack(msg);
      console.log(`[PaymentService] Payment processed: ${payment.id}`);
    } catch (err) {
      console.error('[PaymentService] Payment processing error:', err);
      ch.nack(msg, false, false);
    }
  });

  console.log('[PaymentService] Consumer ready: trip.completed → payment.success ✓');
}

export { channel };
