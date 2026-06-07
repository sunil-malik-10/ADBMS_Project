const pool = require('../config/postgres');

const toInt = (val) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const toPercent = (current, capacity) => {
  const cap = Number(capacity);
  const cur = Number(current);
  if (!Number.isFinite(cap) || cap <= 0) return 0;
  if (!Number.isFinite(cur) || cur < 0) return 0;
  return (cur / cap) * 100;
};

// GET /api/warehouse/rooms
const getAllRooms = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT rooms.*, warehouses.name as warehouse_name
       FROM rooms
       JOIN warehouses ON rooms.warehouse_id = warehouses.id`
    );

    const rooms = result.rows.map((room) => ({
      ...room,
      percentage_full: toPercent(room.current_count, room.capacity),
    }));

    return res.json(rooms);
  } catch (err) {
    console.error('Warehouse rooms error', err);
    return res.status(500).json({ message: 'Failed to fetch rooms' });
  }
};

// GET /api/warehouse
const getWarehouses = async (req, res) => {
  try {
    const [warehousesRes, roomsRes] = await Promise.all([
      pool.query('SELECT * FROM warehouses ORDER BY name ASC'),
      pool.query(
        `SELECT rooms.*, warehouses.name as warehouse_name, warehouses.city as warehouse_city
         FROM rooms
         JOIN warehouses ON rooms.warehouse_id = warehouses.id
         ORDER BY warehouses.name ASC, rooms.room_code ASC`
      ),
    ]);

    const rooms = roomsRes.rows.map((room) => ({
      ...room,
      percentage_full: toPercent(room.current_count, room.capacity),
    }));

    return res.json({ warehouses: warehousesRes.rows, rooms });
  } catch (err) {
    console.error('Warehouse list error', err);
    return res.status(500).json({ message: 'Failed to fetch warehouses' });
  }
};

// GET /api/warehouse/dashboard
const getDashboardStats = async (req, res) => {
  try {
    const parcelsTodayRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM parcels
       WHERE created_at::date = CURRENT_DATE`
    );

    const trucksTodayRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM trucks
       WHERE arrival_time::date = CURRENT_DATE`
    );

    const availableRoomsRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM rooms
       WHERE current_count < capacity`
    );

    const deliveredTodayRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM parcels
       WHERE status = 'delivered'
         AND COALESCE(updated_at, created_at)::date = CURRENT_DATE`
    );

    const pendingPickupsRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM pickup_requests
       WHERE status = 'pending'`
    );

    const myProcessedParcelsRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM parcels
       WHERE (created_by = $1 OR updated_by = $1)
         AND COALESCE(updated_at, created_at)::date = CURRENT_DATE`,
      [req.user?.id || 0]
    );

    return res.json({
      totalParcelsToday: toInt(parcelsTodayRes.rows[0]?.count),
      trucksToday: toInt(trucksTodayRes.rows[0]?.count),
      availableRooms: toInt(availableRoomsRes.rows[0]?.count),
      deliveredToday: toInt(deliveredTodayRes.rows[0]?.count),
      pendingPickups: toInt(pendingPickupsRes.rows[0]?.count),
      myProcessedParcels: toInt(myProcessedParcelsRes.rows[0]?.count),
    });
  } catch (err) {
    console.error('Warehouse dashboard error', err);
    return res.status(500).json({ message: 'Failed to fetch dashboard stats' });
  }
};

// POST /api/warehouse
const addWarehouse = async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const city = String(body.city || '').trim();
    if (!name || !city) {
      return res.status(400).json({ message: 'name and city are required' });
    }

    const created = await pool.query(
      `INSERT INTO warehouses (name, city)
       VALUES ($1, $2)
       RETURNING *`,
      [name, city]
    );

    return res.status(201).json(created.rows[0]);
  } catch (err) {
    console.error('Add warehouse error', err);
    return res.status(500).json({ message: 'Failed to add warehouse' });
  }
};

// POST /api/warehouse/rooms
const addRoom = async (req, res) => {
  try {
    const body = req.body || {};
    const warehouse_id = Number(body.warehouse_id);
    const room_code = String(body.room_code || '').trim();
    const room_type = String(body.room_type || '').trim();
    const capacity = Number(body.capacity);

    const allowedTypes = new Set(['normal', 'fragile', 'cold', 'oversized']);
    if (!Number.isFinite(warehouse_id) || warehouse_id <= 0) {
      return res.status(400).json({ message: 'warehouse_id must be a valid number' });
    }
    if (!room_code) {
      return res.status(400).json({ message: 'room_code is required' });
    }
    if (!allowedTypes.has(room_type)) {
      return res.status(400).json({ message: 'Invalid room_type' });
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      return res.status(400).json({ message: 'capacity must be a positive number' });
    }

    const created = await pool.query(
      `INSERT INTO rooms (warehouse_id, room_code, room_type, capacity, current_count, maintenance)
       VALUES ($1, $2, $3, $4, 0, FALSE)
       RETURNING *`,
      [warehouse_id, room_code, room_type, capacity]
    );

    return res.status(201).json(created.rows[0]);
  } catch (err) {
    console.error('Add room error', err);
    return res.status(500).json({ message: 'Failed to add room' });
  }
};

// PATCH /api/warehouse/rooms/:id
const updateRoom = async (req, res) => {
  const { id } = req.params;
  const roomId = Number(id);
  if (!Number.isFinite(roomId) || roomId <= 0) {
    return res.status(400).json({ message: 'Invalid room id' });
  }

  try {
    const body = req.body || {};
    const updates = {};
    if (typeof body.capacity !== 'undefined') updates.capacity = Number(body.capacity);
    if (typeof body.room_type !== 'undefined') updates.room_type = String(body.room_type).trim();
    if (typeof body.maintenance !== 'undefined') updates.maintenance = Boolean(body.maintenance);

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No updatable fields provided' });
    }

    if (typeof updates.capacity !== 'undefined') {
      if (!Number.isFinite(updates.capacity) || updates.capacity <= 0) {
        return res.status(400).json({ message: 'capacity must be a positive number' });
      }
    }

    if (typeof updates.room_type !== 'undefined') {
      const allowedTypes = new Set(['normal', 'fragile', 'cold', 'oversized']);
      if (!allowedTypes.has(updates.room_type)) {
        return res.status(400).json({ message: 'Invalid room_type' });
      }
    }

    const sets = [];
    const params = [];
    const add = (key, value) => {
      params.push(value);
      sets.push(`${key} = $${params.length}`);
    };

    if (typeof updates.capacity !== 'undefined') add('capacity', updates.capacity);
    if (typeof updates.room_type !== 'undefined') add('room_type', updates.room_type);
    if (typeof updates.maintenance !== 'undefined') add('maintenance', updates.maintenance);

    params.push(roomId);

    const updated = await pool.query(
      `UPDATE rooms
       SET ${sets.join(', ')}
       WHERE id = $${params.length}
       RETURNING *`,
      params
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ message: 'Room not found' });
    }

    return res.json(updated.rows[0]);
  } catch (err) {
    console.error('Update room error', err);
    return res.status(500).json({ message: 'Failed to update room' });
  }
};

// DELETE /api/warehouse/rooms/:id
const deleteRoom = async (req, res) => {
  try {
    const roomId = Number(req.params.id);
    if (!Number.isFinite(roomId) || roomId <= 0) {
      return res.status(400).json({ message: 'Invalid room id' });
    }

    const roomRes = await pool.query('SELECT id, current_count FROM rooms WHERE id = $1', [roomId]);
    if (roomRes.rows.length === 0) {
      return res.status(404).json({ message: 'Room not found' });
    }

    if (Number(roomRes.rows[0].current_count) > 0) {
      return res.status(400).json({ message: 'Cannot delete room: parcels are inside' });
    }

    await pool.query('DELETE FROM rooms WHERE id = $1', [roomId]);
    return res.json({ success: true, message: 'Room deleted successfully' });
  } catch (err) {
    console.error('Delete room error', err);
    return res.status(500).json({ message: 'Failed to delete room' });
  }
};

module.exports = {
  getWarehouses,
  getAllRooms,
  getDashboardStats,
  addWarehouse,
  addRoom,
  updateRoom,
  deleteRoom,
};
