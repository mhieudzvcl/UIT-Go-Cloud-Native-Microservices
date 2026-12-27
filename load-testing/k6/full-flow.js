/**
 * k6 Load Test — Full User Journey (Module A: Scalability & Performance)
 *
 * Works seamlessly against BOTH:
 *   - Local Gateway: k6 run --env BASE_URL=http://localhost:8080 load-testing/k6/full-flow.js
 *   - Live AWS ALB : k6 run --env BASE_URL=http://<ALB-DNS> load-testing/k6/full-flow.js
 */

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const registrationSuccessRate = new Rate('registration_success_rate');
const tripCreationSuccessRate = new Rate('trip_creation_success_rate');
const driverSearchDuration = new Trend('driver_search_duration_ms');
const tripCreationDuration = new Trend('trip_creation_duration_ms');
const errorCount = new Counter('error_count');

export const options = {
  stages: [
    { duration: '30s', target: 20 },  // Warm-up
    { duration: '1m', target: 80 },   // Ramp up
    { duration: '2m', target: 80 },   // Sustained load (triggers ECS Auto Scaling if needed)
    { duration: '30s', target: 150 }, // Spike test
    { duration: '30s', target: 0 },   // Ramp down
  ],
  thresholds: {
    'http_req_duration{name:trip_create}': ['p(95)<200'],
    'http_req_duration{name:driver_search}': ['p(95)<150'],
    'driver_search_duration_ms': ['p(95)<150'],
    'trip_creation_duration_ms': ['p(95)<200'],
    'http_req_failed': ['rate<0.01'],
    'registration_success_rate': ['rate>0.99'],
    'trip_creation_success_rate': ['rate>0.99'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const USER_SERVICE = __ENV.USER_SERVICE_URL || BASE_URL;
const TRIP_SERVICE = __ENV.TRIP_SERVICE_URL || BASE_URL;
const DRIVER_SERVICE = __ENV.DRIVER_SERVICE_URL || BASE_URL;

function randomEmail() {
  return `load_${Date.now()}_${__VU}_${Math.random().toString(36).slice(2, 8)}@uitgo-test.com`;
}

function randomCoord() {
  return {
    lat: 10.75 + Math.random() * 0.15,
    lng: 106.65 + Math.random() * 0.18,
  };
}

export default function () {
  const headers = { 'Content-Type': 'application/json' };
  let token = '';

  group('1. Register Passenger', () => {
    const res = http.post(
      `${USER_SERVICE}/api/v1/users`,
      JSON.stringify({
        email: randomEmail(),
        password: 'Password123!',
        fullName: `Load User ${__VU}`,
        phone: '0901234567',
      }),
      { headers, tags: { name: 'user_register' } }
    );

    const ok = check(res, {
      'register 201': (r) => r.status === 201,
      'has token': (r) => {
        try { return Boolean(JSON.parse(r.body).data?.token); } catch { return false; }
      },
    });
    registrationSuccessRate.add(ok);
    if (!ok) {
      errorCount.add(1);
      return;
    }
    token = JSON.parse(res.body).data.token;
  });

  if (!token) return;
  sleep(0.3);

  group('2. Search Nearby Drivers (Redis Geo)', () => {
    const c = randomCoord();
    const t0 = Date.now();
    const res = http.get(
      `${DRIVER_SERVICE}/api/v1/drivers/search?lat=${c.lat}&lng=${c.lng}`,
      { tags: { name: 'driver_search' } }
    );
    driverSearchDuration.add(Date.now() - t0);
    check(res, { 'search 200': (r) => r.status === 200 });
  });

  sleep(0.2);

  group('3. Estimate & Create Trip', () => {
    const pickup = randomCoord();
    const dropoff = randomCoord();
    const t0 = Date.now();
    const res = http.post(
      `${TRIP_SERVICE}/api/v1/trips`,
      JSON.stringify({
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        pickupAddress: 'UIT, Thu Duc',
        dropoffLat: dropoff.lat,
        dropoffLng: dropoff.lng,
        dropoffAddress: 'Quan 1, HCM',
      }),
      { headers: { ...headers, Authorization: `Bearer ${token}` }, tags: { name: 'trip_create' } }
    );
    tripCreationDuration.add(Date.now() - t0);

    const ok = check(res, { 'trip 201': (r) => r.status === 201 });
    tripCreationSuccessRate.add(ok);
    if (!ok) errorCount.add(1);
  });

  sleep(0.5);
}
