const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('./db');

const ADMIN_ROLES = ['Super Admin', 'Admin', 'Employee', 'Warehouse'];
const COOKIE_NAME = 'gpu_session_token';

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret === 'change-me-to-a-long-random-secret') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be set to a secure value in production.');
    }
  }
  return secret || 'development-only-secret';
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    role: row.role,
    active: row.active,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at
  };
}

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

function signSession(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role },
    jwtSecret(),
    { expiresIn: '7d' }
  );
}

function setSessionCookie(res, user) {
  const token = signSession(user);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  });
}

async function getUserById(id) {
  const { rows } = await pool.query(
    `SELECT id, name, email, phone, password_hash, role, active, created_at, last_login_at
     FROM users
     WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  if (!token) {
    return res.status(401).json({ error: 'AUTH_REQUIRED' });
  }

  try {
    const payload = jwt.verify(token, jwtSecret());
    const user = await getUserById(payload.sub);
    if (!user || !user.active) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'AUTH_REQUIRED' });
    }
    req.user = user;
    return next();
  } catch (err) {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'AUTH_REQUIRED' });
  }
}

async function optionalAuth(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  if (!token) {
    return next();
  }
  try {
    const payload = jwt.verify(token, jwtSecret());
    const user = await getUserById(payload.sub);
    if (user && user.active) {
      req.user = user;
    }
  } catch (err) {
    // Ignore invalid/expired token for optional auth - request proceeds as a guest.
  }
  return next();
}

function requireStaff(req, res, next) {
  if (!req.user || !ADMIN_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'STAFF_REQUIRED' });
  }
  return next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'Super Admin') {
    return res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED' });
  }
  return next();
}

module.exports = {
  ADMIN_ROLES,
  COOKIE_NAME,
  publicUser,
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  optionalAuth,
  requireStaff,
  requireSuperAdmin
};
