import express from 'express';
import { db } from '../db.js';
import { generateToken, comparePassword, hashPassword, authenticateToken } from '../auth.js';
import { auditFromReq, logAudit } from '../audit.js';
import { loginRateLimit } from '../middleware/rate-limiter.js';

export const authRouter = express.Router();

// Per-username failed attempt lockout tracker
const failedLoginTracker = new Map();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

export function resetLoginAttempts() {
  failedLoginTracker.clear();
}

// POST /api/auth/login
authRouter.post('/login', loginRateLimit, (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ success: false, error: 'Username dan kata sandi wajib diisi.' });
  }

  const normalizedUser = String(username).trim().toLowerCase();
  const tracker = failedLoginTracker.get(normalizedUser);
  if (tracker && tracker.lockedUntil && Date.now() < tracker.lockedUntil) {
    const waitSec = Math.ceil((tracker.lockedUntil - Date.now()) / 1000);
    return res.status(429).json({
      success: false,
      error: `Akun dikunci sementara karena gagal login berulang. Coba lagi dalam ${waitSec} detik.`
    });
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(normalizedUser);
  if (!user || !comparePassword(password, user.password_hash)) {
    const entry = tracker || { count: 0, lockedUntil: null };
    entry.count++;
    if (entry.count >= MAX_FAILED_ATTEMPTS) {
      entry.lockedUntil = Date.now() + LOCKOUT_MS;
    }
    failedLoginTracker.set(normalizedUser, entry);

    logAudit({
      userName: normalizedUser,
      userRole: 'GUEST',
      action: 'LOGIN_FAILED',
      entityType: 'USER',
      entityId: user ? String(user.id) : normalizedUser,
      description: `Gagal login ke username '${normalizedUser}' (percobaan ke-${entry.count}).`,
      ipAddress: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1')
    });

    return res.status(401).json({ success: false, error: 'Username atau kata sandi tidak cocok.' });
  }

  if (user.status !== 'ACTIVE') {
    return res.status(403).json({ success: false, error: 'Akun Anda dinonaktifkan. Hubungi ADMIN.' });
  }

  // Successful login resets failure counter
  failedLoginTracker.delete(normalizedUser);
  db.prepare('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?').run(user.id);

  const token = generateToken(user);

  let permissions = [];
  if (user.role === 'ADMIN') {
    permissions = ['*'];
  } else {
    const rows = db.prepare(`
      SELECT permission_key FROM role_permissions
      WHERE role = ? AND allowed = 1
    `).all(user.role);
    permissions = rows.map(r => r.permission_key);
  }

  logAudit({
    userId: user.id,
    userName: user.full_name,
    userRole: user.role,
    action: 'LOGIN',
    entityType: 'USER',
    entityId: String(user.id),
    description: `Pengguna ${user.full_name} (${user.role}) berhasil masuk ke sistem.`,
    ipAddress: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1')
  });

  return res.json({
    success: true,
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      phone: user.phone,
      must_change_password: user.must_change_password === 1,
      permissions
    }
  });
});

// GET /api/auth/me
authRouter.get('/me', authenticateToken, (req, res) => {
  const user = db.prepare('SELECT id, username, full_name, role, phone, last_login, must_change_password FROM users WHERE id = ?').get(req.user.id);

  let permissions = [];
  if (user.role === 'ADMIN') {
    permissions = ['*'];
  } else {
    const rows = db.prepare(`
      SELECT permission_key FROM role_permissions
      WHERE role = ? AND allowed = 1
    `).all(user.role);
    permissions = rows.map(r => r.permission_key);
  }

  return res.json({
    success: true,
    user: {
      ...user,
      must_change_password: user.must_change_password === 1,
      permissions
    }
  });
});

// POST /api/auth/logout
authRouter.post('/logout', authenticateToken, (req, res) => {
  auditFromReq(req, 'LOGOUT', 'USER', req.user.id, `Pengguna ${req.user.full_name} keluar dari sistem.`);
  return res.json({ success: true, message: 'Berhasil keluar.' });
});

// POST /api/auth/change-password
authRouter.post('/change-password', authenticateToken, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword || newPassword.length < 8) {
    return res.status(400).json({ success: false, error: 'Kata sandi baru minimal 8 karakter.' });
  }

  const currentUser = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!comparePassword(oldPassword, currentUser.password_hash)) {
    return res.status(400).json({ success: false, error: 'Kata sandi lama tidak sesuai.' });
  }

  const newHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(newHash, req.user.id);

  auditFromReq(req, 'UPDATE', 'USER', req.user.id, `Pengguna ${req.user.full_name} mengubah kata sandi.`);
  return res.json({ success: true, message: 'Kata sandi berhasil diperbarui.' });
});
