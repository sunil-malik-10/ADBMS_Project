require('dotenv').config();
const pool = require('../config/postgres');

const toInt = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const ollamaHost = () => process.env.OLLAMA_HOST || 'http://localhost:11434';
const ollamaModel = () => process.env.OLLAMA_MODEL || 'qwen2.5:0.5b';

async function checkOllamaRunning() {
  try {
    const response = await fetch(
      process.env.OLLAMA_HOST + '/api/tags'
    );
    if (response.ok) {
      const data = await response.json();
      const models = data.models || [];
      const hasModel = models.some(m =>
        m.name.includes('qwen2.5')
      );
      console.log('✅ Ollama running');
      console.log(hasModel ?
        '✅ qwen2.5:0.5b found' :
        '⚠️ qwen2.5:0.5b not found in models'
      );
      return true;
    }
  } catch(e) {
    console.log('⚠️ Ollama not running:', e.message);
    return false;
  }
  return false;
}
checkOllamaRunning();

async function callOllama(prompt, systemPrompt) {
  try {
    const response = await fetch(
      ollamaHost() + '/api/generate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: ollamaModel(),
          prompt: prompt,
          system: systemPrompt,
          stream: false,
          options: {
            temperature: 0.7,
            num_predict: 500
          }
        })
      }
    );
    if (!response.ok) {
      throw new Error('Ollama HTTP ' + response.status);
    }
    const data = await response.json();
    return data.response ||
      'No response from AI model.';
  } catch (error) {
    console.error('Ollama error:', error.message);
    return null;
  }
}

async function callOllamaChat(messages, systemPrompt) {
  try {
    const response = await fetch(
      ollamaHost() + '/api/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: ollamaModel(),
          messages: [
            { role: 'system', content: systemPrompt },
            ...messages
          ],
          system: systemPrompt,
          stream: false,
          options: {
            temperature: 0.7,
            num_predict: 500
          }
        })
      }
    );
    if (!response.ok) {
      throw new Error('Ollama HTTP ' + response.status);
    }
    const data = await response.json();
    return data.message?.content ||
      data.response ||
      'No response from AI model.';
  } catch (error) {
    console.error('Ollama chat error:', error.message);
    return null;
  }
}

function parseJsonArray(text) {
  if (!text || typeof text !== 'string') return null;
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start === -1 || end === -1 || end <= start) return null;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      return Array.isArray(parsed) ? parsed : null;
    } catch (inner) {
      return null;
    }
  }
}

function parseJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (inner) {
      return null;
    }
  }
}

async function fetchWarehouseContext() {
  const [
    roomsRes,
    todayParcelsRes,
    totalParcelsRes,
    statusBreakdownRes,
    activeTrucksRes,
    ridersRes,
    pendingPickupsRes,
  ] = await Promise.all([
    pool.query(
      `SELECT
         r.id,
         r.room_code,
         r.room_type,
         r.capacity,
         r.current_count,
         COALESCE(r.maintenance, FALSE) AS maintenance,
         w.name AS warehouse_name,
         w.city AS warehouse_city,
         CASE
           WHEN r.capacity > 0 THEN ROUND((r.current_count::numeric / r.capacity::numeric) * 100, 2)
           ELSE 0
         END AS occupancy_pct
       FROM rooms r
       JOIN warehouses w ON w.id = r.warehouse_id
       ORDER BY w.name, r.room_code`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count
       FROM parcels
       WHERE created_at::date = CURRENT_DATE`
    ),
    pool.query('SELECT COUNT(*)::int AS count FROM parcels'),
    pool.query(
      `SELECT status, COUNT(*)::int AS count
       FROM parcels
       GROUP BY status
       ORDER BY status`
    ),
    pool.query(
      `SELECT id, license_plate, driver_name, arrival_time
       FROM trucks
       WHERE arrival_time::date = CURRENT_DATE
       ORDER BY arrival_time DESC`
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE current_status = 'available')::int AS available,
         COUNT(*) FILTER (WHERE current_status = 'on_pickup')::int AS on_pickup,
         COUNT(*) FILTER (WHERE current_status = 'off_duty')::int AS off_duty,
         COUNT(*)::int AS total
       FROM riders`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count
       FROM pickup_requests
       WHERE status = 'pending'`
    ),
  ]);

  const rooms = roomsRes.rows.map((room) => ({
    id: room.id,
    room_code: room.room_code,
    room_type: room.room_type,
    capacity: toInt(room.capacity),
    current_count: toInt(room.current_count),
    occupancy_pct: Number(room.occupancy_pct || 0),
    maintenance: Boolean(room.maintenance),
    warehouse_name: room.warehouse_name,
    warehouse_city: room.warehouse_city,
  }));

  const roomsOver80 = rooms.filter((room) => !room.maintenance && room.occupancy_pct > 80);
  const availableRooms = rooms.filter((room) => !room.maintenance && room.current_count < room.capacity).length;
  const statusBreakdown = {};
  statusBreakdownRes.rows.forEach((row) => {
    statusBreakdown[row.status] = row.count;
  });

  return {
    generatedAt: new Date().toISOString(),
    totalRooms: rooms.length,
    availableRooms,
    rooms,
    roomsOver80,
    todayParcels: todayParcelsRes.rows[0]?.count || 0,
    totalParcels: totalParcelsRes.rows[0]?.count || 0,
    parcelStatusBreakdown: statusBreakdown,
    activeTrucksToday: activeTrucksRes.rows,
    riders: ridersRes.rows[0] || { available: 0, on_pickup: 0, off_duty: 0, total: 0 },
    pendingPickups: pendingPickupsRes.rows[0]?.count || 0,
  };
}

async function fetchCustomerContext(userId) {
  const [
    userRes,
    parcelsRes,
    pickupRequestsRes,
    statusUpdatesRes,
    countsRes,
  ] = await Promise.all([
    pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]),
    pool.query(
      `SELECT tracking_id, status, created_at, updated_at
       FROM parcels
       WHERE customer_id = $1
       ORDER BY COALESCE(updated_at, created_at) DESC
       LIMIT 10`,
      [userId]
    ),
    pool.query(
      `SELECT pickup_tracking_id, status, pickup_city, receiver_city, requested_at, assigned_at,
              picked_up_at, arrived_warehouse_at
       FROM pickup_requests
       WHERE customer_id = $1
       ORDER BY requested_at DESC
       LIMIT 10`,
      [userId]
    ),
    pool.query(
      `SELECT tracking_id, status, COALESCE(updated_at, created_at) AS updated_at
       FROM parcels
       WHERE customer_id = $1
       ORDER BY COALESCE(updated_at, created_at) DESC
       LIMIT 10`,
      [userId]
    ),
    pool.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'in_transit')::int AS in_transit,
         COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered
       FROM parcels
       WHERE customer_id = $1`,
      [userId]
    ),
  ]);

  return {
    user: userRes.rows[0] || null,
    counts: countsRes.rows[0] || { total: 0, in_transit: 0, delivered: 0 },
    parcels: parcelsRes.rows,
    pickupRequests: pickupRequestsRes.rows,
    recentStatusUpdates: statusUpdatesRes.rows,
  };
}

async function fetchRiderContext(userId) {
  const riderRes = await pool.query(
    `SELECT r.id, r.user_id, r.vehicle_type, r.current_status, r.area_covered,
            r.total_pickups, r.rating, u.full_name, u.email
     FROM riders r
     JOIN users u ON u.id = r.user_id
     WHERE r.user_id = $1
     LIMIT 1`,
    [userId]
  );

  if (riderRes.rows.length === 0) {
    return {
      rider: null,
      activeAssignments: [],
      completedToday: 0,
    };
  }

  const rider = riderRes.rows[0];
  const [assignmentsRes, completedTodayRes] = await Promise.all([
    pool.query(
      `SELECT id, pickup_tracking_id, status, pickup_address, pickup_city,
              receiver_city, parcel_weight, is_fragile, requested_at,
              assigned_at, picked_up_at, arrived_warehouse_at
       FROM pickup_requests
       WHERE rider_id = $1
         AND status IN ('assigned','rider_on_way','picked_up')
       ORDER BY COALESCE(assigned_at, requested_at) DESC`,
      [rider.id]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count
       FROM pickup_requests
       WHERE rider_id = $1
         AND status = 'at_warehouse'
         AND COALESCE(arrived_warehouse_at, picked_up_at, requested_at)::date = CURRENT_DATE`,
      [rider.id]
    ),
  ]);

  return {
    rider,
    activeAssignments: assignmentsRes.rows,
    completedToday: completedTodayRes.rows[0]?.count || 0,
  };
}

function buildFallbackReply(message, context, role) {
  const msg = String(message || '').toLowerCase();

  if (role === 'customer') {
    const counts = context.counts || {};
    const latest = context.parcels?.[0];
    if (msg.includes('where') || msg.includes('parcel')) {
      if (!latest) return 'I do not see any parcels in your account yet.';
      return 'Your latest parcel ' + latest.tracking_id + ' is currently ' +
        String(latest.status).replace(/_/g, ' ') + '.';
    }
    if (msg.includes('pickup')) {
      return 'You have ' + (context.pickupRequests?.length || 0) +
        ' recent pickup requests visible in your account.';
    }
    return 'You have ' + (counts.total || 0) + ' parcels, including ' +
      (counts.in_transit || 0) + ' in transit and ' + (counts.delivered || 0) +
      ' delivered.';
  }

  if (role === 'rider') {
    if (msg.includes('assignment') || msg.includes('pickup')) {
      return 'You have ' + (context.activeAssignments?.length || 0) +
        ' active assignments and ' + (context.completedToday || 0) +
        ' completed pickups today.';
    }
    return 'Your current rider status is ' +
      (context.rider?.current_status || 'not available') + '.';
  }

  if (msg.includes('parcel') ||
      msg.includes('today')) {
    return 'Today we have ' +
      context.todayParcels +
      ' parcels. ' + context.availableRooms +
      ' rooms available.';
  }
  if (msg.includes('rider') ||
      msg.includes('pickup')) {
    return context.riders.available +
      ' riders available. ' +
      context.pendingPickups +
      ' pending pickups.';
  }
  return 'ShipTrack has ' +
    context.totalParcels +
    ' total parcels across ' +
    context.totalRooms + ' rooms.';
}

function fallbackInsights(context) {
  const failed = context.parcelStatusBreakdown.failed || 0;
  const inTransit = context.parcelStatusBreakdown.in_transit || 0;
  return [
    {
      insight: context.roomsOver80.length
        ? context.roomsOver80.length + ' room(s) are over 80% full.'
        : 'No rooms are currently over 80% full.',
      severity: context.roomsOver80.length ? 'high' : 'low',
      action: context.roomsOver80.length
        ? 'Assign new parcels to lower-occupancy rooms first.'
        : 'Continue normal room assignment.'
    },
    {
      insight: context.todayParcels + ' parcels were created today.',
      severity: context.todayParcels > 20 ? 'medium' : 'low',
      action: 'Review today parcel flow against truck arrivals before close.'
    },
    {
      insight: failed + ' failed parcels and ' + inTransit + ' in-transit parcels are currently recorded.',
      severity: failed > 0 ? 'medium' : 'low',
      action: failed > 0
        ? 'Review failed parcels and contact customers for next steps.'
        : 'Keep monitoring in-transit parcels for timely updates.'
    }
  ];
}

function fallbackRoomSuggestion(rooms, weight, isFragile) {
  const desiredType = isFragile ? 'fragile' : Number(weight) > 30 ? 'oversized' : 'normal';
  const room = rooms.find((item) => item.room_type === desiredType) || rooms[0] || null;
  return {
    suggestedRoom: room ? {
      id: room.id,
      room_code: room.room_code,
      room_type: room.room_type
    } : null,
    explanation: room
      ? 'Best available match because it supports ' + room.room_type + ' parcels and has remaining capacity.'
      : 'No available room currently has remaining capacity.'
  };
}

async function chatWithAgent(req, res) {
  try {
    const message = req.body?.message ? String(req.body.message) : '';
    const conversationHistory = Array.isArray(req.body?.conversationHistory)
      ? req.body.conversationHistory
      : [];

    if (!message.trim()) {
      return res.status(400).json({ message: 'message is required' });
    }

    let context = null;
    let systemPrompt = 'You are ShipTrack AI. Be concise.';

    if (req.user.role === 'admin' ||
        req.user.role === 'staff') {
      context = await fetchWarehouseContext();
      systemPrompt =
        'You are ShipTrack AI — warehouse assistant. ' +
        'Current data: ' +
        JSON.stringify(context) +
        ' Be concise. Answer in 2-3 sentences max.';
    } else if (req.user.role === 'customer') {
      context = await fetchCustomerContext(
        req.user.id
      );
      systemPrompt =
        'You are ShipTrack AI — customer assistant. ' +
        'This customer data only: ' +
        JSON.stringify(context) +
        ' Only answer about their own parcels. ' +
        'Be helpful and concise.';
    } else if (req.user.role === 'rider') {
      context = await fetchRiderContext(
        req.user.id
      );
      systemPrompt =
        'You are ShipTrack AI — rider assistant. ' +
        'This rider assignments: ' +
        JSON.stringify(context) +
        ' Only answer about their own pickups. ' +
        'Be concise.';
    }

    const messages = [
      ...conversationHistory
        .filter((item) => item && typeof item.content === 'string')
        .map((item) => ({
          role: item.role === 'assistant' ? 'assistant' : 'user',
          content: item.content
        })),
      { role: 'user', content: message }
    ];

    const reply = await callOllamaChat(
      messages, systemPrompt
    );

    if (!reply) {
      return res.json({
        reply: buildFallbackReply(
          message, context, req.user.role
        ),
        timestamp: new Date(),
        usingFallback: true,
        fallbackReason: 'Ollama not reachable'
      });
    }

    return res.json({
      reply,
      timestamp: new Date(),
      usingFallback: false
    });
  } catch (err) {
    console.error('AI chat error', err);
    return res.status(500).json({ message: 'AI agent failed to respond' });
  }
}

async function getQuickInsights(req, res) {
  try {
    const context = await fetchWarehouseContext();
    const prompt =
      'Based on this warehouse data: ' +
      JSON.stringify(context) +
      ' Give exactly 3 insights as JSON array: ' +
      '[{"insight":"...","severity":"high/medium/low",' +
      '"action":"..."}] ' +
      'Reply ONLY with valid JSON array, nothing else.';

    const response = await callOllama(prompt, 'You are a warehouse operations analyst.');
    const insights = parseJsonArray(response);

    return res.json({
      insights: insights || fallbackInsights(context),
      usingFallback: !insights
    });
  } catch (err) {
    console.error('AI insights error', err);
    return res.status(500).json({ message: 'Failed to generate insights' });
  }
}

async function suggestRoomForParcel(req, res) {
  try {
    const weight = req.body?.weight;
    const isFragile = req.body?.isFragile ?? req.body?.is_fragile;

    if (typeof weight === 'undefined' || typeof isFragile === 'undefined') {
      return res.status(400).json({ message: 'weight and isFragile are required' });
    }

    const weightNum = Number(weight);
    if (!Number.isFinite(weightNum) || weightNum <= 0) {
      return res.status(400).json({ message: 'weight must be a positive number' });
    }

    const roomsRes = await pool.query(
      `SELECT
         r.id,
         r.room_code,
         r.room_type,
         r.capacity,
         r.current_count,
         w.name AS warehouse_name,
         CASE
           WHEN r.capacity > 0 THEN ROUND((r.current_count::numeric / r.capacity::numeric) * 100, 2)
           ELSE 0
         END AS occupancy_pct
       FROM rooms r
       JOIN warehouses w ON w.id = r.warehouse_id
       WHERE r.current_count < r.capacity
         AND COALESCE(r.maintenance, FALSE) = FALSE
       ORDER BY (r.capacity - r.current_count) DESC, r.room_code ASC
       LIMIT 25`
    );

    const rooms = roomsRes.rows.map((room) => ({
      id: room.id,
      room_code: room.room_code,
      room_type: room.room_type,
      capacity: toInt(room.capacity),
      current_count: toInt(room.current_count),
      occupancy_pct: Number(room.occupancy_pct || 0),
      warehouse_name: room.warehouse_name
    }));

    const prompt =
      'Available rooms: ' + JSON.stringify(rooms) +
      ' Parcel: weight=' + weightNum + 'kg' +
      ' fragile=' + Boolean(isFragile) +
      ' Suggest best room in this format: ' +
      '{"room_code":"...","reason":"one sentence"}' +
      ' Reply ONLY with JSON, nothing else.';

    const response = await callOllama(prompt, 'You assign warehouse rooms using real capacity data.');
    const parsed = parseJsonObject(response);
    const roomCode = parsed?.room_code ? String(parsed.room_code) : '';
    const matchedRoom = rooms.find((room) => room.room_code === roomCode);

    if (!parsed || !matchedRoom) {
      return res.json(fallbackRoomSuggestion(rooms, weightNum, Boolean(isFragile)));
    }

    return res.json({
      suggestedRoom: {
        id: matchedRoom.id,
        room_code: matchedRoom.room_code,
        room_type: matchedRoom.room_type
      },
      explanation: parsed.reason || 'Best available room based on current capacity and parcel needs.'
    });
  } catch (err) {
    console.error('AI suggest room error', err);
    return res.status(500).json({ message: 'Failed to suggest room' });
  }
}

module.exports = {
  fetchWarehouseContext,
  fetchCustomerContext,
  fetchRiderContext,
  chatWithAgent,
  getQuickInsights,
  suggestRoomForParcel,
};
