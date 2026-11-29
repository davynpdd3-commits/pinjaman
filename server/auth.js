import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { db } from './db.js';

// Avoid hardcoded static fallback in production; generate ephemeral random key only for dev/test if env missing
const EPHEMERAL_DEV_SECRET = process.env.NODE_ENV === 'production'
  ? null
  : (process.env.JWT_SECRET || `dev-${crypto.createHash('sha256').update(process.cwd()).digest('hex')}`);

export function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CRITICAL SECURITY ERROR: JWT_SECRET environment variable must be set in production.');
  }
  return EPHEMERAL_DEV_SECRET;
}

export function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}

export function comparePassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

export function generateToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role
    },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
}

// Middleware to verify JWT authentication
export function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ success: false, error: 'Akses ditolak. Token tidak disediakan.' });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }

  jwt.verify(token, secret, (err, decoded) => {
    if (err) {
      return res.status(403).json({ success: false, error: 'Sesi telah kedaluwarsa atau token tidak valid.' });
    }

    const user = db.prepare('SELECT id, username, full_name, role, status, must_change_password FROM users WHERE id = ?').get(decoded.id);
    if (!user || user.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, error: 'Akun dinonaktifkan atau tidak ditemukan.' });
    }

    req.user = user;
    next();
  });
}

// Middleware to check specific permission key
export function requirePermission(permissionKey) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Silakan login terlebih dahulu.' });
    }

    if (req.user.role === 'ADMIN') {
      return next();
    }

    const perm = db.prepare(`
      SELECT allowed FROM role_permissions
      WHERE role = ? AND permission_key = ?
    `).get(req.user.role, permissionKey);

    if (perm && perm.allowed === 1) {
      return next();
    }

    return res.status(403).json({
      success: false,
      error: `Izin ditolak: Anda (${req.user.role}) tidak memiliki izin '${permissionKey}'.`
    });
  };
}

// Middleware to check specific role
export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: `Izin ditolak: Hanya peran [${roles.join(', ')}] yang diizinkan.`
      });
    }
    next();
  };
}
