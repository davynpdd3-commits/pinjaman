import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requirePermission, requireRoles } from '../auth.js';
import { auditFromReq } from '../audit.js';
import { processPayment, reversePayment, withTransaction } from '../engine/transaction-manager.js';
import { sendWhatsAppMessage } from '../wa.js';
import { createUploader, validateUploadedMagicBytes, handleUploadError } from '../middleware/upload-validator.js';

const upload = createUploader('bukti_bayar');

export const paymentRouter = express.Router();

let broadcastSSE = () => {};
export function setBroadcastSSEPayment(fn) {
  broadcastSSE = fn;
}

// GET /api/payments
paymentRouter.get('/', authenticateToken, requirePermission('payment_view'), (req, res) => {
  const { transaction_id, customer_id, start_date, end_date, search } = req.query;

  let query = `
    SELECT p.*,
      t.trx_number, t.trx_type, t.principal_amount,
      c.id as customer_id, c.full_name as customer_name, c.phone as customer_phone,
      u.full_name as cashier_name
    FROM payments p
    JOIN transactions t ON t.id = p.transaction_id
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN users u ON u.id = p.cashier_id
    WHERE 1=1
  `;
  const params = [];

  if (transaction_id) {
    query += ` AND p.transaction_id = ?`;
    params.push(transaction_id);
  }
  if (customer_id) {
    query += ` AND c.id = ?`;
    params.push(customer_id);
  }
  if (search) {
    query += ` AND (p.receipt_number LIKE ? OR t.trx_number LIKE ? OR c.full_name LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s);
  }
  if (start_date) {
    query += ` AND DATE(p.payment_date) >= DATE(?)`;
    params.push(start_date);
  }
  if (end_date) {
    query += ` AND DATE(p.payment_date) <= DATE(?)`;
    params.push(end_date);
  }

  query += ` ORDER BY p.id DESC`;

  const payments = db.prepare(query).all(...params);
  return res.json({ success: true, payments });
});

// GET /api/payments/:id
paymentRouter.get('/:id', authenticateToken, requirePermission('payment_view'), (req, res) => {
  const payment = db.prepare(`
    SELECT p.*,
      t.trx_number, t.trx_type, t.principal_amount, t.interest_rate_percent, t.start_date, t.due_date,
      t.principal_paid as total_principal_paid, t.status as trx_status,
      c.full_name as customer_name, c.phone as customer_phone, c.address as customer_address, c.customer_code,
      col.name as collateral_name, col.type as collateral_type,
      u.full_name as cashier_name,
      comp.company_name, comp.address as company_address, comp.phone as company_phone, comp.logo_url
    FROM payments p
    JOIN transactions t ON t.id = p.transaction_id
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN collaterals col ON col.id = t.collateral_id
    LEFT JOIN users u ON u.id = p.cashier_id
    CROSS JOIN company_settings comp ON comp.id = 1
    WHERE p.id = ?
  `).get(req.params.id);

  if (!payment) {
    return res.status(404).json({ success: false, error: 'Kuitansi pembayaran tidak ditemukan.' });
  }

  return res.json({ success: true, payment });
});

// POST /api/payments
paymentRouter.post(
  '/',
  authenticateToken,
  requirePermission('payment_create'),
  upload.single('proof_image'),
  validateUploadedMagicBytes,
  handleUploadError,
  async (req, res) => {
    const {
      transaction_id,
      payment_type,
      total_amount,
      amount_principal,
      amount_interest,
      amount_penalty,
      payment_method,
      notes,
      is_early_settlement,
      as_of_date
    } = req.body;

    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotency_key || null;

    if (!transaction_id || !payment_type) {
      return res.status(400).json({ success: false, error: 'ID Transaksi dan Jenis Pembayaran wajib diisi.' });
    }

    const proofPath = req.file ? `/uploads/${req.file.filename}` : null;

    try {
      // Determine whether auto-priority allocation or manual cashier allocation is requested
      const hasAutoTotal = total_amount !== undefined && total_amount !== '' && Number(total_amount) > 0;
      const manualSplit = hasAutoTotal
        ? null
        : {
            principal: Number(amount_principal) || 0,
            interest: Number(amount_interest) || 0,
            penalty: Number(amount_penalty) || 0
          };

      const result = processPayment({
        transactionId: Number(transaction_id),
        paymentAmount: hasAutoTotal ? Number(total_amount) : null,
        manualSplit,
        paymentType: payment_type,
        paymentMethod: payment_method || 'CASH',
        proofImagePath: proofPath,
        notes: notes || '',
        idempotencyKey,
        isEarlySettlement: is_early_settlement === true || is_early_settlement === 'true',
        asOfDate: as_of_date || null,
        user: req.user
      });

      if (result.duplicate) {
        return res.json({
          success: true,
          duplicate: true,
          message: `Permintaan pembayaran duplikat terdeteksi — mengembalikan kuitansi ${result.receipt_number}.`,
          receipt_number: result.receipt_number,
          payment_id: result.payment_id,
          is_fully_paid: result.is_fully_paid,
          remaining_principal: result.remaining_principal
        });
      }

      const custRow = db.prepare('SELECT customer_id FROM transactions WHERE id = ?').get(Number(transaction_id));
      const waResult = await sendWhatsAppMessage({
        phone: result.customer_phone,
        customerId: custRow?.customer_id,
        templateType: 'payment_receipt',
        referenceType: 'PAYMENT',
        referenceId: result.payment_id,
        idempotencyKey: `pay_receipt:${result.payment_id}`,
        userId: req.user.id,
        variables: {
          nama: result.customer_name,
          no_kwt: result.receipt_number,
          no_trx: result.trx_number,
          total_bayar: `Rp ${result.totalPaid.toLocaleString('id-ID')}`,
          pokok: `Rp ${result.allocatedPrincipal.toLocaleString('id-ID')}`,
          bunga: `Rp ${result.allocatedInterest.toLocaleString('id-ID')}`,
          denda: `Rp ${result.allocatedPenalty.toLocaleString('id-ID')}`,
          sisa_pokok: `Rp ${result.remaining_principal.toLocaleString('id-ID')}`
        }
      });

      broadcastSSE({
        event: 'payment_received',
        receiptNumber: result.receipt_number,
        trxNumber: result.trx_number,
        totalPaid: result.totalPaid
      });

      return res.json({
        success: true,
        message: result.is_fully_paid
          ? 'Pembayaran lunas! Pinjaman selesai dan agunan telah dilepas.'
          : 'Pembayaran berhasil dibukukan.',
        receipt_number: result.receipt_number,
        payment_id: result.payment_id,
        is_fully_paid: result.is_fully_paid,
        remaining_principal: result.remaining_principal,
        remaining_interest: result.remaining_interest,
        remaining_penalty: result.remaining_penalty,
        allocated_principal: result.allocatedPrincipal,
        allocated_interest: result.allocatedInterest,
        allocated_penalty: result.allocatedPenalty,
        wa: waResult
      });
    } catch (err) {
      const status = err.message.includes('tidak ditemukan') ? 404 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  }
);

// POST /api/payments/:id/verify
paymentRouter.post('/:id/verify', authenticateToken, requirePermission('payment_verify'), (req, res) => {
  const paymentId = Number(req.params.id);
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!payment) {
    return res.status(404).json({ success: false, error: 'Kuitansi pembayaran tidak ditemukan.' });
  }

  withTransaction(() => {
    db.prepare('UPDATE payments SET verified = 1 WHERE id = ?').run(paymentId);
  });

  auditFromReq(req, 'UPDATE', 'PAYMENT', paymentId, `Verifikasi pembayaran kuitansi No: ${payment.receipt_number}`);
  return res.json({ success: true, message: `Kuitansi ${payment.receipt_number} telah diverifikasi.` });
});

// POST /api/payments/:id/reverse (Admin Only — Non-destructive Reversal)
paymentRouter.post('/:id/reverse', authenticateToken, requireRoles('ADMIN'), requirePermission('payment_reverse'), (req, res) => {
  try {
    const result = reversePayment({
      paymentId: Number(req.params.id),
      reason: req.body.reason,
      user: req.user
    });

    broadcastSSE({ event: 'payment_reversed', reversalReceipt: result.reversal_receipt });
    return res.json({
      success: true,
      message: `Pembayaran berhasil dibalik dengan nomor referensi ${result.reversal_receipt}.`,
      ...result
    });
  } catch (err) {
    const status = err.message.includes('tidak ditemukan') ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});
