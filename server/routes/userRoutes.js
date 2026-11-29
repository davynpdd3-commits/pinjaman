import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requireRoles, hashPassword } from '../auth.js';
import { auditFromReq } from '../audit.js';

export const userRouter = express.Router();

const VALID_ROLES = ['ADMIN', 'OPERASIONAL'];

// Sensitive owner-level permissions that can NEVER be granted to OPERASIONAL
const ADMIN_LOCKED_PERMISSIONS = new Set([
  'financial_summary_view',
  'financial_view',
  'financial_config_manage',
  'capital_manage',
  'expense_manage',
  'customer_delete',
  'collateral_auction',
  'collateral_auction_approve',
  'transaction_cancel',
  'transaction_archive',
  'payment_verify',
  'payment_reverse',
  'report_view',
  'report_export',
  'settings_company',
  'settings_users',
  'settings_permissions',
  'audit_log_view',
  'backup_manage'
]);

// GET /api/users (ADMIN only)
userRouter.get('/', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const users = db.prepare(`
    SELECT id, username, full_name, role, phone, status, created_at, last_login
    FROM users
    ORDER BY id ASC
  `).all();
  return res.json({ success: true, users });
});

// POST /api/users (ADMIN only)
userRouter.post('/', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const { username, password, full_name, role, phone } = req.body;

  if (!username || !password || !full_name || !role) {
    return res.status(400).json({ success: false, error: 'Data pengguna tidak lengkap.' });
  }

  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ success: false, error: 'Role tidak valid. Hanya ADMIN atau OPERASIONAL yang diizinkan.' });
  }

  if (String(password).length < 8) {
    return res.status(400).json({ success: false, error: 'Kata sandi minimal 8 karakter.' });
  }

  const normalizedUsername = String(username).trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(normalizedUsername);
  if (existing) {
    return res.status(400).json({ success: false, error: 'Username sudah digunakan.' });
  }

  const hash = hashPassword(password);
  const result = db.prepare(`
    INSERT INTO users (username, password_hash, full_name, role, phone)
    VALUES (?, ?, ?, ?, ?)
  `).run(normalizedUsername, hash, String(full_name).trim(), role, phone || '');

  auditFromReq(req, 'CREATE', 'USER', result.lastInsertRowid, `ADMIN menambahkan pengguna baru: ${full_name} (${role})`);

  return res.json({ success: true, message: 'Pengguna berhasil ditambahkan.', id: result.lastInsertRowid });
});

// GET /api/users/permissions (ADMIN only)
userRouter.get('/permissions', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const matrix = db
    .prepare("SELECT * FROM role_permissions WHERE role IN ('ADMIN', 'OPERASIONAL') ORDER BY role, permission_key")
    .all();
  return res.json({ success: true, permissions: matrix });
});

// PUT /api/users/permissions (ADMIN only)
userRouter.put('/permissions', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const { updates } = req.body; // Array of { role, permission_key, allowed }
  if (!Array.isArray(updates)) {
    return res.status(400).json({ success: false, error: 'Format data izin tidak valid.' });
  }

  for (const item of updates) {
    if (item.role !== 'OPERASIONAL') {
      return res.status(400).json({ success: false, error: 'Hak akses ADMIN bersifat penuh dan tidak dapat diubah. Hanya izin OPERASIONAL yang dapat disesuaikan.' });
    }
    if (ADMIN_LOCKED_PERMISSIONS.has(item.permission_key) && Boolean(item.allowed)) {
      return res.status(403).json({
        success: false,
        error: `Izin '${item.permission_key}' bersifat khusus pemilik (ADMIN) dan tidak dapat diberikan ke OPERASIONAL.`
      });
    }
  }

  const stmt = db.prepare(`
    INSERT INTO role_permissions (role, permission_key, allowed)
    VALUES (?, ?, ?)
    ON CONFLICT(role, permission_key) DO UPDATE SET allowed = excluded.allowed
  `);

  for (const item of updates) {
    stmt.run(item.role, item.permission_key, item.allowed ? 1 : 0);
  }

  auditFromReq(req, 'SETTINGS_CHANGE', 'SYSTEM', 'permissions', 'ADMIN memperbarui matriks hak akses OPERASIONAL.');
  return res.json({ success: true, message: 'Matriks izin peran berhasil diperbarui.' });
});

// PUT /api/users/:id (ADMIN only)
userRouter.put('/:id', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const userId = Number(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.' });
  }

  const { full_name, role, phone, status, password } = req.body;

  if (role !== undefined && role !== null && !VALID_ROLES.includes(role)) {
    return res.status(400).json({ success: false, error: 'Role tidak valid. Hanya ADMIN atau OPERASIONAL yang diizinkan.' });
  }

  if (status !== undefined && status !== null && !['ACTIVE', 'INACTIVE'].includes(status)) {
    return res.status(400).json({ success: false, error: 'Status pengguna harus ACTIVE atau INACTIVE.' });
  }

  // Prevent disabling self
  if (req.user.id === userId && status === 'INACTIVE') {
    return res.status(400).json({ success: false, error: 'Anda tidak dapat menonaktifkan akun sendiri.' });
  }

  // Prevent leaving the system without any active ADMIN
  if (user.role === 'ADMIN' && (status === 'INACTIVE' || (role && role !== 'ADMIN'))) {
    const activeAdmins = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE' AND id != ?").get(userId).c;
    if (activeAdmins === 0) {
      return res.status(400).json({ success: false, error: 'Minimal harus terdapat satu akun ADMIN yang aktif.' });
    }
  }

  if (password !== undefined && password !== null && String(password).length > 0 && String(password).length < 8) {
    return res.status(400).json({ success: false, error: 'Kata sandi baru minimal 8 karakter.' });
  }

  let newPassHash = user.password_hash;
  if (password && String(password).length >= 8) {
    newPassHash = hashPassword(password);
  }

  db.prepare(`
    UPDATE users SET
      full_name = COALESCE(?, full_name),
      role = COALESCE(?, role),
      phone = COALESCE(?, phone),
      status = COALESCE(?, status),
      password_hash = ?
    WHERE id = ?
  `).run(full_name ?? null, role ?? null, phone ?? null, status ?? null, newPassHash, userId);

  const safePrev = { id: user.id, username: user.username, full_name: user.full_name, role: user.role, phone: user.phone, status: user.status };
  auditFromReq(req, 'UPDATE', 'USER', userId, `ADMIN memperbarui pengguna ${user.username}`, safePrev, { full_name, role, phone, status });
  return res.json({ success: true, message: 'Data pengguna berhasil diperbarui.' });
});
