/**
 * k6 Load Test — High-Frequency Driver GPS Updates & Geo Search (Module A)
 *
 * Targets:
 *   - Local Gateway: k6 run --env BASE_URL=http://localhost:8080 load-testing/k6/driver-location.js
 *   - Live AWS ALB : k6 run --env BASE_URL=http://<ALB-DNS> load-testing/k6/driver-location.js
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const locationLatency = new Trend('driver_location_latency_ms');
const searchLatency = new Trend('driver_search_latency_ms');
const successRate = new Rate('driver_ops_success_rate');

export const options = {
  stages: [
    { duration: '20s', target: 50 },
    { duration: '1m', target: 200 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    driver_location_latency_ms: ['p(95)<50'],
    driver_search_latency_ms: ['p(95)<150'],
    driver_ops_success_rate: ['rate>0.99'],
  },
};

const BASE_URL = __ENV.BASE_URL || __ENV.DRIVER_SERVICE_URL || 'http://localhost:8080';

export default function () {
  const driverId = `load-driver-${__VU}`;
  const lat = 10.75 + Math.random() * 0.15;
  const lng = 106.65 + Math.random() * 0.18;

  const t1 = Date.now();
  const putRes = http.put(
    `${BASE_URL}/api/v1/drivers/${driverId}/location`,
    JSON.stringify({ lat, lng }),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'driver_location' } }
  );
  locationLatency.add(Date.now() - t1);

  const okPut = check(putRes, { 'location 200': (r) => r.status === 200 });
  successRate.add(okPut);

  if (__ITER % 5 === 0) {
    const t2 = Date.now();
    const searchRes = http.get(
      `${BASE_URL}/api/v1/drivers/search?lat=${lat}&lng=${lng}`,
      { tags: { name: 'driver_search' } }
    );
    searchLatency.add(Date.now() - t2);
    check(searchRes, { 'search 200': (r) => r.status === 200 });
  }

  sleep(0.2);
}
