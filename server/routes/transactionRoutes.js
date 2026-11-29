import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requirePermission, requireRoles } from '../auth.js';
import { auditFromReq } from '../audit.js';
import { calculateInterestAndPenalty, updateOverdueTransactions } from '../financial.js';
import {
  disburseLoan,
  extendTransaction,
  cancelTransaction,
  withTransaction
} from '../engine/transaction-manager.js';
import { sendWhatsAppMessage } from '../wa.js';

export const transactionRouter = express.Router();

let broadcastSSE = () => {};
export function setBroadcastSSE(fn) {
  broadcastSSE = fn;
}

// GET /api/transactions
transactionRouter.get('/', authenticateToken, requirePermission('transaction_view'), (req, res) => {
  updateOverdueTransactions();

  const { status, trx_type, customer_id, search, start_date, end_date, limit } = req.query;

  let query = `
    SELECT t.*,
      c.full_name as customer_name, c.phone as customer_phone, c.customer_code,
      col.name as collateral_name, col.type as collateral_type, col.appraised_value as collateral_val,
      u.full_name as created_by_name
    FROM transactions t
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN collaterals col ON col.id = t.collateral_id
    LEFT JOIN users u ON u.id = t.created_by
    WHERE 1=1
  `;
  const params = [];

  if (status) {
    const statuses = String(status).split(',').map(s => s.trim()).filter(Boolean);
    if (statuses.length === 1) {
      query += ` AND t.status = ?`;
      params.push(statuses[0]);
    } else if (statuses.length > 1) {
      query += ` AND t.status IN (${statuses.map(() => '?').join(',')})`;
      params.push(...statuses);
    }
  }

  if (trx_type) {
    query += ` AND t.trx_type = ?`;
    params.push(trx_type);
  }
  if (customer_id) {
    query += ` AND t.customer_id = ?`;
    params.push(customer_id);
  }
  if (search) {
    query += ` AND (t.trx_number LIKE ? OR c.full_name LIKE ? OR c.customer_code LIKE ? OR col.name LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }
  if (start_date) {
    query += ` AND t.start_date >= ?`;
    params.push(start_date);
  }
  if (end_date) {
    query += ` AND t.due_date <= ?`;
    params.push(end_date);
  }

  query += ` ORDER BY t.id DESC`;
  if (limit && Number(limit) > 0) {
    query += ` LIMIT ?`;
    params.push(Number(limit));
  }

  const rows = db.prepare(query).all(...params);

  const transactions = rows.map(t => {
    const calc = calculateInterestAndPenalty(t);
    return {
      ...t,
      policy_snapshot_parsed: t.policy_snapshot ? JSON.parse(t.policy_snapshot) : null,
      digital_docs: JSON.parse(t.digital_docs || '[]'),
      calculation: calc
    };
  });

  return res.json({ success: true, transactions });
});

// GET /api/transactions/calendar
transactionRouter.get('/calendar', authenticateToken, requirePermission('transaction_view'), (req, res) => {
  updateOverdueTransactions();

  const { year, month } = req.query;
  const targetYear = year || new Date().getFullYear();
  const targetMonth = month ? String(month).padStart(2, '0') : String(new Date().getMonth() + 1).padStart(2, '0');
  const monthPrefix = `${targetYear}-${targetMonth}`;

  const rows = db.prepare(`
    SELECT t.id, t.trx_number, t.trx_type, t.principal_amount, t.principal_paid,
           t.due_date, t.status, t.current_penalty,
           c.full_name as customer_name, c.phone as customer_phone,
           col.name as collateral_name
    FROM transactions t
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN collaterals col ON col.id = t.collateral_id
    WHERE t.due_date LIKE ?
    ORDER BY t.due_date ASC
  `).all(`${monthPrefix}%`);

  return res.json({ success: true, events: rows, month: monthPrefix });
});

// GET /api/transactions/:id
transactionRouter.get('/:id', authenticateToken, requirePermission('transaction_view'), (req, res) => {
  const t = db.prepare(`
    SELECT t.*,
      c.full_name as customer_name, c.phone as customer_phone, c.address as customer_address, c.customer_code, c.nik,
      col.name as collateral_name, col.type as collateral_type, col.serial_number as collateral_serial,
      col.condition as collateral_condition, col.appraised_value as collateral_val, col.storage_location, col.photos as collateral_photos,
      u.full_name as created_by_name,
      appr.full_name as approved_by_name
    FROM transactions t
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN collaterals col ON col.id = t.collateral_id
    LEFT JOIN users u ON u.id = t.created_by
    LEFT JOIN users appr ON appr.id = t.approved_by
    WHERE t.id = ?
  `).get(req.params.id);

  if (!t) {
    return res.status(404).json({ success: false, error: 'Transaksi tidak ditemukan.' });
  }

  const payments = db.prepare(`
    SELECT p.*, u.full_name as cashier_name
    FROM payments p
    LEFT JOIN users u ON u.id = p.cashier_id
    WHERE p.transaction_id = ?
    ORDER BY p.id DESC
  `).all(req.params.id);

  const accruals = db.prepare(`
    SELECT * FROM transaction_accruals WHERE transaction_id = ? ORDER BY id ASC
  `).all(req.params.id);

  const calc = calculateInterestAndPenalty(t);

  return res.json({
    success: true,
    transaction: {
      ...t,
      policy_snapshot_parsed: t.policy_snapshot ? JSON.parse(t.policy_snapshot) : null,
      collateral_photos: JSON.parse(t.collateral_photos || '[]'),
      digital_docs: JSON.parse(t.digital_docs || '[]'),
      calculation: calc,
      payments,
      accruals
    }
  });
});

// POST /api/transactions
transactionRouter.post('/', authenticateToken, requirePermission('transaction_create'), async (req, res) => {
  const { trx_type, customer_id, principal_amount, tenor_days } = req.body;

  if (!trx_type || !customer_id || !principal_amount || !tenor_days) {
    return res.status(400).json({ success: false, error: 'Jenis Transaksi, Nasabah, Pokok Pinjaman, dan Tenor wajib diisi.' });
  }

  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customer_id);
  if (!customer) {
    return res.status(404).json({ success: false, error: 'Nasabah tidak ditemukan.' });
  }

  try {
    const result = disburseLoan({
      data: req.body,
      customer,
      user: req.user
    });

    const waResult = await sendWhatsAppMessage({
      phone: customer.phone,
      customerId: customer.id,
      templateType: 'loan_created',
      referenceType: 'TRANSACTION',
      referenceId: result.trxId,
      idempotencyKey: `trx_created:${result.trxId}`,
      userId: req.user.id,
      variables: {
        nama: customer.full_name,
        no_trx: result.trxNumber,
        nominal: `Rp ${result.principal.toLocaleString('id-ID')}`,
        jatuh_tempo: result.dueDateStr
      }
    });

    broadcastSSE({ event: 'transaction_created', trxNumber: result.trxNumber, customerName: customer.full_name });

    return res.json({
      success: true,
      message: 'Transaksi pinjaman/gadai berhasil dibuat & dicairkan.',
      transaction_id: result.trxId,
      trx_number: result.trxNumber,
      due_date: result.dueDateStr,
      total_interest: result.totalInterest,
      wa: waResult
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// POST /api/transactions/:id/extend
transactionRouter.post('/:id/extend', authenticateToken, requirePermission('transaction_extend'), (req, res) => {
  try {
    const { extend_days, notes } = req.body;
    const result = extendTransaction({
      transactionId: Number(req.params.id),
      extendDays: extend_days || 30,
      notes: notes || '',
      user: req.user
    });

    broadcastSSE({ event: 'transaction_extended', trxNumber: result.trxNumber });

    return res.json({
      success: true,
      message: `Tenor berhasil diperpanjang sampai ${result.newDueDate}. Tambahan bunga: Rp ${result.additionalInterest.toLocaleString('id-ID')}.`,
      new_due_date: result.newDueDate,
      additional_interest: result.additionalInterest
    });
  } catch (err) {
    const status = err.message.includes('tidak ditemukan') ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});

// POST /api/transactions/:id/cancel (Admin Only)
transactionRouter.post('/:id/cancel', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  try {
    const result = cancelTransaction({
      transactionId: Number(req.params.id),
      reason: req.body.reason,
      user: req.user
    });

    broadcastSSE({ event: 'transaction_cancelled', trxNumber: result.trxNumber });
    return res.json({ success: true, message: `Transaksi ${result.trxNumber} berhasil dibatalkan.` });
  } catch (err) {
    const status = err.message.includes('tidak ditemukan') ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});

// POST /api/transactions/:id/archive (Admin Only)
transactionRouter.post('/:id/archive', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const trxId = Number(req.params.id);
  try {
    const trxNumber = withTransaction(() => {
      const trx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(trxId);
      if (!trx) throw new Error('Transaksi tidak ditemukan.');
      if (!['PAID', 'CANCELLED', 'AUCTIONED'].includes(trx.status)) {
        throw new Error('Hanya transaksi yang sudah lunas, dibatalkan, atau dilelang yang dapat diarsipkan.');
      }
      db.prepare("UPDATE transactions SET status = 'ARCHIVED', version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(trxId);
      return trx.trx_number;
    });

    auditFromReq(req, 'ARCHIVE', 'TRANSACTION', trxId, `Admin mengarsipkan transaksi ${trxNumber}`);
    return res.json({ success: true, message: `Transaksi ${trxNumber} berhasil diarsipkan.` });
  } catch (err) {
    const status = err.message.includes('tidak ditemukan') ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});
