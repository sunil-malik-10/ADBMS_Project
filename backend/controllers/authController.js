const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { validationResult } = require('express-validator');

const pool = require('../config/postgres');

function signToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }

  const payload = {
    id: user.id,
    email: user.email,
    role: user.role,
    full_name: user.full_name,
  };

  return jwt.sign(payload, secret, { expiresIn: '7d' });
}

async function linkExistingParcels(userId, phone, email, client) {
  let linkedCount = 0;

  if (phone) {
    const phoneLink = await client.query(
      'UPDATE parcels ' +
      'SET customer_id = $1 ' +
      'WHERE customer_id IS NULL ' +
      'AND receiver_phone = $2 ' +
      'RETURNING tracking_id',
      [userId, String(phone).trim()]
    );
    linkedCount += phoneLink.rowCount;
    if (phoneLink.rowCount > 0) {
      console.log('✅ Linked ' +
        phoneLink.rowCount +
        ' parcels to new user by phone');
    }
  }

  if (email) {
    const emailLink = await client.query(
      'UPDATE parcels ' +
      'SET customer_id = $1 ' +
      'WHERE customer_id IS NULL ' +
      'AND receiver_email = $2 ' +
      'RETURNING tracking_id',
      [userId, String(email).trim().toLowerCase()]
    );
    linkedCount += emailLink.rowCount;
    if (emailLink.rowCount > 0) {
      console.log('✅ Linked ' +
        emailLink.rowCount +
        ' parcels to new user by email');
    }
  }

  return linkedCount;
}

// POST /api/auth/register
async function register(req, res) {
  const client = await pool.connect();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Validation failed', errors: errors.array() });
    }

    const body = req.body || {};
    const full_name = String(body.full_name || body.fullName || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const phone = body.phone ? String(body.phone).trim() : null;

    if (!full_name) {
      return res.status(400).json({ message: 'full_name is required' });
    }

    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ message: 'Email already exists' });
    }

    const password_hash = await bcrypt.hash(password, 10);

    await client.query('BEGIN');

    const inserted = await client.query(
      `INSERT INTO users (full_name, email, password_hash, role, phone)
       VALUES ($1, $2, $3, 'customer', $4)
       RETURNING id, full_name, email, role, phone`,
      [full_name, email, password_hash, phone]
    );

    const user = inserted.rows[0];
    const linkedCount = await linkExistingParcels(
      user.id,
      phone,
      email,
      client
    );

    await client.query('COMMIT');

    const token = signToken(user);

    return res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        full_name: user.full_name,
      },
      linkedParcels: linkedCount,
      message: linkedCount > 0 ?
        linkedCount + ' existing parcels linked to your account!' :
        'Account created successfully'
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Register error', err);
    return res.status(500).json({ message: 'Failed to register user' });
  } finally {
    client.release();
  }
}

// POST /api/auth/login
async function login(req, res) {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Validation failed', errors: errors.array() });
    }

    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const result = await pool.query(
      `SELECT id, full_name, email, password_hash, role, is_active
       FROM users
       WHERE email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const userRow = result.rows[0];

    if (userRow.is_active === false) {
      return res.status(403).json({ message: 'Account is disabled' });
    }

    const ok = await bcrypt.compare(password, userRow.password_hash);
    if (!ok) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const token = signToken(userRow);

    return res.json({
      token,
      user: {
        id: userRow.id,
        email: userRow.email,
        role: userRow.role,
        full_name: userRow.full_name,
      },
    });
  } catch (err) {
    console.error('Login error', err);
    return res.status(500).json({ message: 'Failed to login' });
  }
}

// GET /api/auth/me (protected)
async function getMe(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const result = await pool.query(
      `SELECT id, full_name, email, role, phone, created_at, is_active
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const user = result.rows[0];
    if (user.is_active === false) {
      return res.status(403).json({ message: 'Account is disabled' });
    }

    return res.json({ user });
  } catch (err) {
    console.error('GetMe error', err);
    return res.status(500).json({ message: 'Failed to fetch current user' });
  }
}

module.exports = {
  register,
  login,
  getMe,
};
