const API_BASE = window.location.origin;
const WS_PROTO = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const WS_BASE = `${WS_PROTO}//${window.location.host}/ws`;

document.getElementById('api-base-label').textContent = window.location.host;

const state = {
  passenger: { token: null, user: null, ws: null },
  driver: { token: null, user: null, ws: null, activeOffer: null, offerTimer: null, driveTimer: null },
  trip: null,
};

// ─── Leaflet Map ─────────────────────────────────────────────────────────────
const map = L.map('map').setView([10.8231, 106.75], 12);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);

const pickupMarker = L.marker([10.87, 106.803]).addTo(map).bindPopup('📍 Điểm đón (Pickup)');
const dropoffMarker = L.marker([10.7725, 106.698]).addTo(map).bindPopup('🏁 Điểm đến (Dropoff)');
const driverIcon = L.divIcon({
  html: '<div style="font-size:24px;line-height:1;">🚖</div>',
  className: '',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});
const driverMarker = L.marker([10.8665, 106.8005], { icon: driverIcon }).addTo(map).bindPopup('🚖 Tài xế UIT-Go');
let routeLine = L.polyline([[10.87, 106.803], [10.7725, 106.698]], { color: '#3b82f6', dashArray: '6 6' }).addTo(map);

function log(msg, type = 'info') {
  const box = document.getElementById('event-logs');
  const el = document.createElement('div');
  el.className = `log-entry ${type}`;
  const t = new Date().toLocaleTimeString('vi-VN');
  el.textContent = `[${t}] ${msg}`;
  box.prepend(el);
}

async function api(path, options = {}, token = null) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json;
}

// ─── Presets ─────────────────────────────────────────────────────────────────
const PRESETS = {
  'uit-benthanh': { pLat: 10.8700, pLng: 106.8030, pAddr: 'ĐH CNTT (UIT), Thủ Đức', dLat: 10.7725, dLng: 106.6980, dAddr: 'Chợ Bến Thành, Q.1', drLat: 10.8665, drLng: 106.8005 },
  'uit-landmark': { pLat: 10.8700, pLng: 106.8030, pAddr: 'ĐH CNTT (UIT), Thủ Đức', dLat: 10.7950, dLng: 106.7218, dAddr: 'Landmark 81, Bình Thạnh', drLat: 10.8680, drLng: 106.8050 },
  'q1-tanbinh':   { pLat: 10.7798, pLng: 106.6990, pAddr: 'Nhà Thờ Đức Bà, Q.1', dLat: 10.8185, dLng: 106.6588, dAddr: 'Sân bay Tân Sơn Nhất', drLat: 10.7760, drLng: 106.7010 },
};

function applyPreset() {
  const p = PRESETS[document.getElementById('route-preset').value];
  document.getElementById('pickup-lat').value = p.pLat;
  document.getElementById('pickup-lng').value = p.pLng;
  document.getElementById('dropoff-lat').value = p.dLat;
  document.getElementById('dropoff-lng').value = p.dLng;
  document.getElementById('driver-lat').value = p.drLat;
  document.getElementById('driver-lng').value = p.drLng;
  pickupMarker.setLatLng([p.pLat, p.pLng]);
  dropoffMarker.setLatLng([p.dLat, p.dLng]);
  driverMarker.setLatLng([p.drLat, p.drLng]);
  routeLine.setLatLngs([[p.pLat, p.pLng], [p.dLat, p.dLng]]);
  map.fitBounds([[p.pLat, p.pLng], [p.dLat, p.dLng]], { padding: [40, 40] });
}

// ─── WebSocket Helpers ───────────────────────────────────────────────────────
function connectWS(role, token) {
  const dot = document.getElementById(role === 'passenger' ? 'ws-p-dot' : 'ws-d-dot');
  if (state[role].ws) state[role].ws.close();

  const ws = new WebSocket(`${WS_BASE}?token=${encodeURIComponent(token)}`);
  state[role].ws = ws;

  ws.onopen = () => {
    dot.className = 'dot ok';
    log(`[WS:${role.toUpperCase()}] Connected to NotificationService`, 'ws');
  };
  ws.onclose = () => {
    dot.className = 'dot err';
    log(`[WS:${role.toUpperCase()}] Disconnected`, 'err');
  };
  ws.onmessage = (evt) => {
    const msg = JSON.parse(evt.data);
    log(`[WS:${role.toUpperCase()}] ${msg.type}: ${msg.title || ''} — ${msg.body || ''}`, 'ws');

    if (role === 'driver' && msg.type === 'TRIP_OFFER') {
      showOffer(msg.data);
    }
    if (role === 'passenger' && msg.type === 'DRIVER_LOCATION' && msg.data) {
      driverMarker.setLatLng([msg.data.lat, msg.data.lng]);
    }
    if (['TRIP_ACCEPTED', 'DRIVER_ARRIVED', 'TRIP_STARTED', 'TRIP_COMPLETED', 'TRIP_CANCELLED'].includes(msg.type)) {
      refreshTrip();
    }
    if (msg.type === 'PAYMENT_SUCCESS' && role === 'driver') {
      fetchDriverEarnings();
    }
  };
}

// ─── Passenger Actions ───────────────────────────────────────────────────────
async function registerPassenger() {
  try {
    const email = document.getElementById('p-email').value.trim();
    const password = document.getElementById('p-pass').value;
    const res = await api('/api/v1/users', {
      method: 'POST',
      body: JSON.stringify({ email, password, fullName: 'Nguyễn Văn An (Passenger)', phone: '0901234567' }),
    });
    state.passenger.token = res.data.token;
    state.passenger.user = res.data.user;
    document.getElementById('p-status').textContent = res.data.user.email;
    log(`Passenger registered: ${res.data.user.id}`);
    connectWS('passenger', res.data.token);
  } catch (e) {
    if (e.message.includes('already')) return loginPassenger();
    log(`Passenger register error: ${e.message}`, 'err');
  }
}

async function loginPassenger() {
  try {
    const email = document.getElementById('p-email').value.trim();
    const password = document.getElementById('p-pass').value;
    const res = await api('/api/v1/sessions', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    state.passenger.token = res.data.token;
    state.passenger.user = res.data.user;
    document.getElementById('p-status').textContent = res.data.user.email;
    log(`Passenger logged in: ${res.data.user.id}`);
    connectWS('passenger', res.data.token);
  } catch (e) {
    log(`Passenger login error: ${e.message}`, 'err');
  }
}

async function estimateFare() {
  try {
    const res = await api('/api/v1/trips/estimate', {
      method: 'POST',
      body: JSON.stringify({
        pickupLat: parseFloat(document.getElementById('pickup-lat').value),
        pickupLng: parseFloat(document.getElementById('pickup-lng').value),
        dropoffLat: parseFloat(document.getElementById('dropoff-lat').value),
        dropoffLng: parseFloat(document.getElementById('dropoff-lng').value),
      }),
    });
    const d = res.data;
    document.getElementById('trip-card').innerHTML =
      `<strong>Ước tính cước:</strong> ${d.estimatedFare.toLocaleString('vi-VN')} đ • Quãng đường: ${d.distanceKm} km • Thời gian: ~${d.estimatedDurationMin} phút`;
    log(`Fare estimated: ${d.estimatedFare.toLocaleString('vi-VN')} VND (${d.distanceKm} km)`);
  } catch (e) {
    log(`Estimate error: ${e.message}`, 'err');
  }
}

async function bookTrip() {
  if (!state.passenger.token) return log('Vui lòng đăng nhập hành khách trước!', 'err');
  try {
    const preset = PRESETS[document.getElementById('route-preset').value];
    const res = await api('/api/v1/trips', {
      method: 'POST',
      body: JSON.stringify({
        pickupLat: parseFloat(document.getElementById('pickup-lat').value),
        pickupLng: parseFloat(document.getElementById('pickup-lng').value),
        pickupAddress: preset.pAddr,
        dropoffLat: parseFloat(document.getElementById('dropoff-lat').value),
        dropoffLng: parseFloat(document.getElementById('dropoff-lng').value),
        dropoffAddress: preset.dAddr,
      }),
    }, state.passenger.token);
    state.trip = res.data;
    renderTrip();
    log(`Trip created: ${state.trip.id} (status=SEARCHING)`);
  } catch (e) {
    log(`Book trip error: ${e.message}`, 'err');
  }
}

async function refreshTrip() {
  if (!state.trip || !state.passenger.token) return;
  try {
    const res = await api(`/api/v1/trips/${state.trip.id}`, {}, state.passenger.token);
    state.trip = res.data;
    renderTrip();
  } catch (e) {
    log(`Refresh trip error: ${e.message}`, 'err');
  }
}

function renderTrip() {
  if (!state.trip) return;
  const t = state.trip;
  document.getElementById('trip-badge').textContent = t.status;
  document.getElementById('trip-card').innerHTML = `
    <strong>Trip ID:</strong> ${t.id.slice(0, 8)}...<br/>
    <strong>Trạng thái:</strong> <span style="color:#60a5fa;font-weight:700;">${t.status}</span><br/>
    <strong>Giá cước:</strong> ${(t.finalFare || t.estimatedFare).toLocaleString('vi-VN')} đ (${t.distanceKm || '?'} km)<br/>
    <strong>Tài xế:</strong> ${t.driverId ? t.driverId.slice(0, 8) + '...' : 'Đang tìm tài xế gần nhất...'}
  `;
}

async function cancelTrip() {
  if (!state.trip || !state.passenger.token) return;
  try {
    const res = await api(`/api/v1/trips/${state.trip.id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Hành khách hủy từ giao diện demo' }),
    }, state.passenger.token);
    state.trip = res.data;
    renderTrip();
    log(`Trip cancelled: ${state.trip.id}`);
  } catch (e) {
    log(`Cancel error: ${e.message}`, 'err');
  }
}

async function rateTrip() {
  if (!state.trip || !state.passenger.token) return;
  try {
    await api(`/api/v1/trips/${state.trip.id}/rate`, {
      method: 'POST',
      body: JSON.stringify({
        score: parseInt(document.getElementById('rate-score').value, 10),
        comment: document.getElementById('rate-comment').value,
      }),
    }, state.passenger.token);
    log(`Rated driver ${document.getElementById('rate-score').value} stars!`);
    await refreshTrip();
  } catch (e) {
    log(`Rate error: ${e.message}`, 'err');
  }
}

// ─── Driver Actions ──────────────────────────────────────────────────────────
async function registerDriver() {
  try {
    const email = document.getElementById('d-email').value.trim();
    const plate = document.getElementById('d-plate').value.trim();
    let authRes;
    try {
      authRes = await api('/api/v1/users', {
        method: 'POST',
        body: JSON.stringify({ email, password: 'Password123!', fullName: 'Trần Minh Tài (Driver)', phone: '0909888777' }),
      });
    } catch {
      authRes = await api('/api/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({ email, password: 'Password123!' }),
      });
    }
    state.driver.token = authRes.data.token;
    state.driver.user = authRes.data.user;

    try {
      const drvRes = await api('/api/v1/driver-profiles', {
        method: 'POST',
        body: JSON.stringify({
          licenseNumber: `B2-${Math.floor(100000 + Math.random() * 900000)}`,
          vehiclePlate: plate,
          vehicleType: 'CAR_4_SEAT',
          vehicleModel: 'Toyota Vios 2025',
          vehicleColor: 'Trắng',
        }),
      }, state.driver.token);
      if (drvRes.data.token) state.driver.token = drvRes.data.token;
      log(`Driver onboarded & approved: ${plate}`);
    } catch (e) {
      log(`Driver profile note: ${e.message}`);
    }

    connectWS('driver', state.driver.token);
    await setDriverStatus('ONLINE');
    await pushDriverLocation();
  } catch (e) {
    log(`Driver setup error: ${e.message}`, 'err');
  }
}

async function loginDriver() {
  try {
    const email = document.getElementById('d-email').value.trim();
    const res = await api('/api/v1/sessions', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'Password123!' }),
    });
    state.driver.token = res.data.token;
    state.driver.user = res.data.user;
    log(`Driver logged in: ${res.data.user.id}`);
    connectWS('driver', res.data.token);
  } catch (e) {
    log(`Driver login error: ${e.message}`, 'err');
  }
}

async function setDriverStatus(status) {
  if (!state.driver.user) return log('Vui lòng đăng nhập tài xế trước!', 'err');
  try {
    await api(`/api/v1/drivers/${state.driver.user.id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    }, state.driver.token);
    document.getElementById('d-status').textContent = status;
    log(`Driver ${state.driver.user.id.slice(0, 8)} is now ${status}`);
  } catch (e) {
    log(`Driver status error: ${e.message}`, 'err');
  }
}

async function pushDriverLocation(customLat, customLng) {
  if (!state.driver.user) return;
  const lat = customLat ?? parseFloat(document.getElementById('driver-lat').value);
  const lng = customLng ?? parseFloat(document.getElementById('driver-lng').value);
  document.getElementById('driver-lat').value = lat.toFixed(5);
  document.getElementById('driver-lng').value = lng.toFixed(5);
  driverMarker.setLatLng([lat, lng]);
  try {
    await api(`/api/v1/drivers/${state.driver.user.id}/location`, {
      method: 'PUT',
      body: JSON.stringify({ lat, lng }),
    }, state.driver.token);
  } catch (e) {
    log(`GPS update error: ${e.message}`, 'err');
  }
}

function showOffer(offer) {
  state.driver.activeOffer = offer;
  const box = document.getElementById('offer-box');
  box.classList.add('active');
  document.getElementById('offer-details').innerHTML =
    `Trip: ${offer.tripId.slice(0, 8)}... | Cước: ${(offer.estimatedFare || 0).toLocaleString('vi-VN')} đ<br/>` +
    `Đón: ${offer.pickupAddress || `${offer.pickupLat}, ${offer.pickupLng}`}`;

  let secs = offer.ttlSeconds || 15;
  document.getElementById('offer-countdown').textContent = `${secs}s`;
  clearInterval(state.driver.offerTimer);
  state.driver.offerTimer = setInterval(() => {
    secs--;
    document.getElementById('offer-countdown').textContent = `${secs}s`;
    if (secs <= 0) {
      clearInterval(state.driver.offerTimer);
      box.classList.remove('active');
      state.driver.activeOffer = null;
    }
  }, 1000);
}

async function acceptOffer() {
  const offer = state.driver.activeOffer;
  if (!offer || !state.driver.user) return;
  try {
    await api(`/api/v1/drivers/${state.driver.user.id}/trips/${offer.tripId}/accept`, { method: 'POST' }, state.driver.token);
    clearInterval(state.driver.offerTimer);
    document.getElementById('offer-box').classList.remove('active');
    document.getElementById('d-status').textContent = 'BUSY';
    log(`Driver accepted trip ${offer.tripId}!`);
    setTimeout(refreshTrip, 500);
  } catch (e) {
    log(`Accept offer error: ${e.message}`, 'err');
  }
}

async function rejectOffer() {
  const offer = state.driver.activeOffer;
  if (!offer || !state.driver.user) return;
  try {
    await api(`/api/v1/drivers/${state.driver.user.id}/trips/${offer.tripId}/reject`, { method: 'POST' }, state.driver.token);
    clearInterval(state.driver.offerTimer);
    document.getElementById('offer-box').classList.remove('active');
    log(`Driver rejected trip ${offer.tripId}; cascading to next driver.`);
  } catch (e) {
    log(`Reject offer error: ${e.message}`, 'err');
  }
}

async function driverArrive() {
  if (!state.trip || !state.driver.token) return;
  try {
    await api(`/api/v1/trips/${state.trip.id}/arrive`, { method: 'POST' }, state.driver.token);
    log('Driver marked ARRIVED at pickup');
    await refreshTrip();
  } catch (e) {
    log(`Arrive error: ${e.message}`, 'err');
  }
}

async function startTrip() {
  if (!state.trip || !state.driver.token) return;
  try {
    await api(`/api/v1/trips/${state.trip.id}/start`, { method: 'POST' }, state.driver.token);
    log('Trip IN_PROGRESS');
    await refreshTrip();
  } catch (e) {
    log(`Start error: ${e.message}`, 'err');
  }
}

async function completeTrip() {
  if (!state.trip || !state.driver.token) return;
  try {
    clearInterval(state.driver.driveTimer);
    await api(`/api/v1/trips/${state.trip.id}/complete`, { method: 'POST' }, state.driver.token);
    document.getElementById('d-status').textContent = 'ONLINE';
    log('Trip COMPLETED! PaymentService triggered asynchronously via RabbitMQ.');
    await refreshTrip();
    setTimeout(fetchDriverEarnings, 1200);
  } catch (e) {
    log(`Complete error: ${e.message}`, 'err');
  }
}

function simulateDrive() {
  if (!state.driver.user) return log('Đăng nhập tài xế trước!', 'err');
  clearInterval(state.driver.driveTimer);
  const startLat = parseFloat(document.getElementById('driver-lat').value);
  const startLng = parseFloat(document.getElementById('driver-lng').value);
  const targetLat = state.trip?.status === 'IN_PROGRESS'
    ? parseFloat(document.getElementById('dropoff-lat').value)
    : parseFloat(document.getElementById('pickup-lat').value);
  const targetLng = state.trip?.status === 'IN_PROGRESS'
    ? parseFloat(document.getElementById('dropoff-lng').value)
    : parseFloat(document.getElementById('pickup-lng').value);

  let step = 0;
  const totalSteps = 10;
  log('Bắt đầu mô phỏng di chuyển GPS thời gian thực (10 bước)...');
  state.driver.driveTimer = setInterval(() => {
    step++;
    const ratio = step / totalSteps;
    const lat = startLat + (targetLat - startLat) * ratio;
    const lng = startLng + (targetLng - startLng) * ratio;
    pushDriverLocation(lat, lng);
    if (step >= totalSteps) {
      clearInterval(state.driver.driveTimer);
      log('Xe đã tới điểm đích mô phỏng!');
    }
  }, 1200);
}

async function fetchDriverEarnings() {
  if (!state.driver.user || !state.driver.token) return;
  try {
    const res = await api(`/api/v1/payments/driver/${state.driver.user.id}/earnings`, {}, state.driver.token);
    document.getElementById('d-trips-count').textContent = res.data.completedTrips;
    document.getElementById('d-earnings').textContent = `${res.data.totalDriverEarnings.toLocaleString('vi-VN')} đ`;
  } catch (e) {
    log(`Earnings error: ${e.message}`, 'err');
  }
}

async function runQuickDemoSetup() {
  log('⚡ Khởi tạo nhanh cả Passenger & Driver cho phiên Demo...');
  applyPreset();
  await registerPassenger();
  await registerDriver();
  log('✅ Sẵn sàng! Hãy bấm "Đặt xe ngay" ở bên trái để xem tài xế nhận thông báo 15s theo thời gian thực.');
}

applyPreset();
