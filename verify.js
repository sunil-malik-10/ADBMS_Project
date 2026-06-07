const http = require('http');
const { spawn, execSync } = require('child_process');

let PORT = Number(process.env.PORT || 3000);
const HOST = process.env.VERIFY_HOST || '127.0.0.1';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function requestJson(method, path, body) {
  const authToken = requestJson.authToken;
  const payload = body ? Buffer.from(JSON.stringify(body)) : null;

  const options = {
    host: HOST,
    port: PORT,
    path,
    method,
    headers: {
      Accept: 'application/json',
    },
  };

  if (authToken) {
    options.headers.Authorization = `Bearer ${authToken}`;
  }

  if (payload) {
    options.headers['Content-Type'] = 'application/json';
    options.headers['Content-Length'] = payload.length;
  }

  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let json = null;
        try {
          json = data ? JSON.parse(data) : null;
        } catch (e) {
          // ignore parse errors
        }
        resolve({ status: res.statusCode || 0, json, raw: data });
      });
    });

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForServer(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      // Auth endpoints are public; any HTTP response means server is up.
      const res = await requestJson('POST', '/api/auth/login', { email: 'x@y.com', password: 'nope' });
      // A 404 indicates an older server build without auth routes.
      if (res.status && res.status < 500 && res.status !== 404) return res;
    } catch (e) {
      // ignore
    }
    await sleep(500);
  }
  throw new Error('Timed out waiting for server');
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  console.log('\n=== VERIFY: DB connectivity ===');
  execSync('node check-db.js', { stdio: 'inherit' });

  console.log('\n=== VERIFY: Seeding databases ===');
  execSync('node seed.js', { stdio: 'inherit' });

  let serverProc = null;
  let usingExistingServer = false;

  console.log('\n=== VERIFY: Server startup + auth ===');
  try {
    // If server is already running, /api/auth/login should respond (even 400/401)
    const existing = await requestJson('POST', '/api/auth/login', { email: 'x@y.com', password: 'nope' });
    // If we get 404, it's likely an older server build without auth routes.
    if (existing.status && existing.status < 500 && existing.status !== 404) {
      usingExistingServer = true;
      console.log('Server already running; reusing it.');
    }
  } catch (e) {
    // server not running
  }

  if (!usingExistingServer) {
    // If something else is already bound to PORT (often an older server), try the next port.
    if (!serverProc) {
      console.log(`Starting verify server on port ${PORT}...`);
    }
    serverProc = spawn('node', ['backend/server.js'], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: 'inherit',
    });

    try {
      await waitForServer();
      console.log('Server is up.');
    } catch (e) {
      // If we fail to start (e.g. EADDRINUSE), retry on PORT+1 once.
      try {
        serverProc.kill();
      } catch (err) {
        // ignore
      }
      PORT = PORT + 1;
      console.log(`Retrying verify server on port ${PORT}...`);
      serverProc = spawn('node', ['backend/server.js'], {
        env: { ...process.env, PORT: String(PORT) },
        stdio: 'inherit',
      });

      try {
        await waitForServer();
        console.log('Server is up.');
      } catch (e2) {
        if (serverProc) serverProc.kill();
        throw e2;
      }
    }
  }

  // Login to get token for protected endpoints
  const loginRes = await requestJson('POST', '/api/auth/login', {
    email: 'admin@shiptrack.com',
    password: 'admin123',
  });
  assert(loginRes.status === 200, `POST /api/auth/login expected 200 got ${loginRes.status}`);
  assert(loginRes.json?.token, 'Login missing token');
  requestJson.authToken = loginRes.json.token;

  console.log('\n=== VERIFY: Server health (protected) ===');
  const health = await requestJson('GET', '/api/health');
  assert(health.status === 200, `Expected health 200, got ${health.status}`);
  assert(health.json?.ok === true, 'Health reported not ok');
  console.log('Health OK.');

  try {
    // Trucks CRUD
    console.log('\n=== VERIFY: Trucks CRUD ===');

    const list1 = await requestJson('GET', '/api/trucks');
    assert(list1.status === 200, `GET /api/trucks expected 200 got ${list1.status}`);
    assert(Array.isArray(list1.json), 'GET /api/trucks expected array');

    const created = await requestJson('POST', '/api/trucks', {
      license_plate: `VER-${Date.now()}`,
      driver_name: 'Verify Driver',
    });
    assert(created.status === 201, `POST /api/trucks expected 201 got ${created.status}`);
    assert(created.json?.id, 'Created truck missing id');

    const truckId = created.json.id;

    const updated = await requestJson('PUT', `/api/trucks/${encodeURIComponent(truckId)}`, {
      license_plate: created.json.license_plate + '-U',
      driver_name: 'Verify Driver Updated',
    });
    assert(updated.status === 200, `PUT /api/trucks/:id expected 200 got ${updated.status}`);

    const deleted = await requestJson('DELETE', `/api/trucks/${encodeURIComponent(truckId)}`);
    assert(deleted.status === 200, `DELETE /api/trucks/:id expected 200 got ${deleted.status}`);
    assert(deleted.json?.success === true, 'Delete truck expected success true');

    console.log('Trucks CRUD OK.');

    // Parcels CRUD across DBs
    console.log('\n=== VERIFY: Parcels CRUD (Postgres+Mongo+Neo4j) ===');

    const trucks = await requestJson('GET', '/api/trucks');
    const firstTruck = Array.isArray(trucks.json) ? trucks.json[0] : null;
    assert(firstTruck?.id, 'Need at least one truck (seed should create trucks)');

    const parcelCreate = await requestJson('POST', '/api/parcels', {
      sender_name: 'Verify Sender',
      sender_city: 'Lahore',
      receiver_name: 'Verify Receiver',
      receiver_city: 'Karachi',
      phone: '0300-0000000',
      address: 'Verify Address',
      weight_kg: 1.25,
      is_fragile: false,
      special_notes: 'verify flow',
      truck_id: firstTruck.id,
      room_type: 'normal',
    });

    assert(parcelCreate.status === 201, `POST /api/parcels expected 201 got ${parcelCreate.status}`);
    const trackingId = parcelCreate.json?.trackingId || parcelCreate.json?.tracking_id;
    assert(trackingId, 'Parcel create missing trackingId');

    const parcelRead = await requestJson('GET', `/api/parcels/${encodeURIComponent(trackingId)}`);
    assert(parcelRead.status === 200, `GET /api/parcels/:tracking_id expected 200 got ${parcelRead.status}`);
    assert(parcelRead.json?.success === true, 'Parcel read expected success true');

    const parcelUpdate = await requestJson('PATCH', `/api/parcels/${encodeURIComponent(trackingId)}/status`, {
      status: 'in_transit',
      location: 'Lahore',
    });
    assert(parcelUpdate.status === 200, `PATCH /api/parcels/:tracking_id/status expected 200 got ${parcelUpdate.status}`);
    // New API returns { parcel: {...} }
    assert(parcelUpdate.json?.parcel?.tracking_id === trackingId, 'Parcel update expected returned parcel');

    const parcelDelete = await requestJson('DELETE', `/api/parcels/${encodeURIComponent(trackingId)}`);
    assert(parcelDelete.status === 200, `DELETE /api/parcels/:tracking_id expected 200 got ${parcelDelete.status}`);
    assert(parcelDelete.json?.success === true, 'Parcel delete expected success true');

    console.log('Parcels CRUD OK.');

    console.log('\n✅ VERIFY PASSED');
  } finally {
    if (serverProc) {
      serverProc.kill();
    }
  }
}

main().catch((err) => {
  console.error('\n❌ VERIFY FAILED');
  console.error(err?.message || err);
  process.exit(1);
});
