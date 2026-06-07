const http = require('http');
require('dotenv').config();

function api(method, path, body, token) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : '';
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(data),
    };
    if (token) headers.Authorization = 'Bearer ' + token;

    const req = http.request(
      { hostname: 'localhost', port: 3000, path, method, headers },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(raw), headers: res.headers });
          } catch (err) {
            resolve({ status: res.statusCode, data: raw, headers: res.headers });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ status: 0, data: err.message || 'CONNECTION_ERROR' }));
    if (data) req.write(data);
    req.end();
  });
}

const results = { passed: 0, failed: 0, sections: {} };

function ensureSection(name) {
  if (!results.sections[name]) results.sections[name] = { passed: 0, failed: 0, tests: [] };
  return results.sections[name];
}

function pass(section, test) {
  const bucket = ensureSection(section);
  bucket.passed += 1;
  bucket.tests.push({ ok: true, test });
  results.passed += 1;
  console.log('  OK ', test);
}

function fail(section, test, reason) {
  const bucket = ensureSection(section);
  bucket.failed += 1;
  bucket.tests.push({ ok: false, test, reason });
  results.failed += 1;
  console.log('  FAIL', test, '|', reason);
}

function check(section, test, condition, reason) {
  if (condition) pass(section, test);
  else fail(section, test, reason || 'condition failed');
}

function title(name) {
  console.log('\n' + '='.repeat(58));
  console.log(name);
  console.log('='.repeat(58));
}

async function login(email, password, role) {
  const res = await api('POST', '/api/auth/login', { email, password });
  check('auth', role + ' login', res.status === 200 && res.data.token && res.data.user?.role === role, 'status ' + res.status);
  return res.data?.token;
}

async function page(path, label) {
  const res = await api('GET', path);
  check('frontend', label + ' serves', res.status === 200, 'status ' + res.status);
}

async function run() {
  console.log('\nSHIPTRACK FINAL VERIFICATION SUITE');
  console.log('Server expected at http://localhost:3000');

  title('PHASE 1 - AUTHENTICATION');
  const adminToken = await login('admin@shiptrack.com', 'admin123', 'admin');
  const staffToken = await login('staff@shiptrack.com', 'staff123', 'staff');
  const customerToken = await login('customer@shiptrack.com', 'customer123', 'customer');
  const riderToken = await login('rider1@shiptrack.com', 'rider123', 'rider');
  let res = await api('POST', '/api/auth/login', { email: 'admin@shiptrack.com', password: 'wrongpass' });
  check('auth', 'Wrong password rejected', res.status === 401, 'status ' + res.status);
  const testEmail = 'verify_' + Date.now() + '@test.com';
  res = await api('POST', '/api/auth/register', {
    full_name: 'Verify User',
    email: testEmail,
    phone: '0300' + String(Date.now()).slice(-7),
    password: 'test123',
    confirmPassword: 'test123',
  });
  check('auth', 'Register new customer', res.status === 201 && res.data.token, 'status ' + res.status);
  res = await api('GET', '/api/auth/me', null, adminToken);
  check('auth', 'Auth me works', res.status === 200 && res.data.email, 'status ' + res.status);

  title('PHASE 2 - ROLE PERMISSIONS');
  const customerBlocked = ['/api/admin/dashboard', '/api/admin/users', '/api/reports/daily'];
  for (const path of customerBlocked) {
    res = await api('GET', path, null, customerToken);
    check('permissions', 'Customer blocked from ' + path, res.status === 403, 'status ' + res.status);
  }
  const staffBlocked = [
    ['GET', '/api/admin/dashboard'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/reports/daily'],
    ['POST', '/api/riders', { full_name: 'Bad Rider' }],
    ['PATCH', '/api/riders/1', { area_covered: 'Lahore' }],
    ['POST', '/api/warehouse', { name: 'Bad', city: 'Bad' }],
    ['POST', '/api/warehouse/rooms', { warehouse_id: 1, room_code: 'BAD', room_type: 'normal', capacity: 1 }],
  ];
  for (const [method, path, body] of staffBlocked) {
    res = await api(method, path, body || null, staffToken);
    check('permissions', 'Staff blocked from ' + method + ' ' + path, res.status === 403, 'status ' + res.status);
  }
  const staffAllowed = ['/api/parcels', '/api/trucks', '/api/warehouse/rooms', '/api/pickups', '/api/riders', '/api/warehouse/dashboard'];
  for (const path of staffAllowed) {
    res = await api('GET', path, null, staffToken);
    check('permissions', 'Staff allowed ' + path, res.status === 200, 'status ' + res.status);
  }
  res = await api('GET', '/api/admin/dashboard', null, riderToken);
  check('permissions', 'Rider blocked from admin dashboard', res.status === 403, 'status ' + res.status);

  title('PHASE 3 - TRUCKS');
  let truckId = null;
  res = await api('POST', '/api/trucks', { license_plate: 'VERIFY-' + Date.now(), driver_name: 'Verify Driver' }, adminToken);
  check('trucks', 'Admin creates truck', res.status === 201 && res.data.id, 'status ' + res.status);
  truckId = res.data?.id;
  res = await api('GET', '/api/trucks', null, staffToken);
  check('trucks', 'Staff views trucks', res.status === 200 && Array.isArray(res.data), 'status ' + res.status);
  if (truckId) {
    res = await api('PUT', '/api/trucks/' + truckId, { license_plate: 'VERIFY-UPD-' + truckId, driver_name: 'Updated Driver' }, staffToken);
    check('trucks', 'Staff edits truck', res.status === 200, 'status ' + res.status);
    res = await api('DELETE', '/api/trucks/' + truckId, null, staffToken);
    check('trucks', 'Staff cannot delete truck', res.status === 403, 'status ' + res.status);
    res = await api('DELETE', '/api/trucks/' + truckId, null, adminToken);
    check('trucks', 'Admin deletes truck', res.status === 200 || res.status === 204, 'status ' + res.status);
  }

  title('PHASE 4 - WAREHOUSE');
  res = await api('GET', '/api/warehouse', null, staffToken);
  check('warehouse', 'Staff views warehouses', res.status === 200 && Array.isArray(res.data.rooms), 'status ' + res.status);
  const roomId = res.data?.rooms?.[0]?.id;
  res = await api('GET', '/api/warehouse/rooms', null, staffToken);
  check('warehouse', 'Rooms include percentage_full', res.status === 200 && res.data[0]?.percentage_full !== undefined, 'missing percentage_full');
  if (roomId) {
    res = await api('PATCH', '/api/warehouse/rooms/' + roomId, { maintenance: true }, staffToken);
    check('warehouse', 'Staff toggles maintenance on', res.status === 200, 'status ' + res.status);
    res = await api('PATCH', '/api/warehouse/rooms/' + roomId, { maintenance: false }, staffToken);
    check('warehouse', 'Staff toggles maintenance off', res.status === 200, 'status ' + res.status);
    res = await api('DELETE', '/api/warehouse/rooms/' + roomId, null, staffToken);
    check('warehouse', 'Staff cannot delete room', res.status === 403, 'status ' + res.status);
  }

  title('PHASE 5 - PARCELS');
  const trucks = await api('GET', '/api/trucks', null, adminToken);
  const firstTruck = Array.isArray(trucks.data) ? trucks.data[0] : null;
  let trackingId = null;
  res = await api('POST', '/api/parcels', {
    senderName: 'Verify Sender',
    senderCity: 'Karachi',
    senderPhone: '03001234567',
    receiverName: 'Verify Receiver',
    receiverCity: 'Lahore',
    receiverPhone: '03009999888',
    receiverEmail: 'verify@example.com',
    receiverAddress: '123 Verify Street',
    weightKg: 3.5,
    isFragile: false,
    specialNotes: 'Final verification',
    truckId: firstTruck?.id || 1,
    roomTypeNeeded: 'normal',
  }, adminToken);
  check('parcels', 'Add parcel', res.status === 201 && res.data.trackingId, 'status ' + res.status);
  trackingId = res.data?.trackingId;
  if (trackingId) {
    res = await api('GET', '/api/parcels/' + encodeURIComponent(trackingId), null, staffToken);
    check('parcels', 'Staff reads parcel detail', res.status === 200, 'status ' + res.status);
    res = await api('PATCH', '/api/parcels/' + encodeURIComponent(trackingId) + '/status', { status: 'in_transit' }, staffToken);
    check('parcels', 'Staff updates parcel status', res.status === 200 && res.data.parcel?.status === 'in_transit', 'status ' + res.status);
    res = await api('DELETE', '/api/parcels/' + encodeURIComponent(trackingId), null, staffToken);
    check('parcels', 'Staff cannot delete parcel', res.status === 403, 'status ' + res.status);
    res = await api('DELETE', '/api/parcels/' + encodeURIComponent(trackingId), null, adminToken);
    check('parcels', 'Admin deletes parcel', res.status === 200 || res.status === 204, 'status ' + res.status);
  }

  title('PHASE 6 - PUBLIC TRACKING');
  res = await api('GET', '/api/tracking/PKT-2024-00001');
  check('tracking', 'Public parcel tracking route responds', res.status === 200 || res.status === 404, 'status ' + res.status);
  res = await api('GET', '/api/tracking/PKT-FAKE-99999');
  check('tracking', 'Invalid tracking id returns 404', res.status === 404, 'status ' + res.status);

  title('PHASE 7 - CUSTOMER DATA ISOLATION');
  res = await api('GET', '/api/customer/dashboard', null, customerToken);
  check('customer', 'Customer dashboard loads', res.status === 200 && res.data.totalMyParcels !== undefined, 'status ' + res.status);
  check('customer', 'Customer dashboard has no admin data', !('activeTrucks' in (res.data || {})) && !('allRooms' in (res.data || {})), 'admin fields leaked');
  res = await api('GET', '/api/customer/parcels', null, customerToken);
  check('customer', 'Customer own parcels load', res.status === 200, 'status ' + res.status);

  title('PHASE 8 - PARCEL AUTO-LINKING');
  const me = await api('GET', '/api/auth/me', null, customerToken);
  res = await api('POST', '/api/parcels', {
    senderName: 'Link Sender',
    senderCity: 'Karachi',
    receiverName: 'Link Receiver',
    receiverCity: 'Lahore',
    receiverPhone: me.data?.phone,
    receiverAddress: 'Link Address',
    weightKg: 1,
    truckId: firstTruck?.id || 1,
    roomTypeNeeded: 'normal',
  }, adminToken);
  check('linking', 'Parcel links by customer phone', res.status === 201 && res.data.linkedToAccount === true, 'status ' + res.status);

  title('PHASE 9 - PICKUPS AND RIDERS');
  res = await api('GET', '/api/riders/available', null, staffToken);
  check('riders', 'Staff gets available riders', res.status === 200 && Array.isArray(res.data), 'status ' + res.status);
  const availableRider = res.data?.[0];
  res = await api('POST', '/api/pickups', {
    sender_name: 'Verify Customer',
    sender_phone: '03001234567',
    pickup_address: '123 Test Street',
    pickup_city: 'Lahore',
    receiver_name: 'Verify Receiver',
    receiver_phone: '03009876543',
    receiver_city: 'Karachi',
    receiver_address: '456 Test Street',
    parcel_weight: 2.5,
    room_type_needed: 'normal',
  }, customerToken);
  check('pickups', 'Customer creates pickup', res.status === 201 && res.data.id, 'status ' + res.status);
  const pickupId = res.data?.id;
  if (pickupId && availableRider) {
    res = await api('PATCH', '/api/pickups/' + pickupId + '/assign', { rider_id: availableRider.id }, staffToken);
    check('pickups', 'Staff assigns rider', res.status === 200, 'status ' + res.status);
  }
  res = await api('GET', '/api/riders/my-assignments', null, riderToken);
  check('riders', 'Rider sees own assignments', res.status === 200 && Array.isArray(res.data), 'status ' + res.status);

  title('PHASE 10 - ADMIN FEATURES');
  res = await api('GET', '/api/admin/dashboard', null, adminToken);
  check('admin', 'Admin dashboard loads', res.status === 200 && res.data.totalParcels !== undefined, 'status ' + res.status);
  res = await api('GET', '/api/admin/users', null, adminToken);
  check('admin', 'Admin users load without password hashes', res.status === 200 && Array.isArray(res.data) && !JSON.stringify(res.data).includes('password_hash'), 'status ' + res.status);
  res = await api('GET', '/api/admin/analytics?period=7days', null, adminToken);
  check('admin', 'Admin analytics loads', res.status === 200, 'status ' + res.status);

  title('PHASE 11 - AI FEATURES');
  res = await api('POST', '/api/ai/chat', { message: 'How many parcels today?', conversationHistory: [] }, staffToken);
  check('ai', 'Staff operational AI chat', res.status === 200 && res.data.reply, 'status ' + res.status);
  res = await api('GET', '/api/ai/insights', null, staffToken);
  check('ai', 'Staff blocked from AI insights', res.status === 403, 'status ' + res.status);
  res = await api('GET', '/api/ai/insights', null, adminToken);
  check('ai', 'Admin AI insights', res.status === 200 && Array.isArray(res.data), 'status ' + res.status);

  title('PHASE 12 - REPORTS');
  res = await api('GET', '/api/reports/daily', null, adminToken);
  check('reports', 'Admin daily report route', res.status === 200 && String(res.headers['content-type'] || '').includes('pdf'), 'status ' + res.status);
  res = await api('GET', '/api/reports/daily', null, staffToken);
  check('reports', 'Staff blocked from daily report', res.status === 403, 'status ' + res.status);
  res = await api('GET', '/api/reports/parcel/PKT-2024-00001', null, staffToken);
  check('reports', 'Staff blocked from parcel report', res.status === 403, 'status ' + res.status);

  title('PHASE 13 - FRONTEND PAGES');
  const pages = [
    ['/', 'Index'],
    ['/login.html', 'Login'],
    ['/register.html', 'Register'],
    ['/tracking.html', 'Tracking'],
    ['/add-parcel.html', 'Add parcel'],
    ['/admin/dashboard.html', 'Admin dashboard'],
    ['/admin/parcels.html', 'Admin parcels'],
    ['/admin/warehouse.html', 'Admin warehouse'],
    ['/admin/trucks.html', 'Admin trucks'],
    ['/admin/users.html', 'Admin users'],
    ['/admin/ai-agent.html', 'Admin AI'],
    ['/admin/reports.html', 'Admin reports'],
    ['/admin/riders.html', 'Admin riders'],
    ['/customer/dashboard.html', 'Customer dashboard'],
    ['/customer/parcels.html', 'Customer parcels'],
    ['/customer/track.html', 'Customer track'],
    ['/customer/ai-chat.html', 'Customer AI'],
    ['/customer/profile.html', 'Customer profile'],
    ['/customer/request-pickup.html', 'Request pickup'],
    ['/customer/my-pickups.html', 'My pickups'],
    ['/staff/dashboard.html', 'Staff dashboard'],
    ['/staff/parcels.html', 'Staff parcels'],
    ['/staff/trucks.html', 'Staff trucks'],
    ['/staff/warehouse.html', 'Staff warehouse'],
    ['/staff/pickup-requests.html', 'Staff pickups'],
    ['/staff/riders.html', 'Staff riders'],
    ['/rider/dashboard.html', 'Rider dashboard'],
    ['/rider/assignments.html', 'Rider assignments'],
    ['/rider/history.html', 'Rider history'],
    ['/rider/profile.html', 'Rider profile'],
  ];
  for (const [path, label] of pages) await page(path, label);

  title('PHASE 14 - HEALTH');
  res = await api('GET', '/api/health', null, adminToken);
  check('health', 'Health endpoint works', res.status === 200 && (res.data.ok === true || res.data.postgres), 'status ' + res.status);

  console.log('\n' + '='.repeat(58));
  console.log('SHIPTRACK FINAL REPORT');
  console.log('='.repeat(58));
  for (const [name, data] of Object.entries(results.sections)) {
    const total = data.passed + data.failed;
    const pct = total ? Math.round((data.passed / total) * 100) : 0;
    console.log(`${name.padEnd(14)} ${String(pct).padStart(3)}% (${data.passed}/${total})`);
  }
  console.log('-'.repeat(58));
  const total = results.passed + results.failed;
  const overall = total ? Math.round((results.passed / total) * 100) : 0;
  console.log(`OVERALL SCORE: ${overall}% (${results.passed}/${total})`);

  if (results.failed > 0) {
    console.log('\nFAILED TESTS');
    for (const [name, data] of Object.entries(results.sections)) {
      data.tests.filter((test) => !test.ok).forEach((test) => {
        console.log(`- [${name}] ${test.test}: ${test.reason}`);
      });
    }
    process.exitCode = 1;
  } else {
    console.log('\nSHIPTRACK IS PRODUCTION READY');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
