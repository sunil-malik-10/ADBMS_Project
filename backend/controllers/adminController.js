const pool = require('../config/postgres');

const toInt = (val, fallback = 0) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

async function getDashboardStats(req, res) {
  try {
    const [usersRes, parcelsRes, trucksRes, warehousesRes, activePickupsRes, pendingPickupsRes, availableRidersRes, myProcessedTodayRes] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM users'),
      pool.query('SELECT COUNT(*)::int AS count FROM parcels'),
      pool.query('SELECT COUNT(*)::int AS count FROM trucks'),
      pool.query('SELECT COUNT(*)::int AS count FROM warehouses'),
      pool.query(`SELECT COUNT(*)::int AS count FROM pickup_requests WHERE status IN ('pending','assigned','rider_on_way')`),
      pool.query(`SELECT COUNT(*)::int AS count FROM pickup_requests WHERE status = 'pending'`),
      pool.query(`SELECT COUNT(*)::int AS count FROM riders WHERE current_status = 'available'`),
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM parcels
         WHERE (created_by = $1 OR updated_by = $1)
           AND COALESCE(updated_at, created_at)::date = CURRENT_DATE`,
        [req.user?.id || 0]
      ),
    ]);

    const parcelsByStatusRes = await pool.query(
      `SELECT status, COUNT(*)::int AS count
       FROM parcels
       GROUP BY status
       ORDER BY status`
    );

    const parcelsInTodayRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM parcels
       WHERE created_at::date = CURRENT_DATE`
    );

    const parcelsDeliveredTodayRes = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM parcels
       WHERE status = 'delivered'
         AND COALESCE(updated_at, created_at)::date = CURRENT_DATE`
    );

    const occupancyRes = await pool.query(
      `SELECT
         COALESCE(SUM(capacity), 0)::int AS total_capacity,
         COALESCE(SUM(current_count), 0)::int AS used
       FROM rooms`
    );

    const busiestRoomsRes = await pool.query(
      `SELECT
         r.id,
         r.room_code,
         r.room_type,
         r.capacity,
         r.current_count,
         w.id AS warehouse_id,
         w.name AS warehouse_name,
         w.city AS warehouse_city
       FROM rooms r
       JOIN warehouses w ON r.warehouse_id = w.id
       ORDER BY r.current_count DESC, r.capacity DESC
       LIMIT 5`
    );

    const recentActivitiesRes = await pool.query(
      `SELECT
         p.tracking_id,
         p.status,
         p.created_at,
         p.updated_at,
         r.room_code,
         t.license_plate AS truck_id
       FROM parcels p
       LEFT JOIN rooms r ON p.room_id = r.id
       LEFT JOIN trucks t ON p.truck_id = t.id
       ORDER BY COALESCE(p.updated_at, p.created_at) DESC
       LIMIT 10`
    );

    const activities = recentActivitiesRes.rows.map((r) => {
      const createdAt = r.created_at ? new Date(r.created_at) : null;
      const updatedAt = r.updated_at ? new Date(r.updated_at) : null;
      const isUpdate = createdAt && updatedAt ? updatedAt.getTime() - createdAt.getTime() > 1000 : false;
      return {
        tracking_id: r.tracking_id,
        status: r.status,
        room_code: r.room_code,
        truck_id: r.truck_id,
        action: isUpdate ? 'updated' : 'created',
        at: r.updated_at || r.created_at,
      };
    });

    const parcelsByStatus = {};
    parcelsByStatusRes.rows.forEach((row) => {
      parcelsByStatus[row.status] = row.count;
    });

    return res.json({
      totalParcels: parcelsRes.rows[0].count,
      activeTrucks: trucksRes.rows[0].count,
      availableRooms: Math.max(0, toInt(occupancyRes.rows[0].total_capacity) - toInt(occupancyRes.rows[0].used)),
      deliveredToday: parcelsDeliveredTodayRes.rows[0].count,
      totals: {
        users: usersRes.rows[0].count,
        parcels: parcelsRes.rows[0].count,
        trucks: trucksRes.rows[0].count,
        warehouses: warehousesRes.rows[0].count,
        activePickups: activePickupsRes.rows[0].count,
        pendingPickups: pendingPickupsRes.rows[0].count,
        availableRiders: availableRidersRes.rows[0].count,
      },
      pickups: {
        active: activePickupsRes.rows[0].count,
        pending: pendingPickupsRes.rows[0].count,
      },
      riders: {
        available: availableRidersRes.rows[0].count,
      },
      parcelsByStatus,
      today: {
        parcelsIn: parcelsInTodayRes.rows[0].count,
        parcelsDelivered: parcelsDeliveredTodayRes.rows[0].count,
        myProcessedParcels: myProcessedTodayRes.rows[0].count,
      },
      roomOccupancy: {
        totalCapacity: occupancyRes.rows[0].total_capacity,
        used: occupancyRes.rows[0].used,
      },
      topBusiestRooms: busiestRoomsRes.rows,
      recentActivities: activities,
    });
  } catch (err) {
    console.error('Admin dashboard error', err);
    return res.status(500).json({ message: 'Failed to load dashboard stats' });
  }
}

async function getAnalytics(req, res) {
  try {
    const period = String(req.query.period || '7days');
    const days = period === '30days' ? 30 : 7;

    const seriesRes = await pool.query(
      `WITH days AS (
         SELECT generate_series(
           CURRENT_DATE - ($1::int - 1) * INTERVAL '1 day',
           CURRENT_DATE,
           INTERVAL '1 day'
         )::date AS d
       ),
       added AS (
         SELECT created_at::date AS d, COUNT(*)::int AS c
         FROM parcels
         WHERE created_at::date >= CURRENT_DATE - ($1::int - 1)
         GROUP BY created_at::date
       ),
       delivered AS (
         SELECT COALESCE(updated_at, created_at)::date AS d, COUNT(*)::int AS c
         FROM parcels
         WHERE status = 'delivered'
           AND COALESCE(updated_at, created_at)::date >= CURRENT_DATE - ($1::int - 1)
         GROUP BY COALESCE(updated_at, created_at)::date
       )
       SELECT
         days.d AS date,
         COALESCE(added.c, 0)::int AS parcels_added,
         COALESCE(delivered.c, 0)::int AS delivered
       FROM days
       LEFT JOIN added ON added.d = days.d
       LEFT JOIN delivered ON delivered.d = days.d
       ORDER BY days.d ASC`,
      [days]
    );

    const dates = seriesRes.rows.map((r) => String(r.date));
    const parcelsAdded = seriesRes.rows.map((r) => toInt(r.parcels_added));
    const delivered = seriesRes.rows.map((r) => toInt(r.delivered));

    return res.json({ dates, parcelsAdded, delivered });
  } catch (err) {
    console.error('Admin analytics error', err);
    return res.status(500).json({ message: 'Failed to load analytics' });
  }
}

async function getAllUsers(req, res) {
  try {
    const role = req.query.role ? String(req.query.role).trim() : null;
    const params = [];
    let where = '';
    if (role) {
      params.push(role);
      where = `WHERE role = $1`;
    }

    const result = await pool.query(
      `SELECT id, full_name, email, role, phone, created_at, is_active
       FROM users
       ${where}
       ORDER BY created_at DESC`,
      params
    );

    return res.json({ users: result.rows });
  } catch (err) {
    console.error('Get users error', err);
    return res.status(500).json({ message: 'Failed to fetch users' });
  }
}

async function updateUser(req, res) {
  try {
    const userId = toInt(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(400).json({ message: 'Invalid user id' });
    }

    const body = req.body || {};
    const updates = {};

    if (typeof body.full_name !== 'undefined') updates.full_name = String(body.full_name).trim();
    if (typeof body.phone !== 'undefined') updates.phone = body.phone == null ? null : String(body.phone).trim();
    if (typeof body.is_active !== 'undefined') updates.is_active = Boolean(body.is_active);
    if (typeof body.role !== 'undefined') updates.role = String(body.role).trim();

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No updatable fields provided' });
    }

    if (typeof updates.full_name !== 'undefined' && !updates.full_name) {
      return res.status(400).json({ message: 'full_name cannot be empty' });
    }

    if (typeof updates.role !== 'undefined') {
      const allowed = new Set(['admin', 'staff', 'customer', 'rider']);
      if (!allowed.has(updates.role)) {
        return res.status(400).json({ message: 'Invalid role' });
      }
    }

    const sets = [];
    const params = [];
    const add = (key, value) => {
      params.push(value);
      sets.push(`${key} = $${params.length}`);
    };

    if (typeof updates.full_name !== 'undefined') add('full_name', updates.full_name);
    if (typeof updates.role !== 'undefined') add('role', updates.role);
    if (typeof updates.is_active !== 'undefined') add('is_active', updates.is_active);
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
    console.error('Update user error', err);
    return res.status(500).json({ message: 'Failed to update user' });
  }
}

async function getStaffActivity(req, res) {
  try {
    const result = await pool.query(
      `SELECT
         u.id,
         u.full_name,
         u.email,
         u.role,
         COALESCE(COUNT(p.tracking_id), 0)::int AS parcels_processed
       FROM users u
       LEFT JOIN parcels p
         ON p.updated_by = u.id OR p.created_by = u.id
       WHERE u.role IN ('staff', 'admin')
       GROUP BY u.id
       ORDER BY parcels_processed DESC, u.full_name ASC`
    );

    return res.json({ staff: result.rows });
  } catch (err) {
    console.error('Staff activity error', err);
    return res.status(500).json({ message: 'Failed to fetch staff activity' });
  }
}

module.exports = {
  getDashboardStats,
  getAnalytics,
  getAllUsers,
  updateUser,
  getStaffActivity,
};
