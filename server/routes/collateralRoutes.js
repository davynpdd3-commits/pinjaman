import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requirePermission, requireRoles } from '../auth.js';
import { auditFromReq } from '../audit.js';
import { withTransaction } from '../engine/transaction-manager.js';
import { generateEntryNumber, toIntegerRupiah } from '../engine/financial-engine.js';
import { createUploader, validateUploadedMagicBytes, handleUploadError } from '../middleware/upload-validator.js';

const upload = createUploader('jaminan');

export const collateralRouter = express.Router();

// GET /api/collaterals
collateralRouter.get('/', authenticateToken, requirePermission('collateral_view'), (req, res) => {
  const { customer_id, status, type, search } = req.query;

  let query = `
    SELECT c.*, cust.full_name as customer_name, cust.customer_code, cust.phone as customer_phone,
      t.trx_number, t.status as transaction_status
    FROM collaterals c
    JOIN customers cust ON cust.id = c.customer_id
    LEFT JOIN transactions t ON t.collateral_id = c.id AND t.id = (
      SELECT MAX(id) FROM transactions WHERE collateral_id = c.id
    )
    WHERE 1=1
  `;
  const params = [];

  if (customer_id) {
    query += ` AND c.customer_id = ?`;
    params.push(customer_id);
  }
  if (status) {
    query += ` AND c.status = ?`;
    params.push(status);
  }
  if (type) {
    query += ` AND c.type = ?`;
    params.push(type);
  }
  if (search) {
    query += ` AND (c.name LIKE ? OR c.collateral_code LIKE ? OR c.serial_number LIKE ? OR cust.full_name LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }

  query += ` ORDER BY c.id DESC`;

  const rows = db.prepare(query).all(...params);
  const formatted = rows.map(r => ({
    ...r,
    photos: JSON.parse(r.photos || '[]')
  }));

  return res.json({ success: true, collaterals: formatted });
});

// GET /api/collaterals/:id
collateralRouter.get('/:id', authenticateToken, requirePermission('collateral_view'), (req, res) => {
  const row = db.prepare(`
    SELECT c.*, cust.full_name as customer_name, cust.customer_code, cust.phone as customer_phone, cust.address as customer_address,
      t.id as transaction_id, t.trx_number, t.status as transaction_status, t.principal_amount
    FROM collaterals c
    JOIN customers cust ON cust.id = c.customer_id
    LEFT JOIN transactions t ON t.collateral_id = c.id AND t.id = (
      SELECT MAX(id) FROM transactions WHERE collateral_id = c.id
    )
    WHERE c.id = ?
  `).get(req.params.id);

  if (!row) {
    return res.status(404).json({ success: false, error: 'Barang jaminan tidak ditemukan.' });
  }

  return res.json({
    success: true,
    collateral: {
      ...row,
      photos: JSON.parse(row.photos || '[]')
    }
  });
});

// POST /api/collaterals
collateralRouter.post(
  '/',
  authenticateToken,
  requirePermission('collateral_create'),
  upload.array('photos', 5),
  validateUploadedMagicBytes,
  handleUploadError,
  (req, res) => {
    const {
      customer_id, type, name, description, serial_number, condition,
      appraised_value, max_loan_limit, storage_location
    } = req.body;

    if (!customer_id || !type || !name || !appraised_value) {
      return res.status(400).json({ success: false, error: 'Nasabah, Jenis Jaminan, Nama Barang, dan Nilai Taksiran wajib diisi.' });
    }

    const customer = db.prepare('SELECT id FROM customers WHERE id = ?').get(customer_id);
    if (!customer) {
      return res.status(404).json({ success: false, error: 'Nasabah tidak valid.' });
    }

    const appraisedNum = toIntegerRupiah(appraised_value);
    if (appraisedNum <= 0) {
      return res.status(400).json({ success: false, error: 'Nilai taksiran harus lebih dari Rp 0.' });
    }
    const maxLimitNum = max_loan_limit ? toIntegerRupiah(max_loan_limit) : Math.round(appraisedNum * 0.8);

    const lastCol = db.prepare('SELECT id FROM collaterals ORDER BY id DESC LIMIT 1').get();
    const nextNum = (lastCol ? lastCol.id + 1 : 1).toString().padStart(4, '0');
    const collateralCode = `JMN-${nextNum}-${Date.now().toString(36).slice(-3).toUpperCase()}`;
    const photoPaths = req.files ? req.files.map(f => `/uploads/${f.filename}`) : [];

    const result = db.prepare(`
      INSERT INTO collaterals (
        collateral_code, customer_id, type, name, description,
        serial_number, condition, appraised_value, max_loan_limit,
        storage_location, photos, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STORED')
    `).run(
      collateralCode, customer_id, type, name.trim(), description || '',
      serial_number || '', condition || 'Baik', appraisedNum, maxLimitNum,
      storage_location || 'Brankas Utama', JSON.stringify(photoPaths)
    );

    auditFromReq(req, 'CREATE', 'COLLATERAL', result.lastInsertRowid, `Mencatat barang jaminan baru: ${name} (${collateralCode}), Nilai Taksir: Rp ${appraisedNum.toLocaleString('id-ID')}`);

    return res.json({
      success: true,
      message: 'Barang jaminan berhasil dicatat.',
      collateral_id: result.lastInsertRowid,
      collateral_code: collateralCode
    });
  }
);

// POST /api/collaterals/:id/auction-request (Admin submits auction proposal; never executes directly)
collateralRouter.post('/:id/auction-request', authenticateToken, requirePermission('collateral_auction'), (req, res) => {
  const collateralId = Number(req.params.id);
  const { reason } = req.body;
  if (!reason || !String(reason).trim()) {
    return res.status(400).json({ success: false, error: 'Alasan pengajuan lelang wajib diisi.' });
  }

  const collateral = db.prepare('SELECT * FROM collaterals WHERE id = ?').get(collateralId);
  if (!collateral) {
    return res.status(404).json({ success: false, error: 'Barang jaminan tidak ditemukan.' });
  }
  if (collateral.status !== 'STORED') {
    return res.status(400).json({ success: false, error: 'Hanya barang berstatus STORED yang dapat diajukan lelang.' });
  }

  db.prepare(`
    UPDATE collaterals
    SET auction_status = 'PENDING_APPROVAL', auction_request_note = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(reason.trim(), collateralId);

  auditFromReq(req, 'AUCTION_REQUEST', 'COLLATERAL', collateralId, `Mengajukan persetujuan lelang untuk ${collateral.name}: ${reason}`);
  return res.json({ success: true, message: 'Pengajuan lelang dikirim ke Admin untuk persetujuan.' });
});

// POST /api/collaterals/:id/auction (Explicit Admin Approval & Atomic Execution)
collateralRouter.post('/:id/auction', authenticateToken, requireRoles('ADMIN'), requirePermission('collateral_auction_approve'), (req, res) => {
  const collateralId = Number(req.params.id);
  const { auction_proceeds, buyer_name, notes } = req.body;
  const proceeds = toIntegerRupiah(auction_proceeds);

  if (proceeds <= 0) {
    return res.status(400).json({ success: false, error: 'Nominal hasil lelang harus lebih dari Rp 0.' });
  }

  try {
    const entryNumber = withTransaction(() => {
      const collateral = db.prepare(`
        SELECT c.*, t.id as transaction_id, t.trx_number, t.status as transaction_status
        FROM collaterals c
        LEFT JOIN transactions t ON t.collateral_id = c.id AND t.status IN ('ACTIVE', 'OVERDUE')
        WHERE c.id = ?
      `).get(collateralId);

      if (!collateral) throw new Error('Barang jaminan tidak ditemukan.');
      if (collateral.status !== 'STORED') {
        throw new Error(`Barang jaminan berstatus ${collateral.status}, tidak dapat dilelang.`);
      }

      db.prepare(`
        UPDATE collaterals
        SET status = 'AUCTIONED', auction_status = 'APPROVED_EXECUTED',
            auction_approved_by = ?, auction_approved_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(req.user.id, collateralId);

      if (collateral.transaction_id) {
        db.prepare(`
          UPDATE transactions
          SET status = 'AUCTIONED', version = version + 1, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(collateral.transaction_id);
      }

      const code = generateEntryNumber('LELANG');
      db.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'AUCTION_PROCEEDS', ?, 'IN', 1, 0, ?, ?, ?)
      `).run(
        code,
        proceeds,
        `Hasil lelang disetujui Admin untuk ${collateral.name} (${collateral.collateral_code}) Pembeli: ${buyer_name || 'Umum'}${notes ? ' — ' + notes : ''}`,
        String(collateralId),
        req.user.id
      );

      auditFromReq(req, 'AUCTION', 'COLLATERAL', collateralId, `Admin menyetujui & mengeksekusi lelang ${collateral.name} senilai Rp ${proceeds.toLocaleString('id-ID')}`);
      return code;
    });

    return res.json({ success: true, message: 'Lelang resmi disetujui Admin dan dibukukan.', entry_number: entryNumber });
  } catch (err) {
    const status = err.message.includes('tidak ditemukan') ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});
