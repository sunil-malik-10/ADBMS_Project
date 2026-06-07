const bcrypt = require('bcryptjs');
const pool = require('../config/postgres');
const { driver } = require('../config/neo4j');

// DATABASE USED: PostgreSQL for all rider data.
// Riders are structured operational data, so PostgreSQL fits best.

async function getAllRiders(req, res) {
  try {
    const result = await pool.query(
      `SELECT r.*, u.full_name, u.email, u.phone, u.is_active,
              COUNT(pr.id) FILTER (WHERE pr.status = 'picked_up')::int AS completed_pickups
       FROM riders r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN pickup_requests pr ON pr.rider_id = r.id
       GROUP BY r.id, u.full_name, u.email, u.phone, u.is_active
       ORDER BY r.current_status, r.created_at`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('Get riders error', err);
    return res.status(500).json({ message: 'Failed to fetch riders' });
  }
}

async function getAvailableRiders(req, res) {
  try {
    const city = req.query.city ? String(req.query.city).trim() : '';
    const params = [];
    let citySql = '';
    if (city) {
      params.push(city);
      citySql = `AND LOWER(r.area_covered) = LOWER($${params.length})`;
    }

    const result = await pool.query(
      `SELECT r.*, u.full_name, u.email, u.phone, u.is_active,
              COUNT(pr.id) FILTER (WHERE pr.status = 'picked_up')::int AS completed_pickups
       FROM riders r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN pickup_requests pr ON pr.rider_id = r.id
       WHERE r.current_status = 'available'
         AND u.is_active = TRUE
         ${citySql}
       GROUP BY r.id, u.full_name, u.email, u.phone, u.is_active
       ORDER BY r.rating DESC, r.created_at`,
      params
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('Get available riders error', err);
    return res.status(500).json({ message: 'Failed to fetch available riders' });
  }
}

async function addRider(req, res) {
  const body = req.body || {};
  const fullName = body.full_name || body.fullName;
  const email = body.email;
  const phone = body.phone || null;
  const password = body.password;
  const vehicleType = body.vehicle_type || body.vehicleType || 'bike';
  const areaCovered = body.area_covered || body.areaCovered || null;

  if (!fullName || !email || !password) {
    return res.status(400).json({ message: 'full_name, email, and password are required' });
  }
  if (!['bike', 'car', 'van'].includes(String(vehicleType))) {
    return res.status(400).json({ message: 'Invalid vehicle_type' });
  }

  const client = await pool.connect();
  let session = null;
  let committed = false;
  try {
    await client.query('BEGIN');
    const passwordHash = await bcrypt.hash(String(password), 10);
    const userRes = await client.query(
      `INSERT INTO users (full_name, email, password_hash, role, phone, is_active)
       VALUES ($1, $2, $3, 'rider', $4, TRUE)
       RETURNING id, full_name, email, role, phone, is_active`,
      [String(fullName), String(email).toLowerCase(), passwordHash, phone]
    );

    const riderRes = await client.query(
      `INSERT INTO riders (user_id, vehicle_type, area_covered, current_status)
       VALUES ($1, $2, $3, 'available')
       RETURNING *`,
      [userRes.rows[0].id, vehicleType, areaCovered]
    );

    await client.query('COMMIT');
    committed = true;

    try {
      session = driver.session();
      await session.run(
        `MERGE (r:Rider {id: $id})
         SET r.name = $name,
             r.email = $email,
             r.vehicleType = $vehicleType,
             r.areaCovered = $areaCovered,
             r.status = 'available'`,
        {
          id: String(riderRes.rows[0].id),
          name: userRes.rows[0].full_name,
          email: userRes.rows[0].email,
          vehicleType,
          areaCovered,
        }
      );
    } catch (neo4jErr) {
      console.warn('Neo4j rider create warning:', neo4jErr?.message || String(neo4jErr));
    }

    return res.status(201).json({ ...riderRes.rows[0], user: userRes.rows[0] });
  } catch (err) {
    if (!committed) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        // ignore
      }
    }
    if (err.code === '23505') {
      return res.status(409).json({ message: 'Email already exists' });
    }
    console.error('Add rider error', err);
    return res.status(500).json({ message: 'Failed to add rider' });
  } finally {
    if (session) await session.close().catch(() => {});
    client.release();
  }
}

async function updateRiderStatus(req, res) {
  const riderId = Number(req.params.id);
  const status = req.body?.status ? String(req.body.status) : '';
  if (!Number.isFinite(riderId) || riderId <= 0) {
    return res.status(400).json({ message: 'Invalid rider id' });
  }
  if (!['available', 'on_pickup', 'off_duty'].includes(status)) {
    return res.status(400).json({ message: 'Invalid rider status' });
  }

  try {
    const result = await pool.query(
      `UPDATE riders
       SET current_status = $1
       WHERE id = $2
       RETURNING *`,
      [status, riderId]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Rider not found' });
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('Update rider status error', err);
    return res.status(500).json({ message: 'Failed to update rider status' });
  }
}

async function updateRider(req, res) {
  const riderId = Number(req.params.id);
  const body = req.body || {};
  const vehicleType = body.vehicle_type || body.vehicleType;
  const areaCovered = typeof body.area_covered !== 'undefined' ? body.area_covered : body.areaCovered;
  const status = body.status || body.current_status || body.currentStatus;

  if (!Number.isFinite(riderId) || riderId <= 0) {
    return res.status(400).json({ message: 'Invalid rider id' });
  }
  if (vehicleType && !['bike', 'car', 'van'].includes(String(vehicleType))) {
    return res.status(400).json({ message: 'Invalid vehicle_type' });
  }
  if (status && !['available', 'on_pickup', 'off_duty'].includes(String(status))) {
    return res.status(400).json({ message: 'Invalid rider status' });
  }
  if (typeof vehicleType === 'undefined' && typeof areaCovered === 'undefined' && typeof status === 'undefined') {
    return res.status(400).json({ message: 'No rider fields provided' });
  }

  try {
    const sets = [];
    const params = [];
    const add = (field, value) => {
      params.push(value);
      sets.push(`${field} = $${params.length}`);
    };

    if (typeof vehicleType !== 'undefined') add('vehicle_type', String(vehicleType));
    if (typeof areaCovered !== 'undefined') add('area_covered', areaCovered == null ? null : String(areaCovered).trim());
    if (typeof status !== 'undefined') add('current_status', String(status));
    params.push(riderId);

    const result = await pool.query(
      `UPDATE riders
       SET ${sets.join(', ')}
       WHERE id = $${params.length}
       RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Rider not found' });

    const joined = await pool.query(
      `SELECT r.*, u.full_name, u.email, u.phone, u.is_active,
              COUNT(pr.id) FILTER (WHERE pr.status = 'at_warehouse')::int AS completed_pickups
       FROM riders r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN pickup_requests pr ON pr.rider_id = r.id
       WHERE r.id = $1
       GROUP BY r.id, u.full_name, u.email, u.phone, u.is_active`,
      [riderId]
    );
    return res.json(joined.rows[0]);
  } catch (err) {
    console.error('Update rider error', err);
    return res.status(500).json({ message: 'Failed to update rider' });
  }
}

async function getRiderAssignments(req, res) {
  const riderId = Number(req.params.id);
  if (!Number.isFinite(riderId) || riderId <= 0) {
    return res.status(400).json({ message: 'Invalid rider id' });
  }

  try {
    const result = await pool.query(
      `SELECT pr.*, ra.assigned_at AS assignment_created_at,
              ra.accepted_at, ra.completed_at, ra.status AS assignment_status
       FROM pickup_requests pr
       LEFT JOIN rider_assignments ra ON ra.pickup_request_id = pr.id
       WHERE pr.rider_id = $1
       ORDER BY pr.requested_at DESC`,
      [riderId]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('Get rider assignments error', err);
    return res.status(500).json({ message: 'Failed to fetch rider assignments' });
  }
}

async function getMyAssignments(req, res) {
  try {
    const riderRes = await pool.query('SELECT id FROM riders WHERE user_id = $1', [req.user.id]);
    if (riderRes.rows.length === 0) return res.status(404).json({ message: 'Rider profile not found' });

    const filter = req.query.filter ? String(req.query.filter) : 'active';
    let statusSql = `AND pr.status IN ('assigned','rider_on_way','picked_up')`;
    if (filter === 'completed' || filter === 'history') {
      statusSql = `AND pr.status = 'at_warehouse'`;
    } else if (filter === 'all') {
      statusSql = '';
    }

    const result = await pool.query(
      `SELECT pr.*, ra.assigned_at AS assignment_created_at,
              ra.accepted_at, ra.completed_at, ra.status AS assignment_status
       FROM pickup_requests pr
       LEFT JOIN rider_assignments ra ON ra.pickup_request_id = pr.id
       WHERE pr.rider_id = $1
         ${statusSql}
       ORDER BY pr.assigned_at DESC, pr.requested_at DESC`,
      [riderRes.rows[0].id]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('Get my assignments error', err);
    return res.status(500).json({ message: 'Failed to fetch assignments' });
  }
}

async function getMyProfile(req, res) {
  try {
    const result = await pool.query(
      `SELECT r.*, u.full_name, u.email, u.phone, u.created_at AS user_created_at, u.is_active,
              COUNT(pr.id) FILTER (WHERE pr.status = 'at_warehouse')::int AS completed_pickups
       FROM riders r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN pickup_requests pr ON pr.rider_id = r.id
       WHERE r.user_id = $1
       GROUP BY r.id, u.full_name, u.email, u.phone, u.created_at, u.is_active`,
      [req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Rider profile not found' });
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('Get my rider profile error', err);
    return res.status(500).json({ message: 'Failed to fetch rider profile' });
  }
}

async function updateMyProfile(req, res) {
  const body = req.body || {};
  const vehicleType = body.vehicle_type || body.vehicleType;
  const areaCovered = typeof body.area_covered !== 'undefined' ? body.area_covered : body.areaCovered;
  const fullName = body.full_name || body.fullName;
  const phone = typeof body.phone !== 'undefined' ? body.phone : undefined;

  if (vehicleType && !['bike', 'car', 'van'].includes(String(vehicleType))) {
    return res.status(400).json({ message: 'Invalid vehicle_type' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const riderRes = await client.query('SELECT id FROM riders WHERE user_id = $1', [req.user.id]);
    if (riderRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Rider profile not found' });
    }

    if (fullName || typeof phone !== 'undefined') {
      const userSets = [];
      const userParams = [];
      if (fullName) {
        userParams.push(String(fullName).trim());
        userSets.push(`full_name = $${userParams.length}`);
      }
      if (typeof phone !== 'undefined') {
        userParams.push(phone == null ? null : String(phone).trim());
        userSets.push(`phone = $${userParams.length}`);
      }
      userParams.push(req.user.id);
      await client.query(
        `UPDATE users SET ${userSets.join(', ')} WHERE id = $${userParams.length}`,
        userParams
      );
    }

    if (vehicleType || typeof areaCovered !== 'undefined') {
      const riderSets = [];
      const riderParams = [];
      if (vehicleType) {
        riderParams.push(String(vehicleType));
        riderSets.push(`vehicle_type = $${riderParams.length}`);
      }
      if (typeof areaCovered !== 'undefined') {
        riderParams.push(areaCovered == null ? null : String(areaCovered).trim());
        riderSets.push(`area_covered = $${riderParams.length}`);
      }
      riderParams.push(riderRes.rows[0].id);
      await client.query(
        `UPDATE riders SET ${riderSets.join(', ')} WHERE id = $${riderParams.length}`,
        riderParams
      );
    }

    await client.query('COMMIT');
    return getMyProfile(req, res);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // ignore
    }
    console.error('Update my rider profile error', err);
    return res.status(500).json({ message: 'Failed to update rider profile' });
  } finally {
    client.release();
  }
}

async function changeMyPassword(req, res) {
  try {
    const currentPassword = req.body?.currentPassword;
    const newPassword = req.body?.newPassword;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'currentPassword and newPassword are required' });
    }

    const userRes = await pool.query('SELECT id, password_hash FROM users WHERE id = $1', [req.user.id]);
    if (userRes.rows.length === 0) return res.status(404).json({ message: 'User not found' });
    const ok = await bcrypt.compare(String(currentPassword), userRes.rows[0].password_hash);
    if (!ok) return res.status(400).json({ message: 'Current password is incorrect' });

    const nextHash = await bcrypt.hash(String(newPassword), 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [nextHash, req.user.id]);
    return res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) {
    console.error('Change rider password error', err);
    return res.status(500).json({ message: 'Failed to change password' });
  }
}

async function updateMyStatus(req, res) {
  const status = req.body?.status ? String(req.body.status) : '';
  if (!['available', 'on_pickup', 'off_duty'].includes(status)) {
    return res.status(400).json({ message: 'Invalid rider status' });
  }

  try {
    const riderRes = await pool.query('SELECT id FROM riders WHERE user_id = $1', [req.user.id]);
    if (riderRes.rows.length === 0) return res.status(404).json({ message: 'Rider profile not found' });
    const riderId = riderRes.rows[0].id;

    if (status === 'off_duty') {
      const activeRes = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM pickup_requests
         WHERE rider_id = $1
           AND status IN ('assigned','rider_on_way','picked_up')`,
        [riderId]
      );
      if ((activeRes.rows[0]?.count || 0) > 0) {
        return res.status(400).json({ message: 'Cannot go off duty with active assignments' });
      }
    }

    const updateRes = await pool.query(
      `UPDATE riders
       SET current_status = $1
       WHERE id = $2
       RETURNING id, current_status`,
      [status, riderId]
    );
    return res.json(updateRes.rows[0]);
  } catch (err) {
    console.error('Update my status error', err);
    return res.status(500).json({ message: 'Failed to update rider status' });
  }
}

module.exports = {
  getAllRiders,
  getAvailableRiders,
  addRider,
  updateRiderStatus,
  updateRider,
  getRiderAssignments,
  getMyAssignments,
  updateMyStatus,
  getMyProfile,
  updateMyProfile,
  changeMyPassword,
};
