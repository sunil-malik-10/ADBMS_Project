const pool = require('../config/postgres');
const ParcelDetail = require('../models/ParcelDetail');
const { getSession } = require('../config/neo4j');
const bcrypt = require('bcryptjs');

const pushUniqueStop = (journey, item) => {
  const key = `${item.type}::${item.stop}`;
  if (!journey.__seen) journey.__seen = new Set();
  if (journey.__seen.has(key)) return;
  journey.__seen.add(key);
  journey.push(item);
};

async function legacyGetMyParcels(req, res) {
  try {
    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const pgRes = await pool.query(
      `SELECT
         p.id,
         p.tracking_id,
         p.status,
         p.created_at,
         p.updated_at,
         r.id AS room_id,
         r.room_code,
         r.room_type,
         w.id AS warehouse_id,
         w.name AS warehouse_name,
         w.city AS warehouse_city,
         t.id AS truck_id,
         t.license_plate,
         t.driver_name
       FROM parcels p
       LEFT JOIN rooms r ON p.room_id = r.id
       LEFT JOIN warehouses w ON r.warehouse_id = w.id
       LEFT JOIN trucks t ON p.truck_id = t.id
       WHERE p.customer_id = $1
       ORDER BY COALESCE(p.updated_at, p.created_at) DESC`,
      [userId]
    );

    const rows = pgRes.rows;
    const trackingIds = rows.map((r) => r.tracking_id);

    const mongoDocs = trackingIds.length
      ? await ParcelDetail.find({ trackingId: { $in: trackingIds } }).lean()
      : [];
    const mongoById = new Map(mongoDocs.map((d) => [d.trackingId, d]));

    const parcels = rows.map((r) => {
      const m = mongoById.get(r.tracking_id);
      return {
        tracking_id: r.tracking_id,
        status: r.status,
        created_at: r.created_at,
        updated_at: r.updated_at,
        room: r.room_id ? { id: r.room_id, code: r.room_code, type: r.room_type } : null,
        warehouse: r.warehouse_id ? { id: r.warehouse_id, name: r.warehouse_name, city: r.warehouse_city } : null,
        truck: r.truck_id ? { id: r.truck_id, license_plate: r.license_plate, driver_name: r.driver_name } : null,
        details: m || null,
      };
    });

    return res.json({ parcels });
  } catch (err) {
    console.error('Customer getMyParcels error', err);
    return res.status(500).json({ message: 'Failed to fetch parcels' });
  }
}

async function legacyGetMyParcelDetail(req, res) {
  const trackingId = req.params.tracking_id;
  try {
    const userId = Number(req.user?.id);
    if (!trackingId) return res.status(400).json({ message: 'tracking_id is required' });
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const pgRes = await pool.query(
      `SELECT
         p.id,
         p.tracking_id,
         p.status,
         p.created_at,
         p.updated_at,
         p.customer_id,
         r.id AS room_id,
         r.room_code,
         r.room_type,
         w.id AS warehouse_id,
         w.name AS warehouse_name,
         w.city AS warehouse_city,
         t.id AS truck_id,
         t.license_plate,
         t.driver_name
       FROM parcels p
       LEFT JOIN rooms r ON p.room_id = r.id
       LEFT JOIN warehouses w ON r.warehouse_id = w.id
       LEFT JOIN trucks t ON p.truck_id = t.id
       WHERE p.tracking_id = $1
       LIMIT 1`,
      [trackingId]
    );

    if (pgRes.rows.length === 0) return res.status(404).json({ message: 'Parcel not found' });

    const row = pgRes.rows[0];
    if (Number(row.customer_id) !== userId) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    const mongoDoc = await ParcelDetail.findOne({ trackingId }).lean();

    let journey = [];
    const session = getSession();
    try {
      const cypher = `
        MATCH (p:Parcel)
        WHERE p.trackingId = $trackingId OR p.tracking_id = $trackingId
        OPTIONAL MATCH (p)-[:ORIGINATED_IN|FROM]->(origin:City)
        OPTIONAL MATCH (p)-[:CURRENTLY_IN|STORED_IN]->(room:Room)
        OPTIONAL MATCH (room)-[:IN_WAREHOUSE]->(wh:Warehouse)
        OPTIONAL MATCH (p)-[:TRANSPORTED_BY]->(truck:Truck)
        OPTIONAL MATCH (p)-[:DESTINED_FOR|TO]->(dest:City)
        RETURN origin, wh, room, truck, dest
        LIMIT 1
      `;

      const result = await session.run(cypher, { trackingId });
      const rec = result.records[0];

      const updatesResult = await session.run(
        `
          MATCH (p:Parcel)
          WHERE p.trackingId = $trackingId OR p.tracking_id = $trackingId
          OPTIONAL MATCH (p)-[:HAD_STATUS_UPDATE]->(e:StatusUpdate)-[:OCCURRED_AT]->(loc)
          WITH e, loc
          ORDER BY e.timestamp
          RETURN e.status AS status, e.timestamp AS timestamp, loc.name AS location, loc.type AS locationType
        `,
        { trackingId }
      );

      const statusUpdates = updatesResult.records
        .map((r) => ({
          status: r.get('status'),
          timestamp: r.get('timestamp') ? String(r.get('timestamp')) : null,
          location: r.get('location'),
          locationType: r.get('locationType'),
        }))
        .filter((e) => e.status && e.location);

      const eventsResult = await session.run(
        `
          MATCH (p:Parcel)
          WHERE p.trackingId = $trackingId OR p.tracking_id = $trackingId
          OPTIONAL MATCH (p)-[:STATUS_CHANGED]->(e:StatusEvent)
          WITH e
          ORDER BY e.timestamp
          RETURN e.status AS status, e.timestamp AS timestamp, e.note AS note
        `,
        { trackingId }
      );

      const statusEvents = eventsResult.records
        .map((r) => ({
          status: r.get('status'),
          timestamp: r.get('timestamp') ? String(r.get('timestamp')) : null,
          note: r.get('note') ? String(r.get('note')) : '',
        }))
        .filter((e) => e.status);

      const senderCity = mongoDoc?.senderCity || rec?.get('origin')?.properties?.name;
      const receiverCity = mongoDoc?.receiverCity || rec?.get('dest')?.properties?.name;

      if (senderCity) pushUniqueStop(journey, { stop: senderCity, type: 'city', event: 'Shipped from' });

      if (statusUpdates.length > 0) {
        statusUpdates.forEach((e) => {
          const t = e.locationType ? String(e.locationType) : 'location';
          pushUniqueStop(journey, {
            stop: String(e.location),
            type: t,
            event: `Status: ${String(e.status)}`,
          });
        });
      } else if (statusEvents.length > 0) {
        statusEvents.forEach((e) => {
          pushUniqueStop(journey, {
            stop: `Status ${String(e.status)}`,
            type: 'status',
            event: `Status: ${String(e.status)}`,
          });
        });
      }

      const whNode = rec?.get('wh');
      if (whNode?.properties?.name) {
        pushUniqueStop(journey, { stop: String(whNode.properties.name), type: 'warehouse', event: 'Received at' });
      }

      const roomNode = rec?.get('room');
      if (roomNode?.properties) {
        const code = roomNode.properties.code || roomNode.properties.room_code;
        if (code) pushUniqueStop(journey, { stop: `Room ${String(code)}`, type: 'room', event: 'Stored in' });
      }

      const truckNode = rec?.get('truck');
      if (truckNode?.properties) {
        const plate = truckNode.properties.licensePlate || truckNode.properties.license_plate || truckNode.properties.plate;
        if (plate) pushUniqueStop(journey, { stop: `Truck ${String(plate)}`, type: 'truck', event: 'Loaded on' });
      }

      if (receiverCity) pushUniqueStop(journey, { stop: receiverCity, type: 'city', event: 'Arrived at' });
      if (mongoDoc?.receiverName && mongoDoc?.receiverCity) {
        pushUniqueStop(journey, {
          stop: `${mongoDoc.receiverName}, ${mongoDoc.receiverCity}`,
          type: 'customer',
          event: 'Delivered to',
        });
      }
    } catch (err) {
      console.error('Customer Neo4j journey error', err);
      journey = [];
    } finally {
      await session.close();
    }

    if (journey.__seen) delete journey.__seen;

    const parcel = {
      tracking_id: row.tracking_id,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      room: row.room_id ? { id: row.room_id, code: row.room_code, type: row.room_type } : null,
      warehouse: row.warehouse_id ? { id: row.warehouse_id, name: row.warehouse_name, city: row.warehouse_city } : null,
      truck: row.truck_id ? { id: row.truck_id, license_plate: row.license_plate, driver_name: row.driver_name } : null,
      details: mongoDoc || null,
      journey,
    };

    return res.json({ parcel });
  } catch (err) {
    console.error('Customer getMyParcelDetail error', err);
    return res.status(500).json({ message: 'Failed to fetch parcel details' });
  }
}

async function legacyGetMyDashboard(req, res) {
  try {
    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const [userRes, totalRes, inTransitRes, deliveredRes, recentRes, pickupsRes] = await Promise.all([
      pool.query('SELECT full_name FROM users WHERE id = $1', [userId]),
      pool.query('SELECT COUNT(*)::int AS count FROM parcels WHERE customer_id = $1', [userId]),
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM parcels
         WHERE customer_id = $1
           AND status = 'in_transit'`,
        [userId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM parcels
         WHERE customer_id = $1
           AND status = 'delivered'`,
        [userId]
      ),
      pool.query(
        `SELECT tracking_id, status, created_at, updated_at
         FROM parcels
         WHERE customer_id = $1
         ORDER BY COALESCE(updated_at, created_at) DESC
         LIMIT 3`,
        [userId]
      ),
      pool.query(
        `SELECT pickup_tracking_id, status, pickup_city, receiver_city, requested_at
         FROM pickup_requests
         WHERE customer_id = $1
         ORDER BY requested_at DESC
         LIMIT 3`,
        [userId]
      ),
    ]);

    const dashboard = {
      totalMyParcels: totalRes.rows[0]?.count ?? 0,
      inTransit: inTransitRes.rows[0]?.count ?? 0,
      delivered: deliveredRes.rows[0]?.count ?? 0,
      recentParcels: recentRes.rows,
      myPickupRequests: pickupsRes.rows,
      welcomeName: userRes.rows[0]?.full_name || req.user?.full_name || 'Customer',
    };

    return res.json({ dashboard });
  } catch (err) {
    console.error('Customer getMyDashboard error', err);
    return res.status(500).json({ message: 'Failed to load dashboard' });
  }
}

async function updateMyProfile(req, res) {
  try {
    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const body = req.body || {};
    const updates = {};

    if (typeof body.full_name !== 'undefined') updates.full_name = String(body.full_name).trim();
    if (typeof body.fullName !== 'undefined') updates.full_name = String(body.fullName).trim();

    if (typeof body.phone !== 'undefined') updates.phone = body.phone == null ? null : String(body.phone).trim();

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No updatable fields provided' });
    }

    if (typeof updates.full_name !== 'undefined' && !updates.full_name) {
      return res.status(400).json({ message: 'full_name cannot be empty' });
    }

    const sets = [];
    const params = [];
    const add = (key, value) => {
      params.push(value);
      sets.push(`${key} = $${params.length}`);
    };

    if (typeof updates.full_name !== 'undefined') add('full_name', updates.full_name);
    if (typeof updates.phone !== 'undefined') add('phone', updates.phone);

    params.push(userId);

    const result = await pool.query(
      `UPDATE users
       SET ${sets.join(', ')}
       WHERE id = $${params.length}
       RETURNING id, full_name, email, role, phone, created_at, is_active`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('Customer updateMyProfile error', err);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
}

async function changePassword(req, res) {
  try {
    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const body = req.body || {};
    const currentPassword = body.currentPassword;
    const newPassword = body.newPassword;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'currentPassword and newPassword are required' });
    }

    const userRes = await pool.query('SELECT id, password_hash FROM users WHERE id = $1', [userId]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const ok = await bcrypt.compare(String(currentPassword), userRes.rows[0].password_hash);
    if (!ok) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    const newHash = await bcrypt.hash(String(newPassword), 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, userId]);

    return res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) {
    console.error('Customer changePassword error', err);
    return res.status(500).json({ message: 'Failed to change password' });
  }
}

async function getMyDashboard(req, res) {
  try {
    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const [userResult, statsResult, recentParcels, recentPickups] = await Promise.all([
      pool.query('SELECT full_name FROM users WHERE id = $1', [userId]),
      pool.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE status = 'in_transit')::int AS in_transit,
           COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered
         FROM parcels
         WHERE customer_id = $1`,
        [userId]
      ),
      pool.query(
        `SELECT p.tracking_id, p.status, p.created_at, p.updated_at,
                p.sender_city, p.receiver_city,
                r.room_code, t.license_plate
         FROM parcels p
         LEFT JOIN rooms r ON r.id = p.room_id
         LEFT JOIN trucks t ON t.id = p.truck_id
         WHERE p.customer_id = $1
         ORDER BY COALESCE(p.updated_at, p.created_at) DESC
         LIMIT 3`,
        [userId]
      ),
      pool.query(
        `SELECT pickup_tracking_id, status, pickup_city, receiver_city, requested_at
         FROM pickup_requests
         WHERE customer_id = $1
         ORDER BY requested_at DESC
         LIMIT 3`,
        [userId]
      ),
    ]);

    const fullName = userResult.rows[0]?.full_name || req.user?.full_name || 'Customer';
    const stats = statsResult.rows[0] || { total: 0, in_transit: 0, delivered: 0 };

    return res.json({
      welcomeName: fullName,
      totalMyParcels: stats.total,
      inTransit: stats.in_transit,
      delivered: stats.delivered,
      recentParcels: recentParcels.rows,
      myPickupRequests: recentPickups.rows,
    });

  } catch (error) {
    console.error('Customer dashboard error:', error);
    return res.status(500).json({
      error: 'Failed to load dashboard'
    });
  }
}

async function getMyParcels(req, res) {
  try {
    const userId = req.user.id;

    const parcels = await pool.query(
      'SELECT p.tracking_id, p.status, ' +
      'p.created_at, p.receiver_name, ' +
      'p.receiver_city, p.sender_name, ' +
      'p.sender_city, p.receiver_phone, ' +
      'r.room_code, r.room_type, ' +
      't.license_plate, t.driver_name, ' +
      'w.name as warehouse_name ' +
      'FROM parcels p ' +
      'LEFT JOIN rooms r ON r.id = p.room_id ' +
      'LEFT JOIN trucks t ON t.id = p.truck_id ' +
      'LEFT JOIN warehouses w ' +
      '  ON w.id = r.warehouse_id ' +
      'WHERE p.customer_id = $1 ' +
      'ORDER BY p.created_at DESC',
      [userId]
    );

    const enriched = await Promise.all(
      parcels.rows.map(async (parcel) => {
        try {
          const detail = await ParcelDetail.findOne({
            trackingId: parcel.tracking_id
          });
          return {
            ...parcel,
            weightKg: detail?.weightKg || null,
            isFragile: detail?.isFragile || false,
            specialNotes: detail?.specialNotes || '',
            deliveryAttempts: detail?.deliveryAttempts || []
          };
        } catch(e) {
          return parcel;
        }
      })
    );

    return res.json({
      parcels: enriched,
      total: enriched.length
    });

  } catch (error) {
    console.error('getMyParcels error:', error);
    return res.status(500).json({
      error: 'Failed to load parcels'
    });
  }
}

async function getMyParcelDetail(req, res) {
  try {
    const userId = req.user.id;
    const { tracking_id } = req.params;

    const parcel = await pool.query(
      'SELECT p.*, r.room_code, r.room_type, ' +
      't.license_plate, t.driver_name, ' +
      'w.name as warehouse_name, w.city as wh_city ' +
      'FROM parcels p ' +
      'LEFT JOIN rooms r ON r.id = p.room_id ' +
      'LEFT JOIN trucks t ON t.id = p.truck_id ' +
      'LEFT JOIN warehouses w ' +
      '  ON w.id = r.warehouse_id ' +
      'WHERE p.tracking_id = $1 ' +
      'AND p.customer_id = $2',
      [tracking_id, userId]
    );

    if (parcel.rows.length === 0) {
      const exists = await pool.query(
        'SELECT id FROM parcels ' +
        'WHERE tracking_id = $1',
        [tracking_id]
      );
      if (exists.rows.length > 0) {
        return res.status(403).json({
          error: 'This parcel is not linked to your account. Use public tracking to view it.'
        });
      }
      return res.status(404).json({
        error: 'Parcel not found'
      });
    }

    const detail = await ParcelDetail.findOne({
      trackingId: tracking_id
    });

    const session = getSession();
    let journey = [];
    try {
      const result = await session.run(
        'MATCH (p:Parcel {trackingId: $tid}) ' +
        'OPTIONAL MATCH (origin:City)-[:ORIGIN_OF]->(p) ' +
        'OPTIONAL MATCH (p)-[:DESTINATION]->(dest:City) ' +
        'OPTIONAL MATCH (p)-[:STORED_IN]->(r:Room) ' +
        'OPTIONAL MATCH (r)-[:PART_OF]->(w:Warehouse) ' +
        'OPTIONAL MATCH (t:Truck)-[:CARRYING]->(p) ' +
        'RETURN origin.name as origin, ' +
        'dest.name as destination, ' +
        'r.code as room, ' +
        'w.name as warehouse, ' +
        't.licensePlate as truck',
        { tid: tracking_id }
      );
      if (result.records.length > 0) {
        const rec = result.records[0];
        if (rec.get('origin')) {
          journey.push({ stop: rec.get('origin'), type: 'city', event: 'Shipped from' });
        }
        if (rec.get('warehouse')) {
          journey.push({ stop: rec.get('warehouse'), type: 'warehouse', event: 'Received at warehouse' });
        }
        if (rec.get('room')) {
          journey.push({ stop: rec.get('room'), type: 'room', event: 'Stored in room' });
        }
        if (rec.get('truck')) {
          journey.push({ stop: rec.get('truck'), type: 'truck', event: 'Loaded on truck' });
        }
        if (rec.get('destination') && parcel.rows[0].status === 'delivered') {
          journey.push({ stop: rec.get('destination'), type: 'city', event: 'Delivered to' });
        }
      }
    } catch(e) {
      console.error('Neo4j journey error:', e.message);
    } finally {
      await session.close();
    }

    return res.json({
      postgresData: parcel.rows[0],
      mongoData: detail || {},
      journey,
      deliveryAttempts: detail?.deliveryAttempts || [],
      parcel: {
        ...parcel.rows[0],
        journey,
        details: detail || {}
      }
    });

  } catch (error) {
    console.error('getMyParcelDetail error:', error);
    return res.status(500).json({
      error: 'Failed to load parcel detail'
    });
  }
}

module.exports = {
  getMyParcels,
  getMyParcelDetail,
  getMyDashboard,
  updateMyProfile,
  changePassword,
};
