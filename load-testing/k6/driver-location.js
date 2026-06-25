/**
 * k6 Spike Test — Driver Location Updates
 * 
 * Simulates 1000 drivers updating their GPS every 3 seconds
 * This is the most write-intensive workload in UIT-Go
 * 
 * Target: DriverService Go + Redis should handle 333+ req/s sustained
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const locationUpdateSuccess = new Rate('location_update_success');
const locationUpdateLatency = new Trend('location_update_latency_ms');

export const options = {
  scenarios: {
    driver_location_updates: {
      executor: 'constant-vus',
      vus: 1000,       // Simulate 1000 concurrent drivers
      duration: '3m',
    },
  },
  thresholds: {
    'location_update_latency_ms': ['p(95)<50'],  // Go should be very fast
    'location_update_success': ['rate>0.999'],
    'http_req_failed': ['rate<0.001'],
  },
};

const DRIVER_SERVICE = __ENV.DRIVER_SERVICE_URL || 'http://localhost:8003';

export default function () {
  const driverID = `driver-${__VU}`; // Each VU is one driver

  // HCM City coordinates with slight drift to simulate movement
  const lat = 10.7756 + (Math.random() - 0.5) * 0.01;
  const lng = 106.7019 + (Math.random() - 0.5) * 0.01;

  const start = Date.now();
  const res = http.put(
    `${DRIVER_SERVICE}/api/v1/drivers/${driverID}/location`,
    JSON.stringify({ lat, lng }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { name: 'driver_location_update' },
    }
  );
  locationUpdateLatency.add(Date.now() - start);

  const success = check(res, {
    'location update: status 200': (r) => r.status === 200,
  });
  locationUpdateSuccess.add(success);

  sleep(3); // Drivers update every 3 seconds
}
