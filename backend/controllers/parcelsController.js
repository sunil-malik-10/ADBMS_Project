const pool = require('../config/postgres');
const ParcelDetail = require('../models/ParcelDetail');
const { getSession } = require('../config/neo4j');

const toInt = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

async function addParcel(req, res) {
  // DATABASES USED:
  // PostgreSQL: main parcel record + room + linking
  // MongoDB: flexible parcel details
  // Neo4j: journey graph nodes
  const body = req.body || {};
  const senderName = body.senderName || body.sender_name;
  const senderCity = body.senderCity || body.sender_city;
  const senderPhone = body.senderPhone || body.sender_phone;
  const receiverName = body.receiverName || body.receiver_name;
  const receiverCity = body.receiverCity || body.receiver_city;
  const receiverPhone = body.receiverPhone || body.receiver_phone || body.phone;
  const receiverEmail = body.receiverEmail || body.receiver_email || body.email || body.receiverEmailAddress;
  const receiverAddress = body.receiverAddress || body.receiver_address || body.address;
  const weightKg = body.weightKg || body.weight_kg || body.weight;
  const isFragile = typeof body.isFragile !== 'undefined' ? parseBoolean(body.isFragile) : parseBoolean(body.is_fragile);
  const specialNotes = body.specialNotes || body.special_notes;
  const truckId = body.truckId || body.truck_id || body.truck;
  const roomTypeNeeded = normalizeRoomType(body.roomTypeNeeded || body.room_type || body.roomType);

  const missing = [];
  if (!senderName) missing.push('senderName');
  if (!senderCity) missing.push('senderCity');
  if (!receiverName) missing.push('receiverName');
  if (!receiverCity) missing.push('receiverCity');
  if (!receiverPhone) missing.push('receiverPhone');
  if (!truckId) missing.push('truckId');
  if (!roomTypeNeeded) missing.push('roomTypeNeeded');
  if (!weightKg) missing.push('weightKg');

  if (missing.length > 0) {
    return res.status(400).json({
      error: 'Missing required fields: ' + missing.join(', ')
    });
  }

  const allowedRoomTypes = new Set(['normal', 'fragile', 'cold', 'oversized']);
  if (!allowedRoomTypes.has(String(roomTypeNeeded))) {
    return res.status(400).json({ error: 'Invalid room type' });
  }

  const truckIdNum = Number(truckId);
  if (!Number.isFinite(truckIdNum) || truckIdNum <= 0) {
    return res.status(400).json({ error: 'truckId must be a valid number' });
  }

  const weightNum = parseFloat(weightKg);
  if (!Number.isFinite(weightNum) || weightNum <= 0) {
    return res.status(400).json({ error: 'weightKg must be a positive number' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const truckRes = await client.query(
      'SELECT id, license_plate, driver_name FROM trucks WHERE id = $1',
      [truckIdNum]
    );
    if (truckRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Selected truck does not exist' });
    }

    let trackingId = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateTrackingId();
      const exists = await client.query('SELECT id FROM parcels WHERE tracking_id = $1', [candidate]);
      if (exists.rows.length === 0) {
        trackingId = candidate;
        break;
      }
    }
    if (!trackingId) throw new Error('Failed to generate unique tracking ID');

    const roomQuery = await client.query(
      'SELECT r.*, w.name as warehouse_name, ' +
      'w.city as warehouse_city ' +
      'FROM rooms r ' +
      'JOIN warehouses w ON w.id = r.warehouse_id ' +
      'WHERE r.room_type = $1 ' +
      'AND r.current_count < r.capacity ' +
      'AND (r.maintenance = false ' +
      '  OR r.maintenance IS NULL) ' +
      'ORDER BY (r.capacity - r.current_count) ' +
      'DESC LIMIT 1',
      [roomTypeNeeded]
    );

    if (roomQuery.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'No available room of type: ' +
          roomTypeNeeded +
          '. All rooms are full or under maintenance.'
      });
    }
    const room = roomQuery.rows[0];

    let customerId = null;

    if (req.user && req.user.role === 'customer') {
      customerId = req.user.id;
    }

    if (!customerId && receiverPhone) {
      const phoneMatch = await client.query(
        'SELECT id FROM users ' +
        'WHERE phone = $1 ' +
        'AND role = \'customer\' ' +
        'AND is_active = true ' +
        'LIMIT 1',
        [String(receiverPhone).trim()]
      );
      if (phoneMatch.rows.length > 0) {
        customerId = phoneMatch.rows[0].id;
        console.log('✅ Auto-linked parcel to customer by phone:', receiverPhone);
      }
    }

    if (!customerId && receiverEmail) {
      const emailMatch = await client.query(
        'SELECT id FROM users ' +
        'WHERE email = $1 ' +
        'AND role = \'customer\' ' +
        'AND is_active = true ' +
        'LIMIT 1',
        [String(receiverEmail).trim().toLowerCase()]
      );
      if (emailMatch.rows.length > 0) {
        customerId = emailMatch.rows[0].id;
        console.log('✅ Auto-linked parcel to customer by email:', receiverEmail);
      }
    }

    const actorId = req.user?.id ? Number(req.user.id) : null;
    const parcelResult = await client.query(
      'INSERT INTO parcels ' +
      '(tracking_id, truck_id, room_id, ' +
      'customer_id, status, ' +
      'receiver_name, receiver_phone, ' +
      'receiver_email, receiver_city, ' +
      'sender_name, sender_city, created_by, updated_by, updated_at) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW()) ' +
      'RETURNING *',
      [
        trackingId,
        truckIdNum,
        room.id,
        customerId,
        'in_warehouse',
        String(receiverName).trim(),
        String(receiverPhone).trim(),
        receiverEmail ? String(receiverEmail).trim().toLowerCase() : null,
        String(receiverCity).trim(),
        String(senderName).trim(),
        String(senderCity).trim(),
        actorId,
        actorId
      ]
    );

    await client.query(
      'UPDATE rooms ' +
      'SET current_count = current_count + 1 ' +
      'WHERE id = $1',
      [room.id]
    );

    await client.query('COMMIT');
    const parcel = parcelResult.rows[0];

    try {
      await ParcelDetail.findOneAndUpdate(
        { trackingId: trackingId },
        {
          trackingId,
          senderName: String(senderName).trim(),
          senderCity: String(senderCity).trim(),
          senderPhone: senderPhone ? String(senderPhone).trim() : '',
          receiverName: String(receiverName).trim(),
          receiverCity: String(receiverCity).trim(),
          receiverPhone: String(receiverPhone).trim(),
          receiverEmail: receiverEmail ? String(receiverEmail).trim().toLowerCase() : '',
          receiverAddress: receiverAddress ? String(receiverAddress).trim() : '',
          weightKg: weightNum,
          isFragile: Boolean(isFragile),
          specialNotes: specialNotes || '',
          deliveryAttempts: [],
          linkedToAccount: customerId !== null,
          createdAt: new Date(),
          history: [{ status: 'in_warehouse', location: room.warehouse_name }]
        },
        { upsert: true, new: true }
      );
    } catch (mongoErr) {
      console.error('MongoDB save error:', mongoErr.message);
    }

    try {
      const session = getSession();
      try {
        await session.run(
          'MERGE (sc:City {name: $senderCity}) ' +
          'MERGE (rc:City {name: $receiverCity}) ' +
          'MERGE (w:Warehouse {name: $warehouseName}) ' +
          'MERGE (r:Room {code: $roomCode}) ' +
          'MERGE (t:Truck {licensePlate: $truckId}) ' +
          'MERGE (p:Parcel {trackingId: $trackingId}) ' +
          'SET p.status = $status, ' +
          '    p.createdAt = $createdAt, ' +
          '    p.senderCity = $senderCity, ' +
          '    p.receiverCity = $receiverCity, ' +
          '    p.receiverName = $receiverName, ' +
          '    p.senderName = $senderName ' +
          'MERGE (sc)-[:ORIGIN_OF]->(p) ' +
          'MERGE (p)-[:DESTINATION]->(rc) ' +
          'MERGE (p)-[:STORED_IN]->(r) ' +
          'MERGE (r)-[:PART_OF]->(w) ' +
          'MERGE (t)-[:CARRYING]->(p)',
          {
            senderCity: String(senderCity).trim(),
            receiverCity: String(receiverCity).trim(),
            warehouseName: room.warehouse_name,
            roomCode: room.room_code,
            truckId: String(truckIdNum),
            trackingId,
            status: 'in_warehouse',
            createdAt: new Date().toISOString(),
            receiverName: String(receiverName).trim(),
            senderName: String(senderName).trim()
          }
        );
      } finally {
        await session.close();
      }
    } catch (neo4jErr) {
      console.error('Neo4j error:', neo4jErr.message);
    }

    return res.status(201).json({
      success: true,
      trackingId,
      roomAssigned: room.room_code,
      assignedRoom: room.room_code,
      warehouseName: room.warehouse_name,
      linkedToAccount: customerId !== null,
      parcel,
      message: customerId !== null ?
        'Parcel added and linked to customer account' :
        'Parcel added. Customer can track with ID: ' + trackingId
    });

  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('addParcel error:', error);
    return res.status(500).json({
      error: 'Failed to add parcel: ' + error.message
    });
  } finally {
    client.release();
  }
}

const clampInt = (v, min, max, fallback) => {
  const n = toInt(v, fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const parseBoolean = (val) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes' || s === 'on';
  }
  return false;
};

const normalizeRoomType = (val) => (val == null ? '' : String(val).trim().toLowerCase());

const generateTrackingId = () => {
  const year = new Date().getFullYear();
  const random5 = Math.floor(10000 + Math.random() * 90000);
  return `PKT-${year}-${String(random5).padStart(5, '0')}`;
};

/**
 * Adds a new parcel, interacting with all three databases.
 * - PostgreSQL: For core relational data, ACID transactions, and finding a suitable room.
 * - MongoDB: For storing flexible, detailed parcel information (document data).
 * - Neo4j: For modeling the parcel's journey and relationships as a graph.
 */
/**
 * GET /api/parcels
 * Admin listing with filters, pagination and search.
 */
async function getAllParcels(req, res) {
  try {
    const status = req.query.status ? String(req.query.status).trim() : null;
    const search = req.query.search ? String(req.query.search).trim() : null;
    const date = req.query.date ? String(req.query.date).trim() : null;
    const warehouseId = req.query.warehouse_id ? toInt(req.query.warehouse_id) : null;

    const page = clampInt(req.query.page, 1, 100000, 1);
    const limit = clampInt(req.query.limit, 1, 100, 20);
    const offset = (page - 1) * limit;

    let searchTrackingIds = null;
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const docs = await ParcelDetail.find(
        {
          $or: [{ trackingId: regex }, { senderName: regex }, { receiverName: regex }],
        },
        { trackingId: 1 }
      )
        .limit(500)
        .lean();
      searchTrackingIds = docs.map((d) => d.trackingId).filter(Boolean);
    }

    const where = [];
    const params = [];
    const push = (sql, value) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };

    if (status) push('p.status = ?', status);
    if (warehouseId) push('w.id = ?', warehouseId);

    if (date === 'today') {
      where.push(`p.created_at::date = CURRENT_DATE`);
    } else if (date === 'this_week') {
      where.push(`p.created_at >= date_trunc('week', NOW())`);
    } else if (date === 'this_month') {
      where.push(`p.created_at >= date_trunc('month', NOW())`);
    }

    if (search) {
      const like = `%${search}%`;
      const clauses = [];
      params.push(like);
      clauses.push(`p.tracking_id ILIKE $${params.length}`);
      if (Array.isArray(searchTrackingIds) && searchTrackingIds.length > 0) {
        params.push(searchTrackingIds);
        clauses.push(`p.tracking_id = ANY($${params.length}::text[])`);
      }
      where.push(`(${clauses.join(' OR ')})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const baseFrom = `
      FROM parcels p
      LEFT JOIN rooms r ON p.room_id = r.id
      LEFT JOIN warehouses w ON r.warehouse_id = w.id
      LEFT JOIN trucks t ON p.truck_id = t.id
    `;

    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total
       ${baseFrom}
       ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const dataParams = [...params, limit, offset];
    const listRes = await pool.query(
      `SELECT
         p.id,
         p.tracking_id,
         p.status,
         p.created_at,
         p.updated_at,
         p.created_by,
         p.updated_by,
         r.id AS room_id,
         r.room_code,
         r.room_type,
         w.id AS warehouse_id,
         w.name AS warehouse_name,
         w.city AS warehouse_city,
         t.id AS truck_id,
         t.license_plate,
         t.driver_name
       ${baseFrom}
       ${whereSql}
       ORDER BY COALESCE(p.updated_at, p.created_at) DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    const rows = listRes.rows;
    const trackingIds = rows.map((r) => r.tracking_id);
    const mongoDocs = await ParcelDetail.find({ trackingId: { $in: trackingIds } }).lean();
    const mongoById = new Map(mongoDocs.map((d) => [d.trackingId, d]));

    const parcels = rows.map((r) => {
      const m = mongoById.get(r.tracking_id);
      return {
        tracking_id: r.tracking_id,
        status: r.status,
        created_at: r.created_at,
        updated_at: r.updated_at,
        created_by: r.created_by,
        updated_by: r.updated_by,
        room: r.room_id
          ? { id: r.room_id, code: r.room_code, type: r.room_type }
          : null,
        warehouse: r.warehouse_id
          ? { id: r.warehouse_id, name: r.warehouse_name, city: r.warehouse_city }
          : null,
        truck: r.truck_id
          ? { id: r.truck_id, license_plate: r.license_plate, driver_name: r.driver_name }
          : null,
        sender: m ? { name: m.senderName, city: m.senderCity } : null,
        receiver: m ? { name: m.receiverName, city: m.receiverCity, phone: m.receiverPhone } : null,
      };
    });

    return res.json({ parcels, total, page, totalPages });
  } catch (err) {
    console.error('Get all parcels error', err);
    return res.status(500).json({ message: 'Failed to fetch parcels' });
  }
}

/**
 * Retrieves parcel data from both relational and document databases.
 * - PostgreSQL: For the core, structured parcel record.
 * - MongoDB: For the detailed, flexible document associated with the parcel.
 */
const getParcelByTracking = async (req, res) => {
  const { tracking_id } = req.params;

  try {
    // 1. Get from PostgreSQL
    const pgRes = await pool.query(
      `SELECT p.id, p.tracking_id, p.status, p.created_at,
              t.license_plate, t.driver_name,
              r.room_code, w.name as warehouse_name
       FROM parcels p
       LEFT JOIN trucks t ON p.truck_id = t.id
       LEFT JOIN rooms r ON p.room_id = r.id
       LEFT JOIN warehouses w ON r.warehouse_id = w.id
       WHERE p.tracking_id = $1`,
      [tracking_id]
    );

    if (pgRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Parcel not found' });
    }

    // 2. Get from MongoDB
    const mongoDetails = await ParcelDetail.findOne({ trackingId: tracking_id });

    res.json({
      success: true,
      postgresData: pgRes.rows[0],
      mongoData: mongoDetails,
    });
  } catch (error) {
    console.error('Error getting parcel:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * Updates a parcel's status in the primary database and records the event in the graph database.
 * - PostgreSQL: As the source of truth for the parcel's current status.
 * - Neo4j: To log the status change as a timestamped event in the parcel's journey.
 */
const updateParcelStatus = async (req, res) => {
  const { tracking_id } = req.params;
  const { status, note } = req.body || {};

  const allowedStatuses = new Set(['in_warehouse', 'in_transit', 'out_for_delivery', 'delivered', 'failed', 'returned']);
  const terminalStatuses = new Set(['delivered', 'failed', 'returned']);
  if (!tracking_id) {
    return res.status(400).json({ message: 'tracking_id is required' });
  }
  if (!status || !allowedStatuses.has(String(status))) {
    return res.status(400).json({ message: 'Invalid status' });
  }

  const nextStatus = String(status);
  const actorId = req.user?.id ? Number(req.user.id) : null;
  const neo4jSession = getSession();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT id, tracking_id, status, room_id
       FROM parcels
       WHERE tracking_id = $1
       FOR UPDATE`,
      [tracking_id]
    );

    if (existingRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Parcel not found' });
    }

    const previousStatus = existingRes.rows[0].status;
    const roomId = existingRes.rows[0].room_id;

    const pgRes = await client.query(
      `UPDATE parcels
       SET status = $1,
           updated_at = NOW(),
           updated_by = $3
       WHERE tracking_id = $2
       RETURNING *`,
      [nextStatus, tracking_id, actorId]
    );

    if (roomId && !terminalStatuses.has(previousStatus) && terminalStatuses.has(nextStatus)) {
      await client.query(
        `UPDATE rooms
         SET current_count = GREATEST(current_count - 1, 0)
         WHERE id = $1`,
        [roomId]
      );
    }

    if (roomId && terminalStatuses.has(previousStatus) && !terminalStatuses.has(nextStatus)) {
      await client.query(
        `UPDATE rooms
         SET current_count = LEAST(current_count + 1, capacity)
         WHERE id = $1`,
        [roomId]
      );
    }

    await client.query('COMMIT');

    if (nextStatus === 'failed') {
      try {
        const failedAt = new Date();
        const failureReason = note ? String(note) : '';
        await ParcelDetail.updateOne(
          { trackingId: tracking_id },
          {
            $push: {
              deliveryAttempts: {
                date: failedAt,
                attemptAt: failedAt,
                status: 'failed',
                reason: failureReason,
                notes: failureReason,
              },
            },
          }
        );
      } catch (mongoErr) {
        console.warn('MongoDB delivery attempt warning:', mongoErr?.message || String(mongoErr));
      }
    }

    // Neo4j: create StatusEvent
    try {
      const neoResult = await neo4jSession.run(
        `
          MATCH (p:Parcel)
          WHERE p.trackingId = $id OR p.tracking_id = $id
          SET p.status = $status
          CREATE (p)-[:STATUS_CHANGED]->(:StatusEvent {status: $status, timestamp: datetime(), note: $note})
          RETURN count(p) AS matched
        `,
        { id: tracking_id, status: nextStatus, note: note ? String(note) : '' }
      );
      const matched = neoResult.records[0]?.get('matched')?.toNumber?.() ?? Number(neoResult.records[0]?.get('matched') || 0);
      if (matched === 0) {
        console.warn(`Neo4j status update warning: no Parcel node matched ${tracking_id}`);
      }
    } catch (e) {
      console.warn('Neo4j status event warning:', e?.message || String(e));
    }

    return res.json({
      success: true,
      previousStatus,
      parcel: pgRes.rows[0],
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Update parcel status error', error);
    return res.status(500).json({ message: 'Failed to update parcel status' });
  } finally {
    client.release();
    try {
      await neo4jSession.close();
    } catch (e) {
      // ignore
    }
  }
};

// POST /api/parcels/:tracking_id/attempt
async function addDeliveryAttempt(req, res) {
  const { tracking_id } = req.params;
  const body = req.body || {};
  const status = body.status ? String(body.status).trim() : '';
  const reason = body.reason ? String(body.reason).trim() : '';
  const attemptedAt = body.attemptedAt ? new Date(body.attemptedAt) : new Date();

  if (!tracking_id) {
    return res.status(400).json({ message: 'tracking_id is required' });
  }
  if (!status) {
    return res.status(400).json({ message: 'status is required' });
  }
  if (!reason) {
    return res.status(400).json({ message: 'reason is required' });
  }
  if (Number.isNaN(attemptedAt.getTime())) {
    return res.status(400).json({ message: 'attemptedAt must be a valid date' });
  }

  const actorId = req.user?.id ? Number(req.user.id) : null;
  const neo4jSession = getSession();

  try {
    const attemptTime = attemptedAt;
    await ParcelDetail.updateOne(
      { trackingId: tracking_id },
      {
        $push: {
          deliveryAttempts: {
            date: attemptTime,
            attemptAt: attemptTime,
            status,
            reason,
            notes: reason,
          },
        },
      },
      { upsert: true }
    );

    const doc = await ParcelDetail.findOne({ trackingId: tracking_id }).lean();
    const attempts = Array.isArray(doc?.deliveryAttempts) ? doc.deliveryAttempts : [];

    const failedCount = attempts.filter((a) => String(a.status).toLowerCase() === 'failed').length;
    if (failedCount >= 3) {
      await pool.query(
        `UPDATE parcels
         SET status = 'returned',
             updated_at = NOW(),
             updated_by = $2
         WHERE tracking_id = $1`,
        [tracking_id, actorId]
      );

      try {
        const neoResult = await neo4jSession.run(
          `
            MATCH (p:Parcel)
            WHERE p.trackingId = $id OR p.tracking_id = $id
            SET p.status = 'returned'
            CREATE (p)-[:STATUS_CHANGED]->(:StatusEvent {status: 'returned', timestamp: datetime(), note: 'Auto-returned after 3 failed attempts'})
            RETURN count(p) AS matched
          `,
          { id: tracking_id }
        );
        const matched = neoResult.records[0]?.get('matched')?.toNumber?.() ?? Number(neoResult.records[0]?.get('matched') || 0);
        if (matched === 0) {
          console.warn(`Neo4j auto-return warning: no Parcel node matched ${tracking_id}`);
        }
      } catch (e) {
        console.warn('Neo4j auto-return warning:', e?.message || String(e));
      }
    }

    // Create Neo4j attempt event node
    try {
      const neoResult = await neo4jSession.run(
        `
          MATCH (p:Parcel)
          WHERE p.trackingId = $id OR p.tracking_id = $id
          CREATE (p)-[:DELIVERY_ATTEMPT]->(:DeliveryAttempt {status: $status, timestamp: datetime(), reason: $reason})
          RETURN count(p) AS matched
        `,
        { id: tracking_id, status, reason }
      );
      const matched = neoResult.records[0]?.get('matched')?.toNumber?.() ?? Number(neoResult.records[0]?.get('matched') || 0);
      if (matched === 0) {
        console.warn(`Neo4j delivery attempt warning: no Parcel node matched ${tracking_id}`);
      }
    } catch (e) {
      console.warn('Neo4j delivery attempt warning:', e?.message || String(e));
    }

    return res.json({ attempts });
  } catch (err) {
    console.error('Add delivery attempt error', err);
    return res.status(500).json({ message: 'Failed to add delivery attempt' });
  } finally {
    try {
      await neo4jSession.close();
    } catch (e) {
      // ignore
    }
  }
}

/**
 * Deletes a parcel from all databases.
 * - PostgreSQL: deletes parcel row and decrements room current_count.
 * - MongoDB: deletes ParcelDetail document.
 * - Neo4j: deletes the Parcel node and its StatusUpdate nodes.
 */
const deleteParcel = async (req, res) => {
  const { tracking_id } = req.params;
  if (!tracking_id) {
    return res.status(400).json({ message: 'tracking_id is required' });
  }

  const pgClient = await pool.connect();
  let roomId = null;
  try {
    await pgClient.query('BEGIN');
    const existing = await pgClient.query(
      'SELECT tracking_id, room_id FROM parcels WHERE tracking_id = $1',
      [tracking_id]
    );
    if (existing.rows.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(404).json({ message: 'Parcel not found' });
    }

    roomId = existing.rows[0].room_id;

    await pgClient.query('DELETE FROM parcels WHERE tracking_id = $1', [tracking_id]);
    if (roomId) {
      await pgClient.query(
        'UPDATE rooms SET current_count = GREATEST(current_count - 1, 0) WHERE id = $1',
        [roomId]
      );
    }
    await pgClient.query('COMMIT');
  } catch (err) {
    try {
      await pgClient.query('ROLLBACK');
    } catch (e) {
      // ignore
    }
    console.error('Delete parcel error (Postgres)', err);
    return res.status(500).json({ message: 'Failed to delete parcel (PostgreSQL)' });
  } finally {
    pgClient.release();
  }

  // Delete from MongoDB (best-effort)
  try {
    await ParcelDetail.deleteOne({ trackingId: tracking_id });
  } catch (err) {
    console.warn('Mongo delete warning:', err?.message || String(err));
  }

  // Delete from Neo4j (best-effort)
  const neo4jSession = getSession();
  try {
    await neo4jSession.run(
      `
        MATCH (p:Parcel)
        WHERE p.trackingId = $id OR p.tracking_id = $id
        OPTIONAL MATCH (p)-[:STATUS_CHANGED]->(se:StatusEvent)
        OPTIONAL MATCH (p)-[:DELIVERY_ATTEMPT]->(da:DeliveryAttempt)
        OPTIONAL MATCH (p)-[:HAD_STATUS_UPDATE]->(su:StatusUpdate)
        DETACH DELETE p, se, da, su
      `,
      { id: tracking_id }
    );
  } catch (err) {
    console.warn('Neo4j delete warning:', err?.message || String(err));
  } finally {
    try {
      await neo4jSession.close();
    } catch (e) {
      // ignore
    }
  }

  return res.json({ success: true, message: 'Parcel deleted successfully' });
};

module.exports = {
  addParcel,
  getAllParcels,
  getRecentParcels,
  getParcelByTracking,
  updateParcelStatus,
  addDeliveryAttempt,
  deleteParcel,
};

/**
 * GET /api/parcels/recent
 * Returns recent parcels for dashboard table.
 */
async function getRecentParcels(req, res) {
  try {
    const result = await pool.query(
      `SELECT p.tracking_id, p.status, p.created_at,
              r.room_code,
              t.license_plate
       FROM parcels p
       LEFT JOIN rooms r ON p.room_id = r.id
       LEFT JOIN trucks t ON p.truck_id = t.id
       ORDER BY p.created_at DESC
       LIMIT 20`
    );

    const rows = result.rows.map((r) => ({
      trackingId: r.tracking_id,
      status: r.status,
      room: r.room_code || '-',
      truck: r.license_plate || '-',
      time: r.created_at,
    }));

    return res.json(rows);
  } catch (err) {
    console.error('Get recent parcels error', err);
    return res.status(500).json({ message: 'Failed to fetch recent parcels' });
  }
}
