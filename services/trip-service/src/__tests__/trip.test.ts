import { haversineDistance, calculateFare, estimateDuration } from '../services/pricing.service';
import { CircuitBreaker, withRetry } from '../utils/resilience';

describe('TripService Pricing & Resilience', () => {
  test('calculates Haversine distance between UIT and District 1 accurately', () => {
    // UIT (10.8700, 106.8030) to Ben Thanh Market (10.7725, 106.6980) ~ 15.8 km
    const km = haversineDistance(10.87, 106.803, 10.7725, 106.698);
    expect(km).toBeGreaterThan(14);
    expect(km).toBeLessThan(18);
  });

  test('applies minimum fare for very short trips', () => {
    const fare = calculateFare(0.2);
    expect(fare).toBeGreaterThanOrEqual(15000);
  });

  test('estimates reasonable travel duration', () => {
    const mins = estimateDuration(10);
    expect(mins).toBeGreaterThanOrEqual(10);
  });

  test('CircuitBreaker opens after threshold failures and falls back gracefully', async () => {
    const cb = new CircuitBreaker({ name: 'test', failureThreshold: 2, resetTimeoutMs: 5000 });
    const failing = async () => { throw new Error('downstream down'); };

    const r1 = await cb.execute(failing, () => 'fallback-1');
    const r2 = await cb.execute(failing, () => 'fallback-2');
    expect(r1).toBe('fallback-1');
    expect(r2).toBe('fallback-2');
    expect(cb.getState()).toBe('OPEN');

    const r3 = await cb.execute(async () => 'live', () => 'fallback-open');
    expect(r3).toBe('fallback-open');
  });

  test('withRetry succeeds on transient failure', async () => {
    let attempts = 0;
    const result = await withRetry(async () => {
      attempts++;
      if (attempts < 2) throw new Error('transient');
      return 'ok';
    }, 3, 10);
    expect(result).toBe('ok');
    expect(attempts).toBe(2);
  });
});
