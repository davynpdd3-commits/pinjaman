import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requirePermission } from '../auth.js';
import { auditFromReq } from '../audit.js';
import { createUploader, validateUploadedMagicBytes, handleUploadError } from '../middleware/upload-validator.js';

const upload = createUploader('cust');

export const customerRouter = express.Router();

function maskNik(nik, role) {
  if (!nik) return '';
  if (role === 'ADMIN') return nik;
  if (nik.length <= 8) return '****' + nik.slice(-4);
  return nik.slice(0, 4) + '*'.repeat(Math.max(4, nik.length - 8)) + nik.slice(-4);
}

// GET /api/customers
customerRouter.get('/', authenticateToken, requirePermission('customer_view'), (req, res) => {
  const { search, status } = req.query;

  let query = `
    SELECT c.*, u.full_name as created_by_name,
      (SELECT COUNT(*) FROM transactions t WHERE t.customer_id = c.id AND t.status IN ('ACTIVE', 'OVERDUE')) as active_loans_count
    FROM customers c
    LEFT JOIN users u ON u.id = c.created_by
    WHERE 1=1
  `;
  const params = [];

  if (search) {
    query += ` AND (c.full_name LIKE ? OR c.customer_code LIKE ? OR c.phone LIKE ? OR c.nik LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }
  if (status) {
    query += ` AND c.status = ?`;
    params.push(status);
  }

  query += ` ORDER BY c.id DESC`;

  const customers = db.prepare(query).all(...params);
  const processed = customers.map(c => ({
    ...c,
    nik: maskNik(c.nik, req.user.role),
    raw_nik: (req.user.role === 'ADMIN') ? c.nik : undefined
  }));

  return res.json({ success: true, customers: processed });
});

// GET /api/customers/:id
customerRouter.get('/:id', authenticateToken, requirePermission('customer_view'), (req, res) => {
  const customer = db.prepare(`
    SELECT c.*, u.full_name as created_by_name
    FROM customers c
    LEFT JOIN users u ON u.id = c.created_by
    WHERE c.id = ?
  `).get(req.params.id);

  if (!customer) {
    return res.status(404).json({ success: false, error: 'Nasabah tidak ditemukan.' });
  }

  const loans = db.prepare(`
    SELECT t.*, c.name as collateral_name
    FROM transactions t
    LEFT JOIN collaterals c ON c.id = t.collateral_id
    WHERE t.customer_id = ?
    ORDER BY t.id DESC
  `).all(req.params.id);

  const collaterals = db.prepare(`
    SELECT * FROM collaterals WHERE customer_id = ? ORDER BY id DESC
  `).all(req.params.id);

  return res.json({
    success: true,
    customer: {
      ...customer,
      nik: maskNik(customer.nik, req.user.role),
      raw_nik: (req.user.role === 'ADMIN') ? customer.nik : undefined,
      loans,
      collaterals
    }
  });
});

// POST /api/customers
customerRouter.post(
  '/',
  authenticateToken,
  requirePermission('customer_create'),
  upload.fields([
    { name: 'ktp_photo', maxCount: 1 },
    { name: 'selfie_photo', maxCount: 1 }
  ]),
  validateUploadedMagicBytes,
  handleUploadError,
  (req, res) => {
    const {
      nik, full_name, phone, email, address, occupation,
      emergency_contact_name, emergency_contact_phone, emergency_contact_relation, notes, wa_consent
    } = req.body;

    if (!nik || !full_name || !phone || !address) {
      return res.status(400).json({ success: false, error: 'NIK, Nama Lengkap, Nomor HP, dan Alamat wajib diisi.' });
    }

    const lastCust = db.prepare('SELECT id FROM customers ORDER BY id DESC LIMIT 1').get();
    const nextNum = (lastCust ? lastCust.id + 1 : 1).toString().padStart(4, '0');
    const customerCode = `NSB-${nextNum}-${Date.now().toString(36).slice(-3).toUpperCase()}`;

    const ktpPath = req.files?.ktp_photo?.[0] ? `/uploads/${req.files.ktp_photo[0].filename}` : null;
    const selfiePath = req.files?.selfie_photo?.[0] ? `/uploads/${req.files.selfie_photo[0].filename}` : null;
    const consent = wa_consent === '0' || wa_consent === 0 || wa_consent === false ? 0 : 1;

    const result = db.prepare(`
      INSERT INTO customers (
        customer_code, nik, full_name, phone, email, address, occupation,
        emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
        ktp_photo_path, selfie_photo_path, notes, wa_consent, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      customerCode, nik.trim(), full_name.trim(), phone.trim(), email || '', address.trim(),
      occupation || '', emergency_contact_name || '', emergency_contact_phone || '',
      emergency_contact_relation || '', ktpPath, selfiePath, notes || '', consent, req.user.id
    );

    auditFromReq(req, 'CREATE', 'CUSTOMER', result.lastInsertRowid, `Menambahkan nasabah baru: ${full_name} (${customerCode})`);

    return res.json({
      success: true,
      message: 'Nasabah berhasil ditambahkan.',
      customer_id: result.lastInsertRowid,
      customer_code: customerCode
    });
  }
);

// PUT /api/customers/:id
customerRouter.put(
  '/:id',
  authenticateToken,
  requirePermission('customer_edit'),
  upload.fields([
    { name: 'ktp_photo', maxCount: 1 },
    { name: 'selfie_photo', maxCount: 1 }
  ]),
  validateUploadedMagicBytes,
  handleUploadError,
  (req, res) => {
    const customerId = req.params.id;
    const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Nasabah tidak ditemukan.' });
    }

    const {
      nik, full_name, phone, email, address, occupation,
      emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
      status, notes, wa_consent
    } = req.body;

    let ktpPath = existing.ktp_photo_path;
    if (req.files?.ktp_photo?.[0]) {
      ktpPath = `/uploads/${req.files.ktp_photo[0].filename}`;
    }

    let selfiePath = existing.selfie_photo_path;
    if (req.files?.selfie_photo?.[0]) {
      selfiePath = `/uploads/${req.files.selfie_photo[0].filename}`;
    }

    const consentVal = wa_consent === undefined ? null : (wa_consent === '0' || wa_consent === 0 || wa_consent === false ? 0 : 1);

    db.prepare(`
      UPDATE customers SET
        nik = COALESCE(?, nik),
        full_name = COALESCE(?, full_name),
        phone = COALESCE(?, phone),
        email = COALESCE(?, email),
        address = COALESCE(?, address),
        occupation = COALESCE(?, occupation),
        emergency_contact_name = COALESCE(?, emergency_contact_name),
        emergency_contact_phone = COALESCE(?, emergency_contact_phone),
        emergency_contact_relation = COALESCE(?, emergency_contact_relation),
        ktp_photo_path = ?,
        selfie_photo_path = ?,
        status = COALESCE(?, status),
        notes = COALESCE(?, notes),
        wa_consent = COALESCE(?, wa_consent),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      nik, full_name, phone, email, address, occupation,
      emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
      ktpPath, selfiePath, status, notes, consentVal, customerId
    );

    auditFromReq(req, 'UPDATE', 'CUSTOMER', customerId, `Memperbarui data nasabah ${existing.customer_code} (${full_name || existing.full_name})`);
    return res.json({ success: true, message: 'Data nasabah berhasil diperbarui.' });
  }
);

// DELETE /api/customers/:id (Admin only -> Archive)
customerRouter.delete('/:id', authenticateToken, requirePermission('customer_delete'), (req, res) => {
  const customerId = req.params.id;
  const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Nasabah tidak ditemukan.' });
  }

  const activeLoans = db.prepare(`
    SELECT COUNT(*) as count FROM transactions
    WHERE customer_id = ? AND status IN ('ACTIVE', 'OVERDUE')
  `).get(customerId).count;

  if (activeLoans > 0) {
    return res.status(400).json({
      success: false,
      error: 'Nasabah tidak dapat diarsipkan karena masih memiliki pinjaman aktif.'
    });
  }

  db.prepare('UPDATE customers SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run('ARCHIVED', customerId);
  auditFromReq(req, 'ARCHIVE', 'CUSTOMER', customerId, `Admin mengarsipkan nasabah ${existing.full_name} (${existing.customer_code})`);
  return res.json({ success: true, message: 'Nasabah berhasil diarsipkan.' });
});
