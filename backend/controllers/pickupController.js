const pool = require('../config/postgres');
const { driver } = require('../config/neo4j');

// DATABASES USED:
// PostgreSQL: pickup_requests and riders tables.
// Neo4j: extends operational journey with pickup request nodes.

function generatePickupTrackingId() {
  const year = new Date().getFullYear();
  const random5 = Math.floor(10000 + Math.random() * 90000);
  return `PKT-PICKUP-${year}-${random5}`;
}

function isStaffLike(user) {
  return user?.role === 'admin' || user?.role === 'staff';
}

function isRiderLike(user) {
  return user?.role === 'rider' || user?.role === 'admin';
}

async function getRiderIdForUser(userId) {
  const res = await pool.query('SELECT id FROM riders WHERE user_id = $1', [userId]);
  return res.rows[0]?.id || null;
}

async function createPickupRequest(req, res) {
  const body = req.body || {};
  if (!['customer', 'staff', 'admin'].includes(req.user?.role)) {
    return res.status(403).json({ message: 'Customer or staff access required' });
  }

  const senderName = body.sender_name || body.senderName;
  const senderPhone = body.sender_phone || body.senderPhone;
  const pickupAddress = body.pickup_address || body.pickupAddress;
  const pickupCity = body.pickup_city || body.pickupCity;
  const receiverName = body.receiver_name || body.receiverName;
  const receiverPhone = body.receiver_phone || body.receiverPhone;
  const receiverCity = body.receiver_city || body.receiverCity;
  const receiverAddress = body.receiver_address || body.receiverAddress;
  const roomTypeNeeded = body.room_type_needed || body.roomTypeNeeded || 'normal';

  if (!senderName || !senderPhone || !pickupAddress || !pickupCity || !receiverName || !receiverPhone || !receiverCity || !receiverAddress) {
    return res.status(400).json({ message: 'Missing required pickup request fields' });
  }
  if (!['normal', 'fragile', 'cold', 'oversized'].includes(String(roomTypeNeeded))) {
    return res.status(400).json({ message: 'Invalid room_type_needed' });
  }

  const client = await pool.connect();
  let session = null;
  let committed = false;
  try {
    await client.query('BEGIN');
    const customerId = req.user.role === 'customer' ? req.user.id : null;
    let pickupTrackingId;
    let inserted;
    for (let i = 0; i < 5; i++) {
      pickupTrackingId = generatePickupTrackingId();
      try {
        const result = await client.query(
          `INSERT INTO pickup_requests (
             pickup_tracking_id, customer_id, sender_name, sender_phone,
             pickup_address, pickup_city, receiver_name, receiver_phone,
             receiver_city, receiver_address, parcel_weight, is_fragile,
             room_type_needed, special_notes, preferred_time
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           RETURNING *`,
          [
            pickupTrackingId,
            customerId,
            senderName,
            senderPhone,
            pickupAddress,
            pickupCity,
            receiverName,
            receiverPhone,
            receiverCity,
            receiverAddress,
            body.parcel_weight || body.parcelWeight || null,
            Boolean(body.is_fragile ?? body.isFragile),
            roomTypeNeeded,
            body.special_notes || body.specialNotes || null,
            body.preferred_time || body.preferredTime || null,
          ]
        );
        inserted = result.rows[0];
        break;
      } catch (err) {
        if (err.code === '23505') continue;
        throw err;
      }
    }
    if (!inserted) throw new Error('Failed to generate unique pickup tracking id');

    await client.query('COMMIT');
    committed = true;

    try {
      const createdAt = new Date().toISOString();
      session = driver.session();
      await session.run(
        `MERGE (c:CustomerHome {address: $pickupAddress, city: $pickupCity})
         CREATE (pr:PickupRequest {
           trackingId: $pickupTrackingId,
           status: 'pending',
           createdAt: $createdAt
         })
         CREATE (c)-[:REQUESTED_PICKUP]->(pr)`,
        { pickupAddress, pickupCity, pickupTrackingId, createdAt }
      );
    } catch (neo4jErr) {
      console.warn('Neo4j pickup create warning:', neo4jErr?.message || String(neo4jErr));
    }

    return res.status(201).json({
      success: true,
      id: inserted.id,
      pickupTrackingId,
      request: inserted,
      message: 'Pickup request created. A rider will be assigned shortly.',
    });
  } catch (err) {
    if (!committed) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        // ignore
      }
    }
    console.error('Create pickup request error', err);
    return res.status(500).json({ message: 'Failed to create pickup request' });
  } finally {
    if (session) await session.close().catch(() => {});
    client.release();
  }
}

async function getAllPickupRequests(req, res) {
  try {
    const rawStatus = req.query.status ? String(req.query.status) : '';
    const status = rawStatus === 'all' ? '' : rawStatus;
    const city = req.query.city ? String(req.query.city) : '';
    const params = [];
    const where = [];
    if (status) {
      params.push(status);
      where.push(`pr.status = $${params.length}`);
    }
    if (city) {
      params.push(city);
      where.push(`LOWER(pr.pickup_city) = LOWER($${params.length})`);
    }

    const result = await pool.query(
      `SELECT pr.*,
              cu.full_name AS customer_name,
              ru.full_name AS rider_name,
              ru.email AS rider_email
       FROM pickup_requests pr
       LEFT JOIN users cu ON cu.id = pr.customer_id
       LEFT JOIN riders r ON r.id = pr.rider_id
       LEFT JOIN users ru ON ru.id = r.user_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY pr.requested_at DESC`,
      params
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('Get pickup requests error', err);
    return res.status(500).json({ message: 'Failed to fetch pickup requests' });
  }
}

async function getMyPickupRequests(req, res) {
  if (req.user?.role !== 'customer') {
    return res.status(403).json({ message: 'Customer access required' });
  }

  try {
    const result = await pool.query(
      `SELECT pr.*, ru.full_name AS rider_name, ru.email AS rider_email
       FROM pickup_requests pr
       LEFT JOIN riders r ON r.id = pr.rider_id
       LEFT JOIN users ru ON ru.id = r.user_id
       WHERE pr.customer_id = $1
       ORDER BY pr.requested_at DESC`,
      [req.user.id]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('Get my pickup requests error', err);
    return res.status(500).json({ message: 'Failed to fetch pickup requests' });
  }
}

async function assignRider(req, res) {
  const pickupId = Number(req.params.id);
  const riderId = Number(req.body?.rider_id || req.body?.riderId);
  if (!Number.isFinite(pickupId) || pickupId <= 0 || !Number.isFinite(riderId) || riderId <= 0) {
    return res.status(400).json({ message: 'Valid pickup id and rider_id are required' });
  }

  const client = await pool.connect();
  let session = null;
  let committed = false;
  try {
    await client.query('BEGIN');
    const riderRes = await client.query(
      `SELECT r.*, u.full_name, u.email
       FROM riders r
       JOIN users u ON u.id = r.user_id
       WHERE r.id = $1
       FOR UPDATE`,
      [riderId]
    );
    if (riderRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Rider not found' });
    }
    const rider = riderRes.rows[0];
    if (rider.current_status !== 'available') {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Rider is not available' });
    }

    const pickupRes = await client.query('SELECT * FROM pickup_requests WHERE id = $1 FOR UPDATE', [pickupId]);
    if (pickupRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Pickup request not found' });
    }
    const pickup = pickupRes.rows[0];
    const previousRiderId = pickup.rider_id ? Number(pickup.rider_id) : null;
    const areaWarning = rider.area_covered && pickup.pickup_city && rider.area_covered.toLowerCase() !== pickup.pickup_city.toLowerCase()
      ? `Rider area (${rider.area_covered}) does not match pickup city (${pickup.pickup_city})`
      : null;

    const updated = await client.query(
      `UPDATE pickup_requests
       SET rider_id = $1,
           status = 'assigned',
           assigned_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [riderId, pickupId]
    );
    await client.query('UPDATE riders SET current_status = $1 WHERE id = $2', ['on_pickup', riderId]);
    if (previousRiderId && previousRiderId !== riderId) {
      const oldActiveRes = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM pickup_requests
         WHERE rider_id = $1
           AND id <> $2
           AND status IN ('assigned','rider_on_way','picked_up')`,
        [previousRiderId, pickupId]
      );
      if ((oldActiveRes.rows[0]?.count || 0) === 0) {
        await client.query('UPDATE riders SET current_status = $1 WHERE id = $2', ['available', previousRiderId]);
      }
    }
    await client.query(
      `INSERT INTO rider_assignments (rider_id, pickup_request_id, status)
       VALUES ($1, $2, 'assigned')`,
      [riderId, pickupId]
    );

    await client.query('COMMIT');
    committed = true;

    try {
      session = driver.session();
      await session.run(
        `MERGE (pr:PickupRequest {trackingId: $trackingId})
         SET pr.status = 'assigned'
         MERGE (r:Rider {licensePlate: $plate})
         SET r.id = $riderId,
             r.name = $riderName,
             r.email = $riderEmail
         CREATE (r)-[:ASSIGNED_TO {assignedAt: datetime()}]->(pr)`,
        {
          trackingId: pickup.pickup_tracking_id,
          plate: `RIDER-${rider.id}`,
          riderId: String(rider.id),
          riderName: rider.full_name,
          riderEmail: rider.email,
        }
      );
    } catch (neo4jErr) {
      console.warn('Neo4j pickup assignment warning:', neo4jErr?.message || String(neo4jErr));
    }

    return res.json({ request: updated.rows[0], warning: areaWarning });
  } catch (err) {
    if (!committed) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        // ignore
      }
    }
    console.error('Assign rider error', err);
    return res.status(500).json({ message: 'Failed to assign rider' });
  } finally {
    if (session) await session.close().catch(() => {});
    client.release();
  }
}

async function updatePickupStatus(req, res) {
  const pickupId = Number(req.params.id);
  const nextStatus = req.body?.status ? String(req.body.status) : '';
  const note = req.body?.note ? String(req.body.note) : '';
  const validStatuses = ['pending', 'assigned', 'rider_on_way', 'picked_up', 'at_warehouse', 'cancelled'];
  if (!Number.isFinite(pickupId) || pickupId <= 0 || !validStatuses.includes(nextStatus)) {
    return res.status(400).json({ message: 'Valid pickup id and status are required' });
  }

  const client = await pool.connect();
  let session = null;
  try {
    await client.query('BEGIN');
    const pickupRes = await client.query('SELECT * FROM pickup_requests WHERE id = $1 FOR UPDATE', [pickupId]);
    if (pickupRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Pickup request not found' });
    }
    const pickup = pickupRes.rows[0];
    const current = pickup.status;
    const role = req.user?.role;

    const staff = isStaffLike(req.user);
    const rider = isRiderLike(req.user);
    const riderOwnId = role === 'rider' ? await getRiderIdForUser(req.user.id) : null;
    if (role === 'rider' && pickup.rider_id !== riderOwnId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'This pickup is not assigned to you' });
    }

    const allowed =
      (current === 'pending' && nextStatus === 'assigned' && staff)
      || (current === 'assigned' && nextStatus === 'rider_on_way' && rider)
      || (current === 'rider_on_way' && nextStatus === 'picked_up' && rider)
      || (current === 'picked_up' && nextStatus === 'at_warehouse' && (rider || staff))
      || (nextStatus === 'cancelled' && staff);

    if (!allowed) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: `Invalid transition ${current} -> ${nextStatus}` });
    }

    const timestampField = {
      assigned: 'assigned_at',
      picked_up: 'picked_up_at',
      at_warehouse: 'arrived_warehouse_at',
    }[nextStatus];

    const fields = ['status = $1'];
    const params = [nextStatus];
    if (timestampField) fields.push(`${timestampField} = NOW()`);
    if (nextStatus === 'cancelled') {
      params.push(note || 'Cancelled');
      fields.push(`cancellation_reason = $${params.length}`);
    }
    params.push(pickupId);

    const updated = await client.query(
      `UPDATE pickup_requests
       SET ${fields.join(', ')}
       WHERE id = $${params.length}
       RETURNING *`,
      params
    );

    if (nextStatus === 'picked_up' || nextStatus === 'at_warehouse' || nextStatus === 'cancelled') {
      if (pickup.rider_id) {
        const activeRes = await client.query(
          `SELECT COUNT(*)::int AS count
           FROM pickup_requests
           WHERE rider_id = $1
             AND id <> $2
             AND status IN ('assigned','rider_on_way','picked_up')`,
          [pickup.rider_id, pickupId]
        );
        if ((activeRes.rows[0]?.count || 0) === 0) {
          await client.query('UPDATE riders SET current_status = $1 WHERE id = $2', ['available', pickup.rider_id]);
        }
      }
    }

    if (nextStatus === 'at_warehouse' && pickup.rider_id) {
      await client.query(
        `UPDATE riders
         SET total_pickups = total_pickups + 1,
             current_status = 'available'
         WHERE id = $1`,
        [pickup.rider_id]
      );
      await client.query(
        `UPDATE rider_assignments
         SET completed_at = NOW(), status = 'completed'
         WHERE pickup_request_id = $1
           AND rider_id = $2`,
        [pickupId, pickup.rider_id]
      );
    }

    session = driver.session();
    await session.run(
      `MERGE (pr:PickupRequest {trackingId: $trackingId})
       SET pr.status = $status
       CREATE (event:PickupStatusEvent {status: $status, note: $note, timestamp: datetime()})
       CREATE (pr)-[:STATUS_CHANGED]->(event)`,
      { trackingId: pickup.pickup_tracking_id, status: nextStatus, note }
    );
    if (nextStatus === 'at_warehouse') {
      await session.run(
        `MERGE (pr:PickupRequest {trackingId: $trackingId})
         MERGE (wh:Warehouse {name: 'ShipTrack Warehouse'})
         CREATE (pr)-[:ARRIVED_AT_WAREHOUSE {timestamp: datetime()}]->(wh)`,
        { trackingId: pickup.pickup_tracking_id }
      );
    }

    await client.query('COMMIT');
    return res.json(updated.rows[0]);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // ignore
    }
    console.error('Update pickup status error', err);
    return res.status(500).json({ message: 'Failed to update pickup status' });
  } finally {
    if (session) await session.close().catch(() => {});
    client.release();
  }
}

async function getPickupByTrackingId(req, res) {
  try {
    const result = await pool.query(
      `SELECT pickup_tracking_id, sender_name, pickup_city, receiver_name,
              receiver_city, status, requested_at, assigned_at, picked_up_at,
              arrived_warehouse_at, preferred_time
       FROM pickup_requests
       WHERE pickup_tracking_id = $1`,
      [req.params.tracking_id]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Pickup request not found' });
    const row = result.rows[0];
    const timeline = [
      { status: 'pending', label: 'Pickup requested', timestamp: row.requested_at },
      row.assigned_at ? { status: 'assigned', label: 'Rider assigned', timestamp: row.assigned_at } : null,
      row.picked_up_at ? { status: 'picked_up', label: 'Parcel picked up', timestamp: row.picked_up_at } : null,
      row.arrived_warehouse_at ? { status: 'at_warehouse', label: 'Arrived at warehouse', timestamp: row.arrived_warehouse_at } : null,
    ].filter(Boolean);
    return res.json({
      trackingId: row.pickup_tracking_id,
      status: row.status,
      pickupCity: row.pickup_city,
      receiverCity: row.receiver_city,
      senderName: row.sender_name,
      receiverName: row.receiver_name,
      preferredTime: row.preferred_time,
      timeline,
    });
  } catch (err) {
    console.error('Track pickup error', err);
    return res.status(500).json({ message: 'Failed to track pickup request' });
  }
}

async function cancelPickupRequest(req, res) {
  const pickupId = Number(req.params.id);
  const reason = req.body?.reason ? String(req.body.reason) : 'Cancelled';
  if (!Number.isFinite(pickupId) || pickupId <= 0) {
    return res.status(400).json({ message: 'Invalid pickup id' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pickupRes = await client.query('SELECT * FROM pickup_requests WHERE id = $1 FOR UPDATE', [pickupId]);
    if (pickupRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Pickup request not found' });
    }
    const pickup = pickupRes.rows[0];
    if (!['pending', 'assigned'].includes(pickup.status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Pickup request can no longer be cancelled' });
    }
    if (req.user?.role === 'customer' && pickup.customer_id !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Cannot cancel another customer pickup request' });
    }
    if (!['customer', 'staff', 'admin'].includes(req.user?.role)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Not allowed to cancel pickup request' });
    }

    const updated = await client.query(
      `UPDATE pickup_requests
       SET status = 'cancelled',
           cancellation_reason = $1
       WHERE id = $2
       RETURNING *`,
      [reason, pickupId]
    );
    if (pickup.rider_id) {
      await client.query('UPDATE riders SET current_status = $1 WHERE id = $2', ['available', pickup.rider_id]);
    }

    await client.query('COMMIT');
    return res.json(updated.rows[0]);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // ignore
    }
    console.error('Cancel pickup error', err);
    return res.status(500).json({ message: 'Failed to cancel pickup request' });
  } finally {
    client.release();
  }
}

module.exports = {
  createPickupRequest,
  getAllPickupRequests,
  getMyPickupRequests,
  assignRider,
  updatePickupStatus,
  getPickupByTrackingId,
  cancelPickupRequest,
};
