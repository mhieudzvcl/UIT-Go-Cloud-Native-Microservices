/**
 * k6 Load Test — Full User Journey
 * 
 * Module A: Performance Testing
 * 
 * Test scenario: Simulate realistic UIT-Go traffic
 *   - Ramp up to 100 concurrent users over 2 minutes
 *   - Sustain for 5 minutes
 *   - Ramp down
 * 
 * Usage:
 *   k6 run --env BASE_URL=http://localhost:8001 load-testing/k6/full-flow.js
 * 
 * SLOs being validated (Module D):
 *   - API latency p95 < 200ms
 *   - Error rate < 1%
 *   - Trip creation success > 99%
 */

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const registrationSuccessRate = new Rate('registration_success_rate');
const loginSuccessRate = new Rate('login_success_rate');
const tripCreationSuccessRate = new Rate('trip_creation_success_rate');
const driverSearchDuration = new Trend('driver_search_duration_ms');
const tripCreationDuration = new Trend('trip_creation_duration_ms');
const errorCount = new Counter('error_count');

export const options = {
  stages: [
    { duration: '1m', target: 20 },   // Warm-up
    { duration: '3m', target: 100 },  // Ramp up to load
    { duration: '5m', target: 100 },  // Sustained load
    { duration: '2m', target: 200 },  // Spike test
    { duration: '1m', target: 0 },    // Ramp down
  ],
  thresholds: {
    // SLO: p95 latency < 200ms
    'http_req_duration{name:trip_create}': ['p(95)<200'],
    'http_req_duration{name:driver_search}': ['p(95)<200'],
    'driver_search_duration_ms': ['p(95)<150'],
    'trip_creation_duration_ms': ['p(95)<200'],

    // SLO: Error rate < 1%
    'http_req_failed': ['rate<0.01'],
    'registration_success_rate': ['rate>0.99'],
    'trip_creation_success_rate': ['rate>0.99'],

    // Response time targets
    'http_req_duration': ['p(99)<500'],
  },
};

const USER_SERVICE = __ENV.USER_SERVICE_URL || 'http://localhost:8001';
const TRIP_SERVICE = __ENV.TRIP_SERVICE_URL || 'http://localhost:8002';
const DRIVER_SERVICE = __ENV.DRIVER_SERVICE_URL || 'http://localhost:8003';

function randomEmail() {
  return `test_${Date.now()}_${Math.random().toString(36).substr(2, 9)}@uitgo-test.com`;
}

function randomCoord() {
  // HCM City bounding box
  return {
    lat: 10.7 + Math.random() * 0.3,
    lng: 106.6 + Math.random() * 0.3,
  };
}

export default function () {
  const headers = { 'Content-Type': 'application/json' };
  let token = '';

  group('1. User Registration', () => {
    const email = randomEmail();
    const payload = JSON.stringify({
      email,
      password: 'Password123!',
      fullName: `Test User ${__VU}`,
      phone: '0901234567',
    });

    const res = http.post(`${USER_SERVICE}/api/v1/users`, payload, {
      headers,
      tags: { name: 'user_register' },
    });

    const success = check(res, {
      'registration: status 201': (r) => r.status === 201,
      'registration: has token': (r) => JSON.parse(r.body).data?.token !== undefined,
    });

    registrationSuccessRate.add(success);
    if (!success) errorCount.add(1);

    if (res.status === 201) {
      token = JSON.parse(res.body).data.token;
    }
  });

  if (!token) return;

  sleep(0.5);

  group('2. Login', () => {
    const res = http.post(
      `${USER_SERVICE}/api/v1/sessions`,
      JSON.stringify({ email: 'passenger@test.com', password: 'Password123!' }),
      { headers, tags: { name: 'user_login' } }
    );

    const success = check(res, {
      'login: status 200 or 401': (r) => [200, 401].includes(r.status),
    });
    loginSuccessRate.add(res.status === 200);
  });

  sleep(0.5);

  group('3. Search Nearby Drivers', () => {
    const coord = randomCoord();
    const start = Date.now();

    const res = http.get(
      `${DRIVER_SERVICE}/api/v1/drivers/search?lat=${coord.lat}&lng=${coord.lng}`,
      { tags: { name: 'driver_search' } }
    );

    driverSearchDuration.add(Date.now() - start);

    check(res, {
      'driver search: status 200': (r) => r.status === 200,
      'driver search: returns array': (r) => Array.isArray(JSON.parse(r.body).data?.drivers),
    });
  });

  sleep(0.3);

  group('4. Create Trip', () => {
    const pickup = randomCoord();
    const dropoff = randomCoord();
    const start = Date.now();

    const payload = JSON.stringify({
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      pickupAddress: 'Trường ĐH Công nghệ Thông tin, HCM',
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng,
      dropoffAddress: 'Quận 1, HCM',
    });

    const res = http.post(`${TRIP_SERVICE}/api/v1/trips`, payload, {
      headers: { ...headers, Authorization: `Bearer ${token}` },
      tags: { name: 'trip_create' },
    });

    tripCreationDuration.add(Date.now() - start);

    const success = check(res, {
      'trip create: status 201': (r) => r.status === 201,
      'trip create: has tripId': (r) => JSON.parse(r.body).data?.id !== undefined,
      'trip create: has estimatedFare': (r) => JSON.parse(r.body).data?.estimatedFare > 0,
    });

    tripCreationSuccessRate.add(success);
    if (!success) errorCount.add(1);
  });

  sleep(1);
}

export function handleSummary(data) {
  return {
    'load-testing/results/summary.json': JSON.stringify(data, null, 2),
    'load-testing/results/summary.txt': textSummary(data, { indent: ' ', enableColors: false }),
  };
}

function textSummary(data, opts) {
  return `
UIT-Go Load Test Results:
Duration: ${data.state.testRunDurationMs / 1000}s
VUs: ${data.metrics.vus?.values?.max || 0}

SLI Results:
  Trip Creation p95: ${data.metrics['trip_creation_duration_ms']?.values?.['p(95)']?.toFixed(0) || 'N/A'}ms (SLO: <200ms)
  Driver Search p95: ${data.metrics['driver_search_duration_ms']?.values?.['p(95)']?.toFixed(0) || 'N/A'}ms (SLO: <150ms)
  Error Rate: ${(data.metrics.http_req_failed?.values?.rate * 100 || 0).toFixed(2)}% (SLO: <1%)
  
Throughput: ${data.metrics.http_reqs?.values?.rate?.toFixed(0) || 0} req/s
`;
}
