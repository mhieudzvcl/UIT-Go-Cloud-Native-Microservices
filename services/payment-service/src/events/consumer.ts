import amqplib from 'amqplib';
import { v4 as uuidv4 } from 'uuid';
import { PaymentService } from '../services/payment.service';

const EXCHANGE = 'uitgo.events';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672/';

type AmqpConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

let connection: AmqpConnection | null = null;
let channel: AmqpChannel | null = null;

async function connectRabbitMQ(): Promise<AmqpChannel> {
  for (let retries = 15; retries > 0; retries--) {
    try {
      connection = await amqplib.connect(RABBITMQ_URL);
      channel = await connection.createChannel();
      await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
      connection.on('error', (err) => console.error('[PaymentService EventBus] error:', err.message));
      console.log('[PaymentService EventBus] Connected ✓');
      return channel;
    } catch (err) {
      console.warn(`[PaymentService EventBus] Retry (${retries} left): ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error('[PaymentService] Failed to connect to RabbitMQ');
}

export async function setupPaymentConsumer(paymentService: PaymentService): Promise<void> {
  const ch = await connectRabbitMQ();

  await ch.assertQueue('payment-service.trip.completed', { durable: true });
  await ch.bindQueue('payment-service.trip.completed', EXCHANGE, 'trip.completed');
  ch.prefetch(5);

  await ch.consume('payment-service.trip.completed', async (msg) => {
    if (!msg) return;

    try {
      const event = JSON.parse(msg.content.toString());
      const { tripId, passengerId, driverId, finalFare } = event.payload;

      console.log(`[PaymentService] Processing payment for trip: ${tripId}`);

      const payment = await paymentService.processPayment({
        tripId,
        passengerId,
        driverId: driverId || 'unknown',
        amount: Number(finalFare || 0),
        method: 'CASH',
      });

      const successEvent = {
        id: uuidv4(),
        type: 'payment.success',
        timestamp: new Date().toISOString(),
        payload: {
          paymentId: payment.id,
          tripId,
          passengerId,
          driverId: payment.driverId,
          amount: payment.amount,
          driverShare: payment.driverShare,
          platformFee: payment.platformFee,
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

  console.log('[PaymentService] Consumer ready: trip.completed -> payment.success ✓');
}

export async function closePaymentConsumer(): Promise<void> {
  await channel?.close().catch(() => {});
  await connection?.close().catch(() => {});
}
