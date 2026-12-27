import { PaymentService } from '../services/payment.service';

describe('PaymentService Fare Calculation', () => {
  const svc = new PaymentService();

  test('computes fare breakdown with 80/20 split', async () => {
    const result = await svc.calculateFare(10);
    // base 10000 + 10 * 5000 = 60000
    expect(result.total).toBe(60000);
    expect(result.breakdown.driverShare).toBe(48000);
    expect(result.breakdown.platformFee).toBe(12000);
  });

  test('enforces minimum fare for short distance', async () => {
    const result = await svc.calculateFare(0.5);
    expect(result.total).toBe(15000);
  });
});
