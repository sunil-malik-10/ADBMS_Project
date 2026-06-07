const jwt = require('jsonwebtoken');

function getTokenFromHeader(req) {
  const header = req.headers?.authorization || req.headers?.Authorization;
  if (!header || typeof header !== 'string') return null;

  const parts = header.split(' ');
  if (parts.length !== 2) return null;
  const [scheme, token] = parts;
  if (!/^Bearer$/i.test(scheme)) return null;
  return token || null;
}

// JWT verification middleware
// verifyToken: checks Authorization header Bearer token
// Attach decoded user to req.user
function verifyToken(req, res, next) {
  try {
    const token = getTokenFromHeader(req);
    if (!token) {
      return res.status(401).json({ message: 'Missing or invalid Authorization header' });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({ message: 'JWT_SECRET is not configured' });
    }

    const decoded = jwt.verify(token, secret);
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
}

function forbid(res, msg) {
  return res.status(403).json({ message: msg || 'Forbidden' });
}

// isAdmin: checks role === 'admin'
function isAdmin(req, res, next) {
  try {
    const role = req.user?.role;
    if (role !== 'admin') return forbid(res);
    return next();
  } catch (err) {
    return forbid(res);
  }
}

// isStaff: checks role === 'admin' OR 'staff'
function isStaff(req, res, next) {
  try {
    const role = req.user?.role;
    if (role !== 'admin' && role !== 'staff') return forbid(res);
    return next();
  } catch (err) {
    return forbid(res);
  }
}

// isCustomer: checks role === 'customer'
function isCustomer(req, res, next) {
  try {
    const role = req.user?.role;
    if (role !== 'customer') return forbid(res);
    return next();
  } catch (err) {
    return forbid(res);
  }
}

// isRider: checks role === 'rider' OR 'admin'
function isRider(req, res, next) {
  try {
    const role = req.user?.role;
    if (role !== 'rider' && role !== 'admin') {
      return res.status(403).json({ error: 'Rider access required' });
    }
    return next();
  } catch (err) {
    return res.status(403).json({ error: 'Rider access required' });
  }
}

module.exports = {
  verifyToken,
  isAdmin,
  isStaff,
  isCustomer,
  isRider,
};
